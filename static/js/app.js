const tasks = [
  { id: 1, title: 'Подготовить требования проекта', description: 'Согласовать функции первой версии приложения.', assignee: 'Лёня', status: 'todo', dueDate: '2026-09-26', priority: 'high' },
  { id: 2, title: 'Спроектировать схему базы данных', description: 'Описать сущности User, Project, Membership и Task.', assignee: 'Никита', status: 'progress', dueDate: '2026-09-25', priority: 'high' },
  { id: 3, title: 'Сделать страницу проекта', description: 'Сверстать доску задач, фильтры и карточки.', assignee: 'Максим', status: 'progress', dueDate: '2026-09-28', priority: 'medium' },
  { id: 4, title: 'Подготовить эскизы экранов', description: 'Вход, список проектов, доска задач и форма задачи.', assignee: 'Максим', status: 'todo', dueDate: '2026-09-27', priority: 'medium' },
  { id: 5, title: 'Настроить Git-репозиторий', description: 'Создать ветки и добавить правила совместной работы.', assignee: 'Лёня', status: 'done', dueDate: '2026-09-23', priority: 'low' },
  { id: 6, title: 'Подготовить модели Django', description: 'Создать первый вариант моделей и миграций.', assignee: 'Никита', status: 'progress', dueDate: '2026-09-30', priority: 'medium' },
  { id: 7, title: 'Описать сценарии тестирования', description: 'Проверить доступ, фильтрацию и смену статусов.', assignee: 'Максим', status: 'todo', dueDate: '2026-10-02', priority: 'low' },
  { id: 8, title: 'Собрать план проекта', description: 'Зафиксировать этапы, риски и зависимости.', assignee: 'Лёня', status: 'done', dueDate: '2026-09-24', priority: 'medium' }
];

const namesToClass = { Лёня: 'avatar-violet', Никита: 'avatar-blue', Максим: 'avatar-green' };
const statusNames = { todo: 'К выполнению', progress: 'В работе', done: 'Готово' };
const today = '2026-09-24';
let selectedAssignee = 'all';
let searchQuery = '';
let requestedStatus = 'todo';

const board = document.querySelector('.board');
const listView = document.querySelector('.list-view');
const modal = document.querySelector('#task-modal');
const taskForm = document.querySelector('#task-form');
const toast = document.querySelector('#toast');

function initials(name) { return name.charAt(0); }

function isOverdue(task) {
  return task.status !== 'done' && task.dueDate && task.dueDate < today;
}

function filteredTasks() {
  return tasks.filter((task) => {
    const matchesAssignee = selectedAssignee === 'all' || task.assignee === selectedAssignee;
    const content = `${task.title} ${task.description} ${task.assignee}`.toLowerCase();
    return matchesAssignee && content.includes(searchQuery.toLowerCase());
  });
}

function formatDate(date) {
  if (!date) return 'Без срока';
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' }).format(new Date(`${date}T12:00:00`));
}

function taskCard(task) {
  const overdueClass = isOverdue(task) ? 'overdue' : '';
  const nextStatus = task.status === 'todo' ? 'progress' : task.status === 'progress' ? 'done' : 'todo';
  const nextLabel = task.status === 'done' ? 'Вернуть к выполнению' : `Перенести: ${statusNames[nextStatus]}`;
  return `
    <article class="task-card">
      <div class="task-top">
        <span class="task-priority priority-${task.priority}"></span>
        <h3 class="task-title">${task.title}</h3>
      </div>
      <p class="task-description">${task.description || 'Описание не добавлено'}</p>
      <div class="task-meta">
        <span class="task-person"><span class="avatar ${namesToClass[task.assignee]}">${initials(task.assignee)}</span>${task.assignee}</span>
        <span class="task-date ${overdueClass}"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 8v4l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z"/></svg>${formatDate(task.dueDate)}</span>
      </div>
      <button class="task-move" data-task-id="${task.id}" type="button">${nextLabel}</button>
    </article>`;
}

function renderStats() {
  document.querySelector('#total-tasks').textContent = tasks.length;
  document.querySelector('#progress-tasks').textContent = tasks.filter((task) => task.status === 'progress').length;
  document.querySelector('#done-tasks').textContent = tasks.filter((task) => task.status === 'done').length;
  document.querySelector('#overdue-tasks').textContent = tasks.filter(isOverdue).length;
  document.querySelector('#my-tasks-count').textContent = tasks.filter((task) => task.assignee === 'Лёня' && task.status !== 'done').length;
}

function renderBoard() {
  const visibleTasks = filteredTasks();
  document.querySelectorAll('.board-column').forEach((column) => {
    const status = column.dataset.status;
    const columnTasks = visibleTasks.filter((task) => task.status === status);
    column.querySelector('.task-list').innerHTML = columnTasks.length
      ? columnTasks.map(taskCard).join('')
      : '<p class="task-description">Нет задач по выбранному фильтру.</p>';
    column.querySelector('.column-count').textContent = columnTasks.length;
  });
}

function renderList() {
  const visibleTasks = filteredTasks();
  document.querySelector('#task-table').innerHTML = visibleTasks.map((task) => `
    <div class="list-row">
      <div class="list-task"><span class="task-priority priority-${task.priority}"></span>${task.title}</div>
      <span class="status-badge status-${task.status}">${statusNames[task.status]}</span>
      <span class="task-person"><span class="avatar ${namesToClass[task.assignee]}">${initials(task.assignee)}</span>${task.assignee}</span>
      <span class="task-date ${isOverdue(task) ? 'overdue' : ''}">${formatDate(task.dueDate)}</span>
    </div>`).join('') || '<div class="list-row"><span>Задачи не найдены.</span></div>';
}

function render() { renderStats(); renderBoard(); renderList(); }

function showToast(message) {
  toast.textContent = message;
  toast.classList.remove('hidden');
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => toast.classList.add('hidden'), 2800);
}

function openModal(status = 'todo') {
  requestedStatus = status;
  taskForm.reset();
  taskForm.status.value = status;
  modal.classList.remove('hidden');
  window.setTimeout(() => document.querySelector('#task-title-input').focus(), 0);
}

function closeModal() { modal.classList.add('hidden'); }

document.querySelector('#open-task-modal').addEventListener('click', () => openModal());
document.querySelectorAll('.add-inline-task').forEach((button) => button.addEventListener('click', () => openModal(button.dataset.status)));
document.querySelectorAll('.close-modal').forEach((button) => button.addEventListener('click', closeModal));
modal.addEventListener('click', (event) => { if (event.target === modal) closeModal(); });

taskForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const data = new FormData(taskForm);
  tasks.push({
    id: Date.now(),
    title: data.get('title').trim(),
    description: data.get('description').trim(),
    assignee: data.get('assignee'),
    status: data.get('status') || requestedStatus,
    dueDate: data.get('dueDate'),
    priority: 'medium'
  });
  render();
  closeModal();
  showToast('Задача создана. После подключения backend она будет сохраняться в базе данных.');
});

document.querySelector('#task-search').addEventListener('input', (event) => { searchQuery = event.target.value; render(); });
document.querySelector('#assignee-filter').addEventListener('change', (event) => { selectedAssignee = event.target.value; render(); });

document.querySelectorAll('.view-tab').forEach((button) => button.addEventListener('click', () => {
  document.querySelectorAll('.view-tab').forEach((tab) => tab.classList.remove('active'));
  button.classList.add('active');
  const listMode = button.dataset.view === 'list';
  board.classList.toggle('hidden', listMode);
  listView.classList.toggle('hidden', !listMode);
}));

document.addEventListener('click', (event) => {
  const moveButton = event.target.closest('.task-move');
  if (!moveButton) return;
  const task = tasks.find((item) => item.id === Number(moveButton.dataset.taskId));
  task.status = task.status === 'todo' ? 'progress' : task.status === 'progress' ? 'done' : 'todo';
  render();
  showToast(`Статус задачи «${task.title}» изменён: ${statusNames[task.status]}.`);
});

document.querySelector('#share-button').addEventListener('click', () => {
  showToast('В будущей версии здесь будет приглашение участника в проект.');
});

document.querySelector('.mobile-menu').addEventListener('click', () => document.querySelector('.sidebar').classList.toggle('open'));
render();
