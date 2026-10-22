# Запуск и развёртывание

## Проверенный локальный стенд

```bash
python -m pip install -r requirements.lock
python scripts/run_local_production.py
```

Открыть http://127.0.0.1:8010/. Стенд использует Gunicorn, `DEBUG=False`, WhiteNoise
и отдельную базу `artifacts/demo.sqlite3`. Основная `db.sqlite3` не изменяется.
Создаются только демонстрационные пользователи `load_user_0` … `load_user_19`,
10 проектов и 500 задач. Пароль локального стенда — `Local-Demo-2026!`,
либо значение `DEMO_PASSWORD`. Эти учётные записи нельзя переносить на публичный сервер.

Профиль `LOCAL_HTTP=1` допускает HTTP исключительно для проверки на loopback.
Он не предназначен для публикации. База остаётся после остановки, повторное заполнение
запрещено командой `seed_demo` во избежание дубликатов.

## Контейнеры с PostgreSQL

Проверено 22.10.2026 на Docker Engine 29.2.1. Рекомендуемый учебный запуск:

```bash
python scripts/docker_demo.py
```

Адрес — http://127.0.0.1:8011/. Скрипт сохраняет случайные локальные секреты в
игнорируемый Git файл `artifacts/docker-demo-env.json` с правами 0600.
Контейнер приложения работает от пользователя app (UID 1000), PostgreSQL не публикует
свой порт. Миграции и сбор статики выполняются перед запуском Gunicorn; зависимости
зафиксированы в `requirements.lock`. На текущем стенде демонстрационные данные уже созданы.
На новом пустом стенде их можно добавить явно:

```bash
docker exec -e DEMO_PASSWORD='Local-Demo-2026!' komandnik-practicals-web-1 python manage.py seed_demo --confirm-demo
python scripts/probe.py http://127.0.0.1:8011
```

Проверены сборка, готовность контейнеров, миграции, 31 тест с PostgreSQL, нагрузка
400 запросов без ошибок и восстановление резервной копии в отдельную базу.
Повторная сборка сохраняет данные в именованном томе; не удалять том с нужными данными.
Для остановки без удаления тома: `docker stop komandnik-practicals-web-1 komandnik-practicals-db-1`.

`/health/` проверяет доступность БД. Docker healthcheck и `scripts/probe.py` дают
проверку готовности, а не полноценный сервис оповещения. Логи: `docker logs
komandnik-practicals-web-1`. В `deploy/` находятся шаблоны systemd и nginx для
отдельного сервера; они не установлены на этой машине.

## Публичный сервер

Нужны выделенный сервер и домен. Установить `DJANGO_SETTINGS_MODULE=config.production`,
длинный случайный `SECRET_KEY`, точный `ALLOWED_HOSTS`, `CSRF_TRUSTED_ORIGINS=https://ваш-домен`
и строку PostgreSQL `DATABASE_URL`. `LOCAL_HTTP` не задавать. Gunicorn привязать к loopback
или закрытой сети; публичный порт обслуживает reverse proxy с действующим TLS-сертификатом.
При доверенном proxy установить `TRUST_PROXY=1`; proxy должен перезаписывать
`X-Forwarded-Proto` и не пропускать произвольное клиентское значение.

```bash
python manage.py migrate --noinput
python manage.py collectstatic --noinput
python manage.py check --deploy
gunicorn config.wsgi:application --bind 127.0.0.1:8000 --workers 2
```

Production-профиль включает HTTPS redirect, Secure-cookie и HSTS. Проверка оставляет
W021: preload намеренно отключён до решения владельца домена. Подписывать домен на
preload нельзя без проверки всех поддоменов. Это не отключает HSTS.

## Данные и восстановление

Сначала остановить запись приложения; для SQLite использовать команду `.backup`
через sqlite3 либо Python `sqlite3.Connection.backup`. Копирование открытой БД обычным
`cp` не гарантирует согласованность. Для PostgreSQL применять `pg_dump`/`pg_restore`.
После восстановления выполнить миграции и проверку авторизации. Резервные копии и
секреты не хранятся в Git; доступ к ним выдаётся администратору сервера.

`python scripts/backup_smoke.py` делает учебный PostgreSQL dump и восстанавливает его
в отдельную базу `komandnik_restore_check`. Проверка уже выполнена: в исходной и
восстановленной базе по 500 задач. Скрипт намеренно не перезаписывает существующую
проверочную базу; для повторного прогона сначала согласовать новый изолированный стенд.

## Проверка качества

```bash
python manage.py test
python manage.py makemigrations --check --dry-run
DEMO_PASSWORD='Local-Demo-2026!' python scripts/load_test.py
```

Последняя команда требует запущенный локальный демонстрационный стенд на 8010.
Для PostgreSQL добавить `--base http://127.0.0.1:8011 --output artifacts/load-test-postgres.json`.
Результаты находятся в `artifacts/load-test.json`; критерий — отсутствие ошибок
и p95 менее 1000 мс. Этот тест проверяет 20 одновременных клиентов и чтение API,
но не заменяет нагрузочное тестирование конкурентной записи на PostgreSQL.
Workflow `.github/workflows/tests.yml` подготовлен для GitHub Actions, но ещё не
запускался на GitHub: текущая ветка не отправлена. Ручные локальные проверки выполнены.

Настройка статики соответствует [WhiteNoise](https://whitenoise.readthedocs.io/en/stable/django.html),
кэширование — [Django 5.2 cache framework](https://docs.djangoproject.com/en/5.2/topics/cache/).
