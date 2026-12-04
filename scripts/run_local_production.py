"""Launch isolated local production-profile demo; secrets stay in child env."""
import os
from pathlib import Path
import secrets
import sqlite3
import subprocess
import sys

root = Path(__file__).resolve().parent.parent
artifacts = root / 'artifacts'
artifacts.mkdir(exist_ok=True)
env = os.environ.copy()
env.update(DJANGO_SETTINGS_MODULE='config.production', SECRET_KEY=secrets.token_urlsafe(64),
    ALLOWED_HOSTS='127.0.0.1,localhost,testserver', DATABASE_URL='sqlite:////' + str(artifacts / 'demo.sqlite3').lstrip('/'),
    LOCAL_HTTP='1', DEMO_PASSWORD=os.environ.get('DEMO_PASSWORD', 'Local-Demo-2026!'))
for command in [('manage.py', 'migrate', '--noinput'), ('manage.py', 'collectstatic', '--noinput')]:
    subprocess.run([sys.executable, *command], cwd=root, env=env, check=True)
with sqlite3.connect(artifacts / 'demo.sqlite3') as connection:
    has_demo = connection.execute("SELECT 1 FROM auth_user WHERE username = ?", ('load_user_0',)).fetchone()
if has_demo:
    print('Using existing local demo data; no users or tasks were overwritten.', flush=True)
else:
    subprocess.run([sys.executable, 'manage.py', 'seed_demo', '--confirm-demo'], cwd=root, env=env, check=True)
subprocess.run([sys.executable, '-m', 'gunicorn', 'config.wsgi:application', '--bind', '127.0.0.1:8010',
    '--workers', '2', '--threads', '4', '--access-logfile', '-'], cwd=root, env=env, check=True)
