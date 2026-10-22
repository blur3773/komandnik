# Запуск и развёртывание

## Проверенный локальный стенд

```bash
python -m pip install -r requirements.txt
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

Нужен запущенный Docker Engine. Секреты передаются через окружение:

```bash
export SECRET_KEY="$(python -c 'import secrets; print(secrets.token_urlsafe(64))')"
export POSTGRES_PASSWORD="$(python -c 'import secrets; print(secrets.token_hex(24))')"
docker compose build
docker compose up -d
```

Сборка контейнеров пока не проверена: Docker Engine на машине не запущен.
Миграции и сбор статики выполняются в контейнере перед запуском Gunicorn.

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

## Проверка качества

```bash
python manage.py test
python manage.py makemigrations --check --dry-run
DEMO_PASSWORD='Local-Demo-2026!' python scripts/load_test.py
```

Последняя команда требует запущенный локальный демонстрационный стенд.
Результаты находятся в `artifacts/load-test.json`; критерий — отсутствие ошибок
и p95 менее 1000 мс. Этот тест проверяет 20 одновременных клиентов и чтение API,
но не заменяет нагрузочное тестирование конкурентной записи на PostgreSQL.

Настройка статики соответствует [WhiteNoise](https://whitenoise.readthedocs.io/en/stable/django.html),
кэширование — [Django 5.2 cache framework](https://docs.djangoproject.com/en/5.2/topics/cache/).
