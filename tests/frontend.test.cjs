const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const integration = require('../static/js/integration.js');

const response = (data, status = 200) => ({ status, ok: status < 400, json: async () => ({ data }) });
const failure = (status, code, fields) => ({ status, ok: false, json: async () => ({ error: { code, message: 'Исправьте ошибки в полях.', fields } }) });
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const client = (fetchImpl, extra = {}) => integration.createApiClient({ fetchImpl, getCsrfToken: () => 'test-csrf', getSessionVersion: () => 0, onSessionExpired() {}, ...extra });

test('JSON writes send session credentials, CSRF and content type', async () => {
  let sent;
  const api = client(async (url, options) => { sent = options; return response({ id: 1 }); });
  assert.equal((await api('/api/projects/', { method: 'POST', body: '{"name":"Demo"}' })).id, 1);
  assert.equal(sent.credentials, 'same-origin');
  assert.equal(sent.headers['X-CSRFToken'], 'test-csrf');
  assert.equal(sent.headers['Content-Type'], 'application/json');
});

test('validation errors retain field details', async () => {
  const api = client(async () => failure(400, 'validation_error', { due_date: ['Неверная дата.'] }));
  await assert.rejects(api('/api/tasks/1/', { method: 'PATCH' }), e => e.status === 400 && e.payload.error.fields.due_date[0] === 'Неверная дата.');
});

test('protected 401 resets the session, login 401 does not', async () => {
  let expired = 0;
  const api = client(async () => failure(401, 'authentication_required'), { onSessionExpired: () => expired++ });
  await assert.rejects(api('/api/projects/'));
  await assert.rejects(api('/api/auth/login/', { method: 'POST' }));
  assert.equal(expired, 1);
});

test('CSRF expiration resets authentication but ordinary permission denial does not', async () => {
  let expired = 0;
  let code = 'permission_denied';
  const api = client(async () => failure(403, code), { onSessionExpired: () => expired++ });
  await assert.rejects(api('/api/tasks/1/'));
  assert.equal(expired, 0);
  code = 'csrf_failed';
  await assert.rejects(api('/api/tasks/1/'));
  assert.equal(expired, 1);
});

test('old session responses are discarded even when transport ignores abort', async () => {
  let version = 0;
  const pending = deferred();
  const api = client(() => pending.promise, { getSessionVersion: () => version });
  const request = api('/api/projects/');
  version++;
  pending.resolve(response([{ id: 1 }]));
  await assert.rejects(request, { name: 'AbortError' });
});

test('latest project request invalidates and aborts its predecessor', () => {
  const scope = integration.createLatestRequest();
  const first = scope.start();
  const second = scope.start();
  assert.equal(first.signal.aborted, true);
  assert.equal(first.isCurrent(), false);
  assert.equal(second.isCurrent(), true);
  scope.cancel();
  assert.equal(second.isCurrent(), false);
});

test('aborted reads cannot return stale data', async () => {
  const pending = deferred();
  const api = client(() => pending.promise);
  const controller = new AbortController();
  const request = api('/api/projects/', { signal: controller.signal });
  controller.abort(); pending.resolve(response([{ id: 1 }]));
  await assert.rejects(request, { name: 'AbortError' });
});

test('timeouts explain recovery and never retry writes automatically', async () => {
  let calls = 0;
  const api = client((url, options) => {
    calls++;
    return new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));
  }, { timeoutMs: 10 });
  await assert.rejects(api('/api/tasks/1/', { method: 'PATCH' }), /не ответил вовремя/);
  assert.equal(calls, 1);
});

test('network failures receive a readable message', async () => {
  const api = client(async () => { throw new TypeError('Failed to fetch'); });
  await assert.rejects(api('/api/projects/'), /Нет соединения с сервером/);
});

test('invalid success JSON is rejected rather than rendering undefined', async () => {
  const api = client(async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError(); } }));
  await assert.rejects(api('/api/projects/'), /некорректный ответ/);
});

test('DELETE data:null remains a valid response', async () => {
  assert.equal(await client(async () => response(null))('/api/tasks/1/', { method: 'DELETE' }), null);
});

test('single-flight joins duplicate submissions and prevents competing mutations', async () => {
  const runner = integration.createSingleFlight();
  const pending = deferred();
  let calls = 0;
  const first = runner.run('save', async () => { calls++; return pending.promise; });
  assert.equal(runner.run('save', () => { calls++; }), first);
  await assert.rejects(runner.run('delete', () => {}), /Дождитесь/);
  pending.resolve('saved');
  assert.equal(await first, 'saved');
  assert.equal(calls, 1);
  assert.equal(runner.busy, false);
});

test('failed actions release their lock for a later attempt', async () => {
  const runner = integration.createSingleFlight();
  await assert.rejects(runner.run('save', async () => { throw new Error('test'); }));
  assert.equal(runner.busy, false);
  assert.equal(await runner.run('save', async () => 'retried'), 'retried');
});

// Small DOM double for exercising the actual app controller, not a second implementation.
function appHarness(fetchImpl) {
  const nodes = new Map();
  function node(key) {
    if (nodes.has(key)) return nodes.get(key);
    const classes = new Set();
    const value = {
      id: key.replace(/^#/, ''), name: key, value: '', textContent: '', innerHTML: '', disabled: false, isConnected: true,
      dataset: {}, attributes: {}, listeners: {},
      classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c), toggle(c, force) { const add = force ?? !classes.has(c); if (add) classes.add(c); else classes.delete(c); } },
      querySelector: selector => node(key + ' ' + selector), querySelectorAll: () => [],
      addEventListener(type, fn) { this.listeners[type] = fn; },
      setAttribute(k, v) { this.attributes[k] = v; }, removeAttribute(k) { delete this.attributes[k]; },
      insertAdjacentElement(where, el) { this.errorNote = el; }, focus() { this.focused = true; }, reset() {},
      closest: () => null, scrollIntoView() {}, remove() {}
    };
    value.elements = new Proxy({ namedItem: name => node(key + ':' + name) }, { get: (target, name) => target[name] || node(key + ':' + String(name)) });
    nodes.set(key, value);
    return value;
  }
  const columns = ['todo', 'in_progress', 'done'].map(status => { const n = node('column-' + status); n.dataset.status = status; return n; });
  const document = {
    cookie: '', querySelector: node,
    querySelectorAll: selector => selector === '.board-column' ? columns : selector === 'button, input, select, textarea' ? [node('submit-button')] : [],
    addEventListener() {}, createElement: tag => node('new-' + nodes.size + '-' + tag)
  };
  const context = vm.createContext({ document, window: { KomandnikIntegration: integration, clearTimeout, setTimeout }, fetch: fetchImpl, console, setTimeout, clearTimeout, Intl, AbortController });
  const source = fs.readFileSync(path.join(__dirname, '../static/js/app.js'), 'utf8').replace('\ninitialise();', '\n// Initialisation is exercised separately.');
  vm.runInContext(source, context);
  return { run: code => vm.runInContext(code, context), node, context };
}

test('editor can create and edit in board and list but cannot delete or manage roles', () => {
  const app = appHarness(async () => response([]));
  app.run('currentUser={id:2}; currentProject={id:1,current_user_role:"editor"}; projectState="ready"; tasks=[{id:7,title:"Task",description:"",status:"todo",assignee:{id:3,username:"member"}}]; members=[{user:{id:3,username:"member"},role:"member"}];');
  app.run('updateProjectHeader(); renderList(); renderMemberControls(); openTaskModal();');
  assert.equal(app.node('#open-task-modal').disabled, false);
  assert.equal(app.node('#sidebar-user-role').textContent, 'Редактор проекта');
  const card = app.run('taskCard(tasks[0])');
  assert.match(card, /data-edit-task="7"/);
  assert.match(card, /task-move/);
  assert.doesNotMatch(card, /data-delete-task/);
  assert.match(app.node('#task-table').innerHTML, /data-edit-task/);
  assert.doesNotMatch(app.node('#task-table').innerHTML, /data-delete-task/);
  assert.doesNotMatch(app.node('#member-list').innerHTML, /data-change-role|data-remove-member/);
});

test('owner can promote or demote members while member cannot edit others tasks', () => {
  const app = appHarness(async () => response([]));
  app.run('currentUser={id:1}; currentProject={id:1,current_user_role:"owner"}; members=[{user:{id:1,username:"owner"},role:"owner"},{user:{id:2,username:"editor"},role:"editor"},{user:{id:3,username:"member"},role:"member"}]; renderMemberControls();');
  const html = app.node('#member-list').innerHTML;
  assert.match(html, /data-change-role="2" data-role="member"/);
  assert.match(html, /data-change-role="3" data-role="editor"/);
  assert.doesNotMatch(html, /data-change-role="1"/);
  app.run('currentProject.current_user_role="member"; projectState="ready"; updateProjectHeader();');
  assert.equal(app.node('#open-task-modal').disabled, false);
  const card = app.run('taskCard({id:9,title:"Task",status:"todo",assignee:{id:3,username:"other"}})');
  assert.doesNotMatch(card, /data-edit-task|data-delete-task|task-move/);
});

test('member can manage own tasks and can only assign themselves', () => {
  const app = appHarness(async () => response([]));
  app.run('currentUser={id:2}; currentProject={id:1,current_user_role:"member"}; projectState="ready"; members=[{user:{id:2,username:"me"},role:"member"},{user:{id:3,username:"other"},role:"member"}]; renderMemberControls(); updateProjectHeader(); openTaskModal();');
  assert.equal(app.node('#open-task-modal').disabled, false);
  assert.match(app.node('#task-form:assignee').innerHTML, /value="2"/);
  assert.doesNotMatch(app.node('#task-form:assignee').innerHTML, /value="3"|Без исполнителя/);
  assert.equal(app.node('#task-form:assignee').value, 2);
  const card = app.run('taskCard({id:9,title:"Mine",status:"todo",assignee:{id:2,username:"me"}})');
  assert.match(card, /data-edit-task="9"/);
  assert.match(card, /data-delete-task="9"/);
  assert.match(card, /task-move/);
});

test('topbar logout ends server session and clears private state and open mobile menu', async () => {
  const requests = [];
  const app = appHarness(async (url, options) => { requests.push([url,options.method]); return response(null); });
  app.run('currentUser={id:1}; currentProject={id:1,current_user_role:"member"}; projects=[currentProject]; tasks=[{id:7}]; document.querySelector(".sidebar").classList.add("open");');
  await app.node('#topbar-logout-button').listeners.click();
  assert.deepEqual(requests, [['/api/auth/logout/','POST']]);
  assert.equal(app.run('currentUser'), null);
  assert.equal(app.run('tasks.length'), 0);
  assert.equal(app.node('.sidebar').classList.contains('open'), false);
  assert.equal(app.node('.app-shell').inert, true);
});

test('real controller commits only the latest project as a complete snapshot', async () => {
  const requests = [];
  const app = appHarness((url, options) => { const d = deferred(); requests.push({ url, options, ...d }); return d.promise; });
  app.run('currentUser = {id: 1}; projects = [{id:1,name:"A",current_user_role:"owner"},{id:2,name:"B",current_user_role:"owner"}];');
  const first = app.run('selectProject(1)');
  const second = app.run('selectProject(2)');
  function finish(id) {
    for (const r of requests.filter(r => r.url.includes(`/projects/${id}/`))) {
      const data = r.url.endsWith('tasks/') ? [{id, title:'Project '+id,status:'todo'}] : r.url.endsWith('stats/') ? {total:id,in_progress:0,done:0,overdue:0} : [];
      r.resolve(response(data));
    }
  }
  finish(2); await second;
  finish(1); await first;
  assert.equal(app.run('currentProject.id'), 2);
  assert.equal(app.run('tasks[0].id'), 2);
  assert.equal(app.node('#total-tasks').textContent, 2);
  assert.equal(app.run('projectState'), 'ready');
});

test('failed project reads clear old data and offer retry', async () => {
  const app = appHarness(async () => { throw new TypeError('Offline'); });
  app.run('currentUser={id:1}; projects=[{id:1,name:"A",current_user_role:"owner"}]; tasks=[{id:999,status:"todo"}];');
  await app.run('selectProject(1)');
  assert.equal(app.run('tasks.length'), 0);
  assert.equal(app.run('projectState'), 'error');
  assert.equal(app.node('#retry-project').classList.contains('hidden'), false);
  assert.equal(app.node('#open-task-modal').disabled, true);
});

test('session reset clears visible private data and invalidates pending reads', async () => {
  const app = appHarness(async () => failure(401, 'authentication_required'));
  app.run('currentUser={id:1}; currentProject={id:1}; projects=[currentProject]; tasks=[{id:1,status:"todo"}];');
  await assert.rejects(app.run('api("/api/projects/")'));
  assert.equal(app.run('currentUser'), null);
  assert.equal(app.run('tasks.length'), 0);
  assert.equal(app.run('projects.length'), 0);
  assert.equal(app.node('#auth-gate').classList.contains('hidden'), false);
  assert.equal(app.node('.app-shell').inert, true);
  assert.match(app.node('#auth-error').textContent, /Сессия истекла/);
});

test('real form renderer maps API field names and inserts text safely', () => {
  const app = appHarness(async () => response(null));
  app.run('showFormError(taskForm, {message:"Исправьте ошибки",payload:{error:{fields:{due_date:["Неверная дата"],assignee_id:["<script>unsafe</script>"]}}}})');
  assert.equal(app.node('#task-form:dueDate').attributes['aria-invalid'], 'true');
  assert.equal(app.node('#task-form:assignee').errorNote.textContent, '<script>unsafe</script>');
});

test('wrong login credentials remain visible as an auth form error', async () => {
  const app = appHarness(async () => failure(401, 'invalid_credentials'));
  await app.run('runAction("auth-form", () => api("/api/auth/login/", {method:"POST"}), authForm)');
  assert.equal(app.node('#auth-form .form-error').classList.contains('hidden'), false);
  assert.equal(app.node('submit-button').disabled, false);
});

test('real action controller disables controls and restores them after failure', async () => {
  const pending = deferred();
  const app = appHarness(() => pending.promise);
  app.run('currentUser={id:1};');
  const action = app.run('runAction("save", () => api("/api/projects/", {method:"POST"}), projectForm)');
  await Promise.resolve();
  assert.equal(app.node('submit-button').disabled, true);
  pending.resolve(failure(400, 'validation_error', { name: ['Обязательное поле.'] }));
  await action;
  assert.equal(app.node('submit-button').disabled, false);
  assert.equal(app.node('#project-form:name').attributes['aria-invalid'], 'true');
});

test('a failed statistics request never commits a partial project snapshot', async () => {
  const app = appHarness(async url => url.endsWith('stats/') ? failure(500, 'server_error') : response([]));
  app.run('currentUser={id:1}; projects=[{id:1,name:"A",current_user_role:"owner"}];');
  await app.run('selectProject(1)');
  assert.equal(app.run('projectState'), 'error');
  assert.equal(app.run('projectStats'), null);
  assert.equal(app.run('tasks.length'), 0);
});
