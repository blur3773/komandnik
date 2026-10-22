"""Verify PostgreSQL dump/restore on the task-owned demo containers."""
import subprocess
from pathlib import Path

name='komandnik-practicals-db-1'
def call(*args, **kwargs):
    return subprocess.run(['docker','exec',*args],check=True,**kwargs)

target=Path('artifacts/postgres-demo.sql')
target.parent.mkdir(exist_ok=True)
with target.open('wb') as f:
    call(name,'pg_dump','-U','komandnik','--no-owner','komandnik',stdout=f)
target.chmod(0o600)
call(name,'createdb','-U','komandnik','komandnik_restore_check')
with target.open('rb') as f:
    call('-i',name,'psql','-U','komandnik','-v','ON_ERROR_STOP=1','-d','komandnik_restore_check',stdin=f,stdout=subprocess.DEVNULL)
query='SELECT count(*) FROM tasks_task;'
original=call(name,'psql','-U','komandnik','-At','-d','komandnik','-c',query,stdout=subprocess.PIPE).stdout
restored=call(name,'psql','-U','komandnik','-At','-d','komandnik_restore_check','-c',query,stdout=subprocess.PIPE).stdout
assert original == restored and int(original) == 500, (original,restored)
print('Backup/restore verified: 500 tasks in source and restored DB.')
