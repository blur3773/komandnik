"""Start an isolated Linux/PostgreSQL demo without putting secrets in Git."""
import json
import os
from pathlib import Path
import secrets
import subprocess

root = Path(__file__).resolve().parent.parent
state = root / 'artifacts/docker-demo-env.json'
state.parent.mkdir(exist_ok=True)
if state.exists():
    values = json.loads(state.read_text())
else:
    values = {'SECRET_KEY': secrets.token_urlsafe(64), 'POSTGRES_PASSWORD': secrets.token_hex(24),
        'LOCAL_PORT': '8011', 'LOCAL_HTTP': '1', 'ALLOWED_HOSTS': 'localhost,127.0.0.1'}
    state.write_text(json.dumps(values))
    state.chmod(0o600)
env = os.environ.copy()
env.update(values)
subprocess.run(['docker', 'compose', '-p', 'komandnik-practicals', 'up', '--build', '-d', '--wait'], cwd=root, env=env, check=True)
print('Linux/PostgreSQL demo: http://127.0.0.1:8011/ (no demo users created automatically)')
