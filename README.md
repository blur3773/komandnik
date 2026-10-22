# Командник

## Готовый учебный стенд и отчёты

Работы №1–6: [отчёт](docs/practicals/01-06.md), Word-файл в `docs/practicals/`.
Проверенный запуск с отдельной демонстрационной БД:

```bash
python -m pip install -r requirements.txt
python scripts/run_local_production.py
```

Открыть http://127.0.0.1:8010/, войти `load_user_0` / `Local-Demo-2026!`.
Это локальные учебные аккаунты. Подробности, production-профиль и Docker/PostgreSQL:
[docs/deployment.md](docs/deployment.md). Публичный сервер пока не настроен.

Монолитное веб-приложение для управления задачами студенческих проектных команд.

## Команда

| Участник | Роль | Основная ветка |
| --- | --- | --- |
| Лёня | Тимлид и системный аналитик | `feature/analysis` |
| Никита | Backend-разработчик | `feature/backend` |
| Максим | Frontend-разработчик и тестировщик | `feature/frontend` |

## Правила работы

1. `main` хранит проверенную общую версию.
2. Новая задача выполняется в отдельной ветке от актуального `main`.
3. Изменения отправляются на GitHub через `git push`.
4. Перед слиянием в `main` создаётся Pull Request и его просматривает хотя бы один участник команды.
5. Нельзя добавлять в Git пароли, `.env`, базу `db.sqlite3` и файлы виртуального окружения.

## Ветки

- `main` — стабильная общая версия;
- `feature/frontend` — HTML, CSS, JavaScript, шаблоны и ручные проверки;
- `feature/backend` — Django, модели, миграции, авторизация и серверная логика;
- `feature/analysis` — требования, документация, диаграммы и план проекта.

Ветки не закреплены за человеком навсегда: для каждой отдельной задачи лучше создать ветку вида `feature/frontend-project-page` или `feature/backend-auth`.

## Первые задачи

1. Лёня: подтвердить требования первой версии и подготовить эскизы экранов.
2. Никита: создать Django-проект, приложения `accounts`, `projects` и `tasks`, затем описать модели данных.
3. Максим: подготовить базовый стиль и HTML-шаблон главной страницы после согласования данных форм с Никитой.

## Как начать работу

```bash
git clone <ссылка-на-репозиторий>
cd komandnik
git switch feature/frontend  # или feature/backend / feature/analysis
git pull origin main
```

## Запуск бэкенда

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.lock
cp .env.example .env
set -a
source .env
set +a
python manage.py migrate
python manage.py createsuperuser
python manage.py runserver
```

Переменные из `.env` нужно экспортировать в окружение перед запуском либо настроить через используемую среду разработки. Команды `set -a`, `source .env`, `set +a` выполняют это для текущего сеанса shell. По умолчанию приложение использует локальную SQLite-базу `db.sqlite3`.

API доступен с префиксом `/api/`. Зафиксированный контракт для интеграции с фронтендом находится в [`docs/api.md`](docs/api.md).

Запуск автоматических тестов:

```bash
python manage.py test
```

После изменения файлов:

```bash
git add <файлы>
git commit -m "Краткое описание изменения"
git push -u origin <имя-ветки>
```

## Frontend и API

Главная страница `/` отдаётся Django. Frontend использует те же сессии и CSRF-токен, что и API: вход, регистрация, создание проекта, добавление участника, создание задач и смена их статусов выполняются через сервер.

После запуска `python manage.py runserver` откройте `http://127.0.0.1:8000/`. Исходники интерфейса находятся в `templates/index.html`, `static/css/styles.css` и `static/js/app.js`. Актуальный контракт API находится в [`docs/api.md`](docs/api.md).

## Практические занятия 1–16

Доработки собраны в ветке `codex/practicals-1-16`. Проверены CRUD интерфейса и API,
права участников, фильтрация, кэш статистики, Linux-контейнеры с PostgreSQL, резервная
копия и healthcheck. Учебный контейнерный стенд: `python scripts/docker_demo.py`,
адрес http://127.0.0.1:8011/. Локальный SQLite-стенд: `python scripts/run_local_production.py`,
адрес http://127.0.0.1:8010/. Демонстрационный вход: `load_user_0` / `Local-Demo-2026!`.
Эти аккаунты предназначены исключительно для локальной проверки.

- [Инструкция запуска и границы проверки](docs/deployment.md)
- [Матрица практических занятий](docs/practicals/status.md)
- [Отчёт 1–6, Word](docs/practicals/Практики_01-06_Командник.docx)
- [Отчёт 7–16, Word](docs/practicals/Практики_07-16_Командник.docx)
- [Справочник API](docs/api-reference.md), [решение по архитектуре](docs/architecture/ADR-001.md), [UI/UX](docs/ui-ux.md)

Измерения локального PostgreSQL-стенда: 31 успешный тест; 400/400 запросов,
p95 77,15 мс; восстановлено 500 задач. Публичный сервер не развёрнут.
