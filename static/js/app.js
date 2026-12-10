const statusNames = { todo: 'К выполнению', in_progress: 'В работе', done: 'Готово' };
const avatarClasses = ['avatar-violet', 'avatar-blue', 'avatar-green'];

let csrfToken = '';
let currentUser = null;
let currentProject = null;
let projects = [];
let members = [];
let tasks = [];
let selectedAssignee = 'all';
let searchQuery = '';
let requestedStatus = 'todo';
let authMode = 'login';
let editingTaskId = null;
let editingProject = false;
let selectedStatus = 'all';
let selectedOverdue = 'all';
let sessionVersion = 0;
let projectState = 'idle';
let projectStats = null;
let cancelConfirmation = null;
const { ApiError, createLatestRequest, createSingleFlight, createApiClient } = window.KomandnikIntegration;
const projectRequests = createLatestRequest();
const projectListRequests = createLatestRequest();
const actions = createSingleFlight();

const board = document.querySelector('.board');
const listView = document.querySelector('.list-view');
const taskModal = document.querySelector('#task-modal');
const projectModal = document.querySelector('#project-modal');
const projectsModal = document.querySelector('#projects-modal');
const memberModal = document.querySelector('#member-modal');
const authGate = document.querySelector('#auth-gate');
const taskForm = document.querySelector('#task-form');
const projectForm = document.querySelector('#project-form');
const memberForm = document.querySelector('#member-form');
const authForm = document.querySelector('#auth-form');
const toast = document.querySelector('#toast');

const api = createApiClient({
  fetchImpl: (...args) => fetch(...args),
  getCsrfToken: () => csrfToken || decodeURIComponent(getCookie('csrftoken')),
  getSessionVersion: () => sessionVersion,
  onSessionExpired: () => resetAuthentication(Boolean(currentUser))
});

function clearFormErrors(form) {
  form.querySelectorAll('[data-field-error]').forEach(node => node.remove());
  form.querySelectorAll('[aria-invalid]').forEach(input => {
    input.removeAttribute('aria-invalid'); input.removeAttribute('aria-describedby');
  });
  const summary = form.querySelector('.form-error');
  if (summary) { summary.textContent = ''; summary.classList.add('hidden'); }
}

function showFormError(form, error) {
  clearFormErrors(form);
  const summary = form.querySelector('.form-error');
  summary.textContent = error.message;
  summary.classList.remove('hidden');
  const aliases = { assignee_id: 'assignee', due_date: 'dueDate' };
  let firstInvalid;
  for (const [field, messages] of Object.entries(error.payload?.error?.fields || {})) {
    const input = form.elements.namedItem(aliases[field] || field);
    const message = (Array.isArray(messages) ? messages : [messages]).join(' ');
    if (!input) { summary.textContent += ` ${message}`; continue; }
    const note = document.createElement('span');
    note.className = 'field-error'; note.dataset.fieldError = field;
    note.id = `${form.id}-${input.name}-error`; note.textContent = message;
    input.setAttribute('aria-invalid', 'true'); input.setAttribute('aria-describedby', note.id);
    input.insertAdjacentElement('afterend', note);
    firstInvalid ||= input;
  }
  firstInvalid?.focus();
}

async function runAction(key, operation, form = null) {
  return actions.run(key, async () => {
    if (form) clearFormErrors(form);
    const controls = [...document.querySelectorAll('button, input, select, textarea')].map(control => [control, control.disabled]);
    controls.forEach(([control]) => { control.disabled = true; });
    const submit = form?.querySelector('[type=submit]');
    const label = submit?.textContent;
    if (submit) submit.textContent = 'Сохраняем…';
    form?.setAttribute('aria-busy', 'true');
    try { await operation(); }
    catch (error) {
      if (error.name === 'AbortError' || (form !== authForm && !currentUser && error instanceof ApiError && error.status === 401)) return;
      if (form && !form.closest('.hidden')) showFormError(form, error);
      else if (currentUser || form === authForm) showToast(error.message);
    } finally {
      controls.forEach(([control, disabled]) => { if (control.isConnected) control.disabled = disabled; });
      if (submit) submit.textContent = label;
      form?.removeAttribute('aria-busy');
      updateProjectHeader();
      form?.querySelector('[aria-invalid="true"]')?.focus();
    }
  }).catch(error => showToast(error.message));
}

function setProjectState(state, message = '') {
  projectState = state;
  const notice = document.querySelector('#project-status');
  notice.classList.toggle('hidden', state !== 'loading' && state !== 'error');
  document.querySelector('#project-status-message').textContent = message || (state === 'loading' ? 'Загружаем данные проекта…' : '');
  document.querySelector('#retry-project').classList.toggle('hidden', state !== 'error');
  document.querySelector('#tasks').setAttribute('aria-busy', String(state === 'loading'));
  updateProjectHeader();
}

function resetAuthentication(expired = false) {
  sessionVersion += 1;
  projectRequests.cancel(); projectListRequests.cancel(); cancelConfirmation?.();
  currentUser = null; currentProject = null; projects = []; tasks = []; members = []; projectStats = null; csrfToken = '';
  selectedAssignee = selectedStatus = selectedOverdue = 'all'; searchQuery = '';
  document.querySelector('#task-search').value = '';
  document.querySelector('#status-filter').value = 'all'; document.querySelector('#overdue-filter').value = 'all';
  setProjectState('idle'); render(); renderProjects(); renderMemberControls();
  document.querySelectorAll('.modal-backdrop').forEach(el => el.classList.add('hidden'));
  document.querySelector('.sidebar').classList.remove('open');
  document.querySelector('.app-shell').inert = true;
  authForm.reset(); setAuthMode('login'); authGate.classList.remove('hidden');
  if (expired) showAuthError('Сессия истекла или проверка безопасности не пройдена. Войдите снова.');
}

function escapeHtml(value = '') {
  return String(value).replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#039;', '"': '&quot;' }[char]));
}

function initials(name = '?') { return name.trim().charAt(0).toUpperCase() || '?'; }

function avatarClass(user) {
  const id = user?.id || user?.username?.length || 0;
  return avatarClasses[id % avatarClasses.length];
}

function isOwner() { return currentProject?.current_user_role === 'owner'; }
function canEditTasks() { return ['owner', 'editor'].includes(currentProject?.current_user_role); }
function canCreateTasks() { return ['owner', 'editor', 'member'].includes(currentProject?.current_user_role); }
function isAssignedToMe(task) { return Boolean(currentUser) && task.assignee?.id === currentUser.id; }
function canEditTask(task) { return canEditTasks() || isAssignedToMe(task); }
function canDeleteTask(task) { return isOwner() || isAssignedToMe(task); }
function roleName(role) { return ({ owner: 'Владелец', editor: 'Редактор', member: 'Участник' })[role] || 'Участник'; }

function confirmAction(message) {
  cancelConfirmation?.();
  const modal = document.querySelector('#confirm-modal');
  document.querySelector('#confirm-message').textContent = message;
  modal.classList.remove('hidden');
  document.querySelector('#confirm-cancel').focus();
  return new Promise(resolve => {
    const finish = value => {
      cancelConfirmation = null;
      modal.classList.add('hidden');
      document.querySelector('#confirm-ok').onclick = null;
      document.querySelector('#confirm-cancel').onclick = null;
      modal.onkeydown = null;
      resolve(value);
    };
    cancelConfirmation = () => finish(false);
    document.querySelector('#confirm-ok').onclick = () => finish(true);
    document.querySelector('#confirm-cancel').onclick = () => finish(false);
    modal.onkeydown = event => { if (event.key === 'Escape') finish(false); };
  });
}

function getCookie(name) {
  return document.cookie.split('; ').find((row) => row.startsWith(`${name}=`))?.split('=')[1] || '';
}

async function fetchCsrfToken() {
  const data = await api('/api/auth/csrf/');
  csrfToken = data.csrf_token || decodeURIComponent(getCookie('csrftoken'));
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.remove('hidden');
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => toast.classList.add('hidden'), 3200);
}

function showAuthError(message) {
  const error = document.querySelector('#auth-error');
  error.textContent = message;
  error.classList.remove('hidden');
}

function hideAuthError() {
  document.querySelector('#auth-error').classList.add('hidden');
}

function setAuthMode(mode) {
  authMode = mode;
  const isRegister = mode === 'register';
  document.querySelectorAll('.auth-tab').forEach((button) => button.classList.toggle('active', button.dataset.authMode === mode));
  document.querySelector('.email-field').classList.toggle('hidden', !isRegister);
  document.querySelector('.email-field input').required = isRegister;
  document.querySelector('#auth-title').textContent = isRegister ? 'Создайте аккаунт' : 'С возвращением';
  document.querySelector('#auth-description').textContent = isRegister ? 'После регистрации вы сможете создать свой первый проект.' : 'Войдите, чтобы открыть свои проекты.';
  document.querySelector('.auth-submit').textContent = isRegister ? 'Зарегистрироваться' : 'Войти';
  authForm.elements.password.autocomplete = isRegister ? 'new-password' : 'current-password';
  hideAuthError();
}

function updateUserProfile() {
  const name = currentUser?.username || '?';
  document.querySelector('#sidebar-user-avatar').textContent = initials(name);
  document.querySelector('#topbar-user-avatar').textContent = initials(name);
  document.querySelector('#sidebar-user-name').textContent = name;
  document.querySelector('#sidebar-user-role').textContent = `${roleName(currentProject?.current_user_role)} проекта`;
}

function updateProjectHeader() {
  const projectName = currentProject?.name || 'Проект не выбран';
  document.querySelector('#project-name').textContent = projectName;
  document.querySelector('#project-description').textContent = currentProject?.description || 'Добавьте описание проекта, чтобы участникам было понятнее его цель.';
  document.querySelector('.breadcrumbs strong').textContent = projectName;
  const ready = projectState === 'ready';
  document.querySelector('#share-button').disabled = !currentProject || !ready;
  document.querySelector('#open-task-modal').disabled = !canCreateTasks() || !ready;
  document.querySelector('#edit-project').disabled = !ready;
  document.querySelector('#delete-project').disabled = !ready;
  document.querySelectorAll('.add-inline-task').forEach(button => { button.disabled = !canCreateTasks() || !ready; });
  document.querySelectorAll('.owner-control').forEach(el => el.classList.toggle('hidden', !isOwner()));
  updateUserProfile();
}

function renderProjects() {
  const container = document.querySelector('#project-list');
  container.innerHTML = projects.map((project, index) => `
    <button class="project-link ${project.id === currentProject?.id ? 'selected' : ''}" type="button" data-project-id="${project.id}">
      <span class="project-dot ${index % 2 ? 'amber' : 'blue'}"></span>${escapeHtml(project.name)}
    </button>`).join('');
}

function renderProjectsPanel() {
  const container = document.querySelector('#projects-modal-list');
  container.innerHTML = projects.map((project) => `
    <button class="project-panel-item ${project.id === currentProject?.id ? 'selected' : ''}" type="button" data-project-id="${project.id}">
      <span><strong>${escapeHtml(project.name)}</strong><small>${escapeHtml(project.description || 'Описание не добавлено')}</small></span>
      <span class="project-role">${roleName(project.current_user_role)}</span>
    </button>`).join('') || '<p class="task-description">Проекты пока не созданы.</p>';
}

function renderMemberControls() {
  const assigneeSelect = taskForm.elements.assignee;
  const assignable = canEditTasks() ? members : members.filter(m => m.user.id === currentUser?.id);
  assigneeSelect.innerHTML = (canEditTasks() ? '<option value="">Без исполнителя</option>' : '') + assignable.map((membership) => `<option value="${membership.user.id}">${escapeHtml(membership.user.username)}</option>`).join('');
  const filter = document.querySelector('#assignee-filter');
  filter.innerHTML = '<option value="all">Все участники</option>' + members.map((membership) => `<option value="${membership.user.id}">${escapeHtml(membership.user.username)}</option>`).join('');
  filter.value = selectedAssignee;
  document.querySelector('#member-list').innerHTML = members.map(m => `
    <div class="member-row"><span>${escapeHtml(m.user.username)} — ${roleName(m.role)}</span>
    ${isOwner() && m.role !== 'owner' ? `<div class="member-actions"><button type="button" class="button button-secondary" data-change-role="${m.user.id}" data-role="${m.role === 'editor' ? 'member' : 'editor'}">${m.role === 'editor' ? 'Сделать участником' : 'Сделать редактором'}</button><button type="button" class="button button-danger" data-remove-member="${m.user.id}">Удалить участника</button></div>` : ''}</div>`).join('');
  memberForm.querySelectorAll('label, .modal-actions').forEach(el => el.classList.toggle('hidden', !isOwner()));
}

function isOverdue(task) { return Boolean(task.is_overdue); }

function filteredTasks() {
  return tasks.filter((task) => {
    const matchesAssignee = selectedAssignee === 'all' || String(task.assignee?.id) === String(selectedAssignee);
    const content = `${task.title} ${task.description} ${task.assignee?.username || ''}`.toLowerCase();
    const matchesStatus = selectedStatus === 'all' || task.status === selectedStatus;
    const matchesOverdue = selectedOverdue === 'all' || isOverdue(task) === (selectedOverdue === 'true');
    return matchesAssignee && matchesStatus && matchesOverdue && content.includes(searchQuery.toLowerCase());
  });
}

function formatDate(date) {
  if (!date) return 'Без срока';
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' }).format(new Date(`${date}T12:00:00`));
}

function nextStatus(status) { return status === 'todo' ? 'in_progress' : status === 'in_progress' ? 'done' : 'todo'; }

function taskCard(task) {
  const assignee = task.assignee;
  const canChangeStatus = canEditTasks() || assignee?.id === currentUser?.id;
  const next = nextStatus(task.status);
  const moveLabel = task.status === 'done' ? 'Вернуть к выполнению' : `Перенести: ${statusNames[next]}`;
  const priority = task.status === 'todo' ? 'medium' : task.status === 'in_progress' ? 'high' : 'low';
  return `
    <article class="task-card">
      <div class="task-top"><span class="task-priority priority-${priority}"></span><h3 class="task-title">${escapeHtml(task.title)}</h3></div>
      <p class="task-description">${escapeHtml(task.description || 'Описание не добавлено')}</p>
      <div class="task-meta">
        <span class="task-person">${assignee ? `<span class="avatar ${avatarClass(assignee)}">${initials(assignee.username)}</span>${escapeHtml(assignee.username)}` : 'Без исполнителя'}</span>
        <span class="task-date ${isOverdue(task) ? 'overdue' : ''}"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 8v4l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z"/></svg>${formatDate(task.due_date)}</span>
      </div>
      ${isOverdue(task) ? '<p class="overdue-label">Просрочено</p>' : ''}
      ${canChangeStatus ? `<button class="task-move" data-task-id="${task.id}" type="button">${moveLabel}</button>` : ''}
      ${canEditTask(task) || canDeleteTask(task) ? `<div class="task-actions">${canEditTask(task) ? `<button type="button" data-edit-task="${task.id}">Изменить</button>` : ''}${canDeleteTask(task) ? `<button type="button" data-delete-task="${task.id}">Удалить</button>` : ''}</div>` : ''}
    </article>`;
}

function renderStats() {
  document.querySelector('#total-tasks').textContent = tasks.length;
  document.querySelector('#progress-tasks').textContent = tasks.filter((task) => task.status === 'in_progress').length;
  document.querySelector('#done-tasks').textContent = tasks.filter((task) => task.status === 'done').length;
  document.querySelector('#overdue-tasks').textContent = tasks.filter(isOverdue).length;
  document.querySelector('#my-tasks-count').textContent = tasks.filter((task) => task.assignee?.id === currentUser?.id && task.status !== 'done').length;
  if (projectStats) {
    for (const [id, key] of [['total-tasks', 'total'], ['progress-tasks', 'in_progress'], ['done-tasks', 'done'], ['overdue-tasks', 'overdue']]) {
      document.querySelector(`#${id}`).textContent = projectStats[key];
    }
  }
}

function renderBoard() {
  const visibleTasks = filteredTasks();
  document.querySelectorAll('.board-column').forEach((column) => {
    const status = column.dataset.status;
    const columnTasks = visibleTasks.filter((task) => task.status === status);
    column.querySelector('.task-list').innerHTML = columnTasks.length ? columnTasks.map(taskCard).join('') : '<p class="task-description">Нет задач по выбранному фильтру.</p>';
    column.querySelector('.column-count').textContent = columnTasks.length;
  });
}

function renderList() {
  const visibleTasks = filteredTasks();
  document.querySelector('#task-table').innerHTML = visibleTasks.map((task) => `
    <div class="list-row">
      <div class="list-task"><span class="task-priority priority-${task.status === 'todo' ? 'medium' : task.status === 'in_progress' ? 'high' : 'low'}"></span>${escapeHtml(task.title)}
      ${canEditTask(task) ? `<button type="button" data-edit-task="${task.id}">Изменить</button>` : ''}
      ${canDeleteTask(task) ? `<button type="button" data-delete-task="${task.id}">Удалить</button>` : ''}
      ${canEditTasks() || task.assignee?.id === currentUser?.id ? `<button type="button" class="task-move" data-task-id="${task.id}">Сменить статус</button>` : ''}</div>
      <span class="status-badge status-${task.status}">${statusNames[task.status]}</span>
      <span class="task-person">${task.assignee ? `<span class="avatar ${avatarClass(task.assignee)}">${initials(task.assignee.username)}</span>${escapeHtml(task.assignee.username)}` : 'Без исполнителя'}</span>
      <span class="task-date ${isOverdue(task) ? 'overdue' : ''}">${formatDate(task.due_date)}</span>
    </div>`).join('') || '<div class="list-row"><span>Задачи не найдены.</span></div>';
}

function render() {
  renderStats(); renderBoard(); renderList();
  if (projectState === 'loading' || projectState === 'error') {
    document.querySelectorAll('.task-list').forEach(list => { list.textContent = projectState === 'loading' ? 'Загрузка…' : 'Данные не загружены.'; });
    document.querySelector('#task-table').textContent = projectState === 'loading' ? 'Загрузка…' : 'Данные не загружены.';
    for (const id of ['total-tasks', 'progress-tasks', 'done-tasks', 'overdue-tasks']) document.querySelector(`#${id}`).textContent = '—';
  }
}

async function selectProject(projectId, resetFilters = true) {
  const project = projects.find(item => item.id === Number(projectId));
  if (!project || !currentUser) return;
  const request = projectRequests.start();
  currentProject = project;
  tasks = []; members = []; projectStats = null;
  if (resetFilters) {
    selectedAssignee = selectedStatus = selectedOverdue = 'all'; searchQuery = '';
    document.querySelector('#task-search').value = '';
    document.querySelector('#status-filter').value = 'all'; document.querySelector('#overdue-filter').value = 'all';
    clearFormErrors(taskForm); clearFormErrors(memberForm);
    closeTaskModal(); closeMemberModal();
  }
  setProjectState('loading'); render(); renderMemberControls(); renderProjects();
  try {
    const options = { signal: request.signal };
    const result = await Promise.all([
      api(`/api/projects/${project.id}/members/`, options),
      api(`/api/projects/${project.id}/tasks/`, options),
      api(`/api/projects/${project.id}/stats/`, options)
    ]);
    if (!request.isCurrent() || currentProject?.id !== project.id) return;
    [members, tasks, projectStats] = result;
    const membership = members.find(m => m.user.id === currentUser.id);
    if (membership) currentProject.current_user_role = membership.role;
    if (selectedAssignee !== 'all' && !members.some(m => String(m.user.id) === selectedAssignee)) selectedAssignee = 'all';
    setProjectState('ready'); renderMemberControls(); render();
  } catch (error) {
    if (!request.isCurrent() || error.name === 'AbortError') return;
    projectRequests.cancel();
    setProjectState('error', `${error.message} Нажмите «Повторить загрузку».`); render();
  }
}

async function refreshProject(projectId) {
  if (currentUser && currentProject?.id === projectId) await selectProject(projectId, false);
}

async function loadProjects() {
  const request = projectListRequests.start();
  const result = await api('/api/projects/', { signal: request.signal });
  if (!request.isCurrent() || !currentUser) return;
  projects = result;
  if (!projects.length) {
    projectRequests.cancel(); currentProject = null; tasks = []; members = []; projectStats = null;
    setProjectState('idle'); renderProjects(); renderMemberControls(); render();
    openProjectModal(); document.querySelector('#project-modal-title').textContent = 'Создать первый проект';
    return;
  }
  await selectProject(projects[0].id);
}

async function openAuthenticatedApp() {
  document.querySelector('.app-shell').inert = false;
  authGate.classList.add('hidden');
  setProjectState('loading');
  try { await loadProjects(); }
  catch (error) {
    if (error.name === 'AbortError' || !currentUser) return;
    setProjectState('error', error.message); render();
  }
}

document.querySelector('#retry-project').addEventListener('click', async () => {
  if (actions.busy) return;
  if (currentProject) await selectProject(currentProject.id, false);
  else await openAuthenticatedApp();
});

function openTaskModal(status = 'todo') {
  if (!canCreateTasks() || projectState !== 'ready' || actions.busy) return;
  requestedStatus = status;
  editingTaskId = null;
  document.querySelector('#task-modal-title').textContent = 'Добавить задачу';
  taskForm.querySelector('[type=submit]').textContent = 'Создать задачу';
  taskForm.reset();
  if (!canEditTasks()) taskForm.elements.assignee.value = currentUser.id;
  clearFormErrors(taskForm);
  taskForm.elements.status.value = status;
  taskModal.classList.remove('hidden');
  window.setTimeout(() => document.querySelector('#task-title-input').focus(), 0);
}

function closeTaskModal() { taskModal.classList.add('hidden'); }
function closeMemberModal() { memberModal.classList.add('hidden'); }
function closeProjectModal() { projectModal.classList.add('hidden'); }
function closeProjectsModal() { projectsModal.classList.add('hidden'); }

function openProjectModal() {
  editingProject = false;
  projectForm.reset();
  clearFormErrors(projectForm);
  projectForm.querySelector('[type=submit]').textContent = 'Создать проект';
  document.querySelector('#project-modal-title').textContent = 'Создать проект';
  projectModal.classList.remove('hidden');
}

function openProjectsModal() {
  renderProjectsPanel();
  projectsModal.classList.remove('hidden');
}

function openMemberModal() {
  if (!currentProject || projectState !== 'ready' || actions.busy) return showToast('Дождитесь загрузки проекта.');
  clearFormErrors(memberForm);
  memberModal.classList.remove('hidden');
  if (isOwner()) window.setTimeout(() => memberForm.elements.username.focus(), 0);
}

function setActiveNavigation(action) {
  document.querySelectorAll('[data-nav-action]').forEach((item) => item.classList.toggle('active', item.dataset.navAction === action));
}

function navigateTo(action) {
  setActiveNavigation(action);
  if (action === 'overview') {
    document.querySelector('#dashboard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } else if (action === 'projects') {
    openProjectsModal();
  } else if (action === 'tasks') {
    selectedAssignee = String(currentUser.id);
    document.querySelector('#assignee-filter').value = selectedAssignee;
    render();
    document.querySelector('#tasks').scrollIntoView({ behavior: 'smooth', block: 'start' });
    window.setTimeout(() => document.querySelector('#task-search').focus({ preventScroll: true }), 350);
  } else if (action === 'members') {
    openMemberModal();
  }
}

document.querySelector('#open-task-modal').addEventListener('click', () => openTaskModal());
document.querySelectorAll('.add-inline-task').forEach((button) => button.addEventListener('click', () => openTaskModal(button.dataset.status)));
document.querySelectorAll('.close-modal').forEach((button) => button.addEventListener('click', () => { if (!actions.busy) closeTaskModal(); }));
document.querySelectorAll('.close-member-modal').forEach((button) => button.addEventListener('click', () => { if (!actions.busy) closeMemberModal(); }));
document.querySelectorAll('.close-project-modal').forEach((button) => button.addEventListener('click', () => { if (!actions.busy) closeProjectModal(); }));
document.querySelectorAll('.close-projects-modal').forEach((button) => button.addEventListener('click', () => { if (!actions.busy) closeProjectsModal(); }));
taskModal.addEventListener('click', (event) => { if (!actions.busy && event.target === taskModal) closeTaskModal(); });
memberModal.addEventListener('click', (event) => { if (!actions.busy && event.target === memberModal) closeMemberModal(); });
projectModal.addEventListener('click', (event) => { if (!actions.busy && event.target === projectModal) closeProjectModal(); });
projectsModal.addEventListener('click', (event) => { if (!actions.busy && event.target === projectsModal) closeProjectsModal(); });

taskForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!canCreateTasks() || projectState !== 'ready') return;
  const data = new FormData(taskForm);
  const projectId = currentProject.id;
  const taskId = editingTaskId;
  await runAction('task-form', async () => {
    await api(taskId ? `/api/tasks/${taskId}/` : `/api/projects/${projectId}/tasks/`, {
      method: taskId ? 'PATCH' : 'POST',
      body: JSON.stringify({
        title: data.get('title').trim(), description: data.get('description').trim(),
        assignee_id: canEditTasks() ? (data.get('assignee') ? Number(data.get('assignee')) : null) : currentUser.id,
        due_date: data.get('dueDate') || null, status: data.get('status') || requestedStatus
      })
    });
    closeTaskModal();
    await refreshProject(projectId);
    showToast('Задача сохранена в базе данных.');
  }, taskForm);
});

projectForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const data = new FormData(projectForm);
  const wasEditing = editingProject;
  const projectId = currentProject?.id;
  await runAction('project-form', async () => {
    const project = await api(wasEditing ? `/api/projects/${projectId}/` : '/api/projects/', { method: wasEditing ? 'PATCH' : 'POST', body: JSON.stringify({ name: data.get('name').trim(), description: data.get('description').trim() }) });
    if (wasEditing) projects = projects.map(p => p.id === project.id ? project : p);
    else projects.unshift(project);
    closeProjectModal();
    await selectProject(project.id);
    showToast(wasEditing ? 'Изменения проекта сохранены.' : 'Проект создан. Теперь можно добавлять участников и задачи.');
  }, projectForm);
});

memberForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!isOwner() || projectState !== 'ready') return;
  const data = new FormData(memberForm);
  const projectId = currentProject.id;
  await runAction('member-form', async () => {
    await api(`/api/projects/${projectId}/members/`, { method: 'POST', body: JSON.stringify({ username: data.get('username').trim(), role: data.get('role') || 'member' }) });
    memberForm.reset();
    closeMemberModal();
    await refreshProject(projectId);
    showToast('Участник добавлен в проект.');
  }, memberForm);
});

authForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const data = new FormData(authForm);
  const payload = { username: data.get('username').trim(), password: data.get('password') };
  if (authMode === 'register') payload.email = data.get('email').trim();
  await runAction('auth-form', async () => {
    await fetchCsrfToken();
    currentUser = await api(`/api/auth/${authMode === 'register' ? 'register' : 'login'}/`, { method: 'POST', body: JSON.stringify(payload) });
    sessionVersion += 1;
    // Django rotates the CSRF token when a session is created. Refresh it before
    // the first authenticated mutation (for example, project creation).
    await fetchCsrfToken();
    await openAuthenticatedApp();
  }, authForm);
});

document.querySelectorAll('.auth-tab').forEach((button) => button.addEventListener('click', () => setAuthMode(button.dataset.authMode)));
document.querySelectorAll('[data-nav-action]').forEach((button) => button.addEventListener('click', () => navigateTo(button.dataset.navAction)));
document.querySelector('#task-search').addEventListener('input', (event) => { searchQuery = event.target.value; render(); });
document.querySelector('#assignee-filter').addEventListener('change', (event) => { selectedAssignee = event.target.value; render(); });
document.querySelector('#status-filter').addEventListener('change', event => { selectedStatus = event.target.value; render(); });
document.querySelector('#overdue-filter').addEventListener('change', event => { selectedOverdue = event.target.value; render(); });
document.querySelectorAll('.view-tab').forEach((button) => button.addEventListener('click', () => {
  document.querySelectorAll('.view-tab').forEach((tab) => tab.classList.remove('active'));
  button.classList.add('active');
  const listMode = button.dataset.view === 'list';
  board.classList.toggle('hidden', listMode);
  listView.classList.toggle('hidden', !listMode);
}));

document.querySelector('#share-button').addEventListener('click', openMemberModal);

async function selectProjectFromControl(event) {
  if (actions.busy) return;
  const button = event.target.closest('[data-project-id]');
  if (!button || button.dataset.projectId === String(currentProject?.id)) return;
  try {
    await selectProject(button.dataset.projectId);
    closeProjectsModal();
  } catch (error) { showToast(error.message); }
}

document.querySelector('#project-list').addEventListener('click', selectProjectFromControl);
document.querySelector('#projects-modal-list').addEventListener('click', selectProjectFromControl);
document.querySelector('#open-create-project').addEventListener('click', () => {
  closeProjectsModal();
  openProjectModal();
});

document.querySelector('#help-button').addEventListener('click', () => showToast('Выберите проект, добавьте участников, затем создавайте задачи и меняйте их статус.'));
document.querySelector('#topbar-user-avatar').addEventListener('click', () => showToast(`Профиль: ${currentUser?.username || 'пользователь'} (${roleName(currentProject?.current_user_role).toLowerCase()}).`));
document.querySelector('#profile-menu-button').addEventListener('click', () => showToast(`Профиль: ${currentUser?.username || 'пользователь'} (${roleName(currentProject?.current_user_role).toLowerCase()}).`));
document.querySelector('.icon-button').addEventListener('click', () => showToast('Уведомления пока не подключены.'));

document.addEventListener('click', async (event) => {
  const moveButton = event.target.closest('.task-move');
  if (!moveButton || projectState !== 'ready') return;
  const task = tasks.find((item) => item.id === Number(moveButton.dataset.taskId));
  if (!task) return;
  const next = nextStatus(task.status);
  const projectId = currentProject.id;
  await runAction(`task-${task.id}`, async () => {
    const updated = await api(`/api/tasks/${task.id}/status/`, { method: 'PATCH', body: JSON.stringify({ status: next }) });
    await refreshProject(projectId);
    showToast(`Статус задачи изменён: ${statusNames[updated.status]}.`);
  });
});

document.querySelector('.mobile-menu').addEventListener('click', () => document.querySelector('.sidebar').classList.toggle('open'));

async function initialise() {
  document.querySelector('.app-shell').inert = true;
  const button = authForm.querySelector('[type=submit]');
  button.disabled = true;
  const version = sessionVersion;
  try {
    await fetchCsrfToken();
    const user = await api('/api/auth/me/');
    if (version !== sessionVersion) return;
    currentUser = user;
    await openAuthenticatedApp();
  } catch (error) {
    if (error.name === 'AbortError') return;
    if (!(error instanceof ApiError && error.status === 401)) showAuthError(error.message);
    authGate.classList.remove('hidden');
  } finally {
    button.disabled = false;
  }
}

initialise();

async function logoutAccount() {
  await runAction('logout', async () => {
    await api('/api/auth/logout/', {method: 'POST', body: '{}'});
    resetAuthentication();
  });
}
for (const selector of ['#logout-button', '#topbar-logout-button']) {
  document.querySelector(selector).addEventListener('click', logoutAccount);
}

document.querySelector('#edit-project').addEventListener('click', () => {
  if (!isOwner()) return;
  openProjectModal(); editingProject = true;
  projectForm.elements.name.value = currentProject.name;
  projectForm.elements.description.value = currentProject.description;
  document.querySelector('#project-modal-title').textContent = 'Изменить проект';
  projectForm.querySelector('[type=submit]').textContent = 'Сохранить проект';
});
document.querySelector('#delete-project').addEventListener('click', async () => {
  if (!isOwner() || projectState !== 'ready' || actions.busy) return;
  const projectId = currentProject.id;
  if (!await confirmAction('Удалить проект вместе со всеми задачами?')) return;
  await runAction(`project-${projectId}`, async () => { await api(`/api/projects/${projectId}/`, {method: 'DELETE'}); await loadProjects(); });
});
document.addEventListener('click', async event => {
  if (actions.busy || projectState !== 'ready') return;
  const edit = event.target.closest('[data-edit-task]');
  const remove = event.target.closest('[data-delete-task]');
  const removeMember = event.target.closest('[data-remove-member]');
  const changeRole = event.target.closest('[data-change-role]');
  const projectId = currentProject?.id;
  try {
    if (edit) {
      const task = tasks.find(t => t.id === Number(edit.dataset.editTask));
      if (!task || !canEditTask(task)) return;
      openTaskModal(task.status); editingTaskId = task.id;
      taskForm.elements.title.value = task.title;
      taskForm.elements.description.value = task.description;
      taskForm.elements.assignee.value = task.assignee?.id || '';
      taskForm.elements.dueDate.value = task.due_date || '';
      document.querySelector('#task-modal-title').textContent = 'Изменить задачу';
      taskForm.querySelector('[type=submit]').textContent = 'Сохранить задачу';
    }
    const taskToRemove = remove && tasks.find(t => t.id === Number(remove.dataset.deleteTask));
    if (taskToRemove && canDeleteTask(taskToRemove) && await confirmAction('Удалить задачу?')) {
      await runAction(`task-${remove.dataset.deleteTask}`, async () => {
        await api(`/api/tasks/${remove.dataset.deleteTask}/`, {method: 'DELETE'}); await refreshProject(projectId);
      });
    }
    if (removeMember && isOwner() && await confirmAction('Удалить участника? Его задачи останутся без исполнителя.')) {
      await runAction(`member-${removeMember.dataset.removeMember}`, async () => {
        await api(`/api/projects/${projectId}/members/${removeMember.dataset.removeMember}/`, {method: 'DELETE'});
        selectedAssignee = 'all'; await refreshProject(projectId);
      });
    }
    if (changeRole && isOwner()) {
      await runAction(`member-role-${changeRole.dataset.changeRole}`, async () => {
        await api(`/api/projects/${projectId}/members/${changeRole.dataset.changeRole}/`, {
          method: 'PATCH', body: JSON.stringify({role: changeRole.dataset.role})
        });
        await refreshProject(projectId);
        showToast('Права участника обновлены.');
      });
    }
  } catch (error) { showToast(error.message); }
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !actions.busy) {
    cancelConfirmation?.();
    document.querySelectorAll('.modal-backdrop').forEach(el => el.classList.add('hidden'));
  }
});
