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

class ApiError extends Error {
  constructor(response, payload) {
    super(payload?.error?.message || 'Не удалось выполнить запрос.');
    this.status = response.status;
    this.payload = payload;
  }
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

function confirmAction(message) {
  const modal = document.querySelector('#confirm-modal');
  document.querySelector('#confirm-message').textContent = message;
  modal.classList.remove('hidden');
  document.querySelector('#confirm-cancel').focus();
  return new Promise(resolve => {
    const finish = value => {
      modal.classList.add('hidden');
      document.querySelector('#confirm-ok').onclick = null;
      document.querySelector('#confirm-cancel').onclick = null;
      modal.onkeydown = null;
      resolve(value);
    };
    document.querySelector('#confirm-ok').onclick = () => finish(true);
    document.querySelector('#confirm-cancel').onclick = () => finish(false);
    modal.onkeydown = event => { if (event.key === 'Escape') finish(false); };
  });
}

function getCookie(name) {
  return document.cookie.split('; ').find((row) => row.startsWith(`${name}=`))?.split('=')[1] || '';
}

async function fetchCsrfToken() {
  const response = await fetch('/api/auth/csrf/', { credentials: 'same-origin' });
  const payload = await response.json();
  csrfToken = payload?.data?.csrf_token || decodeURIComponent(getCookie('csrftoken'));
}

async function api(path, options = {}) {
  const method = options.method || 'GET';
  const headers = { Accept: 'application/json', ...(options.headers || {}) };
  if (options.body) headers['Content-Type'] = 'application/json';
  if (!['GET', 'HEAD'].includes(method)) headers['X-CSRFToken'] = csrfToken || decodeURIComponent(getCookie('csrftoken'));

  const response = await fetch(path, { credentials: 'same-origin', ...options, method, headers });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response, payload);
  return payload?.data;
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
  authForm.password.autocomplete = isRegister ? 'new-password' : 'current-password';
  hideAuthError();
}

function updateUserProfile() {
  const name = currentUser?.username || '?';
  document.querySelector('#sidebar-user-avatar').textContent = initials(name);
  document.querySelector('#topbar-user-avatar').textContent = initials(name);
  document.querySelector('#sidebar-user-name').textContent = name;
  document.querySelector('#sidebar-user-role').textContent = isOwner() ? 'Владелец проекта' : 'Участник проекта';
}

function updateProjectHeader() {
  const projectName = currentProject?.name || 'Проект не выбран';
  document.querySelector('#project-name').textContent = projectName;
  document.querySelector('#project-description').textContent = currentProject?.description || 'Добавьте описание проекта, чтобы участникам было понятнее его цель.';
  document.querySelector('.breadcrumbs strong').textContent = projectName;
  document.querySelector('#share-button').disabled = !currentProject;
  document.querySelector('#open-task-modal').disabled = !isOwner();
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
      <span class="project-role">${project.current_user_role === 'owner' ? 'Владелец' : 'Участник'}</span>
    </button>`).join('') || '<p class="task-description">Проекты пока не созданы.</p>';
}

function renderMemberControls() {
  const assigneeSelect = taskForm.elements.assignee;
  assigneeSelect.innerHTML = '<option value="">Без исполнителя</option>' + members.map((membership) => `<option value="${membership.user.id}">${escapeHtml(membership.user.username)}</option>`).join('');
  const filter = document.querySelector('#assignee-filter');
  filter.innerHTML = '<option value="all">Все участники</option>' + members.map((membership) => `<option value="${membership.user.id}">${escapeHtml(membership.user.username)}</option>`).join('');
  filter.value = selectedAssignee;
  document.querySelector('#member-list').innerHTML = members.map(m => `
    <div class="member-row"><span>${escapeHtml(m.user.username)} — ${m.role === 'owner' ? 'Владелец' : 'Участник'}</span>
    ${isOwner() && m.role !== 'owner' ? `<button type="button" class="button button-danger" data-remove-member="${m.user.id}">Удалить участника</button>` : ''}</div>`).join('');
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
  const canChangeStatus = isOwner() || assignee?.id === currentUser?.id;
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
      ${isOwner() ? `<div class="task-actions"><button type="button" data-edit-task="${task.id}">Изменить</button><button type="button" data-delete-task="${task.id}">Удалить</button></div>` : ''}
    </article>`;
}

function renderStats() {
  document.querySelector('#total-tasks').textContent = tasks.length;
  document.querySelector('#progress-tasks').textContent = tasks.filter((task) => task.status === 'in_progress').length;
  document.querySelector('#done-tasks').textContent = tasks.filter((task) => task.status === 'done').length;
  document.querySelector('#overdue-tasks').textContent = tasks.filter(isOverdue).length;
  document.querySelector('#my-tasks-count').textContent = tasks.filter((task) => task.assignee?.id === currentUser?.id && task.status !== 'done').length;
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
      ${isOwner() ? `<button type="button" data-edit-task="${task.id}">Изменить</button><button type="button" data-delete-task="${task.id}">Удалить</button>` : ''}
      ${isOwner() || task.assignee?.id === currentUser?.id ? `<button type="button" class="task-move" data-task-id="${task.id}">Сменить статус</button>` : ''}</div>
      <span class="status-badge status-${task.status}">${statusNames[task.status]}</span>
      <span class="task-person">${task.assignee ? `<span class="avatar ${avatarClass(task.assignee)}">${initials(task.assignee.username)}</span>${escapeHtml(task.assignee.username)}` : 'Без исполнителя'}</span>
      <span class="task-date ${isOverdue(task) ? 'overdue' : ''}">${formatDate(task.due_date)}</span>
    </div>`).join('') || '<div class="list-row"><span>Задачи не найдены.</span></div>';
}

function render() { renderStats(); renderBoard(); renderList(); }

async function loadMembers() {
  members = await api(`/api/projects/${currentProject.id}/members/`);
  renderMemberControls();
}

async function loadTasks() {
  tasks = await api(`/api/projects/${currentProject.id}/tasks/`);
  render();
  const stats = await api(`/api/projects/${currentProject.id}/stats/`);
  document.querySelector('#total-tasks').textContent = stats.total;
  document.querySelector('#progress-tasks').textContent = stats.in_progress;
  document.querySelector('#done-tasks').textContent = stats.done;
  document.querySelector('#overdue-tasks').textContent = stats.overdue;
}

async function selectProject(projectId) {
  currentProject = projects.find((project) => project.id === Number(projectId));
  if (!currentProject) return;
  selectedAssignee = 'all';
  selectedStatus = 'all'; selectedOverdue = 'all'; searchQuery = '';
  document.querySelector('#task-search').value = '';
  document.querySelector('#status-filter').value = 'all';
  document.querySelector('#overdue-filter').value = 'all';
  updateProjectHeader();
  renderProjects();
  await Promise.all([loadMembers(), loadTasks()]);
}

async function loadProjects() {
  projects = await api('/api/projects/');
  if (!projects.length) {
    currentProject = null; tasks = []; members = [];
    updateProjectHeader(); renderProjects(); renderMemberControls(); render();
    document.querySelector('#project-modal-title').textContent = 'Создать первый проект';
    projectModal.classList.remove('hidden');
    return;
  }
  await selectProject(projects[0].id);
}

async function openAuthenticatedApp() {
  authGate.classList.add('hidden');
  await loadProjects();
}

function openTaskModal(status = 'todo') {
  if (!isOwner()) return showToast('Создавать задачи может только владелец проекта.');
  requestedStatus = status;
  editingTaskId = null;
  document.querySelector('#task-modal-title').textContent = 'Добавить задачу';
  taskForm.querySelector('[type=submit]').textContent = 'Создать задачу';
  taskForm.reset();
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
  projectForm.querySelector('[type=submit]').textContent = 'Создать проект';
  document.querySelector('#project-modal-title').textContent = 'Создать проект';
  projectModal.classList.remove('hidden');
}

function openProjectsModal() {
  renderProjectsPanel();
  projectsModal.classList.remove('hidden');
}

function openMemberModal() {
  if (!currentProject) return showToast('Сначала выберите проект.');
  memberModal.classList.remove('hidden');
  window.setTimeout(() => memberForm.elements.username.focus(), 0);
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
document.querySelectorAll('.close-modal').forEach((button) => button.addEventListener('click', closeTaskModal));
document.querySelectorAll('.close-member-modal').forEach((button) => button.addEventListener('click', closeMemberModal));
document.querySelectorAll('.close-project-modal').forEach((button) => button.addEventListener('click', closeProjectModal));
document.querySelectorAll('.close-projects-modal').forEach((button) => button.addEventListener('click', closeProjectsModal));
taskModal.addEventListener('click', (event) => { if (event.target === taskModal) closeTaskModal(); });
memberModal.addEventListener('click', (event) => { if (event.target === memberModal) closeMemberModal(); });
projectModal.addEventListener('click', (event) => { if (event.target === projectModal) closeProjectModal(); });
projectsModal.addEventListener('click', (event) => { if (event.target === projectsModal) closeProjectsModal(); });

taskForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const data = new FormData(taskForm);
  try {
    const createdTask = await api(editingTaskId ? `/api/tasks/${editingTaskId}/` : `/api/projects/${currentProject.id}/tasks/`, {
      method: editingTaskId ? 'PATCH' : 'POST',
      body: JSON.stringify({
        title: data.get('title').trim(), description: data.get('description').trim(),
        assignee_id: data.get('assignee') ? Number(data.get('assignee')) : null,
        due_date: data.get('dueDate') || null, status: data.get('status') || requestedStatus
      })
    });
    await loadTasks();
    closeTaskModal();
    showToast('Задача сохранена в базе данных.');
  } catch (error) { showToast(error.message); }
});

projectForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const data = new FormData(projectForm);
  try {
    const project = await api(editingProject ? `/api/projects/${currentProject.id}/` : '/api/projects/', { method: editingProject ? 'PATCH' : 'POST', body: JSON.stringify({ name: data.get('name').trim(), description: data.get('description').trim() }) });
    if (editingProject) projects = projects.map(p => p.id === project.id ? project : p);
    else projects.unshift(project);
    closeProjectModal();
    await selectProject(project.id);
    showToast('Проект создан. Теперь можно добавлять участников и задачи.');
  } catch (error) { showToast(error.message); }
});

memberForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const data = new FormData(memberForm);
  try {
    await api(`/api/projects/${currentProject.id}/members/`, { method: 'POST', body: JSON.stringify({ username: data.get('username').trim() }) });
    await loadMembers();
    memberForm.reset();
    closeMemberModal();
    showToast('Участник добавлен в проект.');
  } catch (error) { showToast(error.message); }
});

authForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  hideAuthError();
  const data = new FormData(authForm);
  const payload = { username: data.get('username').trim(), password: data.get('password') };
  if (authMode === 'register') payload.email = data.get('email').trim();
  try {
    currentUser = await api(`/api/auth/${authMode === 'register' ? 'register' : 'login'}/`, { method: 'POST', body: JSON.stringify(payload) });
    // Django rotates the CSRF token when a session is created. Refresh it before
    // the first authenticated mutation (for example, project creation).
    await fetchCsrfToken();
    await openAuthenticatedApp();
  } catch (error) {
    const fields = error.payload?.error?.fields;
    const details = fields ? Object.values(fields).flat().join(' ') : error.message;
    showAuthError(details);
  }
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
document.querySelector('#topbar-user-avatar').addEventListener('click', () => showToast(`Профиль: ${currentUser?.username || 'пользователь'} (${isOwner() ? 'владелец' : 'участник'}).`));
document.querySelector('#profile-menu-button').addEventListener('click', () => showToast(`Профиль: ${currentUser?.username || 'пользователь'} (${isOwner() ? 'владелец' : 'участник'}).`));
document.querySelector('.icon-button').addEventListener('click', () => showToast('Новых уведомлений пока нет.'));

document.addEventListener('click', async (event) => {
  const moveButton = event.target.closest('.task-move');
  if (!moveButton) return;
  const task = tasks.find((item) => item.id === Number(moveButton.dataset.taskId));
  if (!task) return;
  const next = nextStatus(task.status);
  try {
    const updated = await api(`/api/tasks/${task.id}/status/`, { method: 'PATCH', body: JSON.stringify({ status: next }) });
    await loadTasks();
    showToast(`Статус задачи изменён: ${statusNames[updated.status]}.`);
  } catch (error) { showToast(error.message); }
});

document.querySelector('.mobile-menu').addEventListener('click', () => document.querySelector('.sidebar').classList.toggle('open'));

async function initialise() {
  try {
    await fetchCsrfToken();
    currentUser = await api('/api/auth/me/');
    await openAuthenticatedApp();
  } catch (error) {
    if (error instanceof ApiError && error.status !== 401) showToast(error.message);
    authGate.classList.remove('hidden');
    setAuthMode('login');
  }
}

initialise();

document.querySelector('#logout-button').addEventListener('click', async () => {
  try {
    await api('/api/auth/logout/', {method: 'POST', body: '{}'});
    currentUser = null; currentProject = null; projects = []; tasks = []; members = [];
    render(); renderProjects();
    document.querySelectorAll('.modal-backdrop').forEach(el => el.classList.add('hidden'));
    authForm.reset(); await fetchCsrfToken(); setAuthMode('login'); authGate.classList.remove('hidden');
  } catch (error) { showToast(error.message); }
});

document.querySelector('#edit-project').addEventListener('click', () => {
  if (!isOwner()) return;
  openProjectModal(); editingProject = true;
  projectForm.elements.name.value = currentProject.name;
  projectForm.elements.description.value = currentProject.description;
  document.querySelector('#project-modal-title').textContent = 'Изменить проект';
  projectForm.querySelector('[type=submit]').textContent = 'Сохранить проект';
});
document.querySelector('#delete-project').addEventListener('click', async () => {
  if (!isOwner() || !await confirmAction('Удалить проект вместе со всеми задачами?')) return;
  try { await api(`/api/projects/${currentProject.id}/`, {method: 'DELETE'}); await loadProjects(); }
  catch (error) { showToast(error.message); }
});
document.addEventListener('click', async event => {
  const edit = event.target.closest('[data-edit-task]');
  const remove = event.target.closest('[data-delete-task]');
  const removeMember = event.target.closest('[data-remove-member]');
  try {
    if (edit && isOwner()) {
      const task = tasks.find(t => t.id === Number(edit.dataset.editTask));
      openTaskModal(task.status); editingTaskId = task.id;
      taskForm.elements.title.value = task.title;
      taskForm.elements.description.value = task.description;
      taskForm.elements.assignee.value = task.assignee?.id || '';
      taskForm.elements.dueDate.value = task.due_date || '';
      document.querySelector('#task-modal-title').textContent = 'Изменить задачу';
      taskForm.querySelector('[type=submit]').textContent = 'Сохранить задачу';
    }
    if (remove && isOwner() && await confirmAction('Удалить задачу?')) {
      await api(`/api/tasks/${remove.dataset.deleteTask}/`, {method: 'DELETE'}); await loadTasks();
    }
    if (removeMember && isOwner() && await confirmAction('Удалить участника? Его задачи останутся без исполнителя.')) {
      await api(`/api/projects/${currentProject.id}/members/${removeMember.dataset.removeMember}/`, {method: 'DELETE'});
      selectedAssignee = 'all'; await Promise.all([loadMembers(), loadTasks()]);
    }
  } catch (error) { showToast(error.message); }
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') document.querySelectorAll('.modal-backdrop').forEach(el => el.classList.add('hidden'));
});
