"""Verified weekly-AI delta installer. Never reads private config or runs AI."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time

FILES = ('data_gateway/feedback.py', 'data_gateway/feedback_ai.py',
         'data_gateway/__main__.py', 'docs/WEEKLY_FEEDBACK_AI.md',
         'docs/WEEKLY_FEEDBACK_AI_QUICKSTART.md')
PAYLOAD = FILES + ('upgrade_weekly_ai.py', 'README.md')
UNIT = 'somnus-feedback-weekly.service'
TIMER = 'somnus-feedback-weekly.timer'


def command(*args, check=True):
    return subprocess.run(args, check=check, text=True, capture_output=True)


def property_value(unit, name):
    return command('systemctl', 'show', unit, '-p', name, '--value').stdout.strip()


def replace(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix='.weekly-ai-', dir=path.parent)
    try:
        with os.fdopen(fd, 'wb') as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.chmod(temporary, 0o644)
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary): os.unlink(temporary)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--app-dir', type=Path, default=Path('/opt/somnus-gateway/app'))
    args = parser.parse_args()
    if os.name != 'posix' or os.geteuid() != 0:
        parser.error('Run with sudo on the Linux gateway.')
    app = args.app_dir.resolve(strict=True)
    python = app.parent / 'venv/bin/python'
    if not re.fullmatch(r'/[A-Za-z0-9_./-]+', str(app)) or not python.is_file():
        parser.error('Unsupported application path or missing existing venv; no changes.')
    if not (app / 'data_gateway/feedback_ai.py').is_file():
        parser.error('Requires the already deployed feedback-ai-v1 gateway; no changes.')
    source = Path(__file__).resolve().parent
    manifest = json.loads((source / 'SHA256SUMS.json').read_text(encoding='utf-8'))
    if set(manifest) != set(PAYLOAD): parser.error('Unexpected payload manifest.')
    for name in PAYLOAD:
        path = source / name
        if path.is_symlink() or not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != manifest[name]:
            parser.error('Payload checksum mismatch; no changes.')
    for name in FILES:
        path = app / name
        if path.is_symlink() or not path.resolve().is_relative_to(app):
            parser.error('Unsafe destination; no changes.')
    if property_value('somnus-gateway.service', 'User') != 'somnus-gateway':
        parser.error('Expected somnus-gateway service user; no changes.')
    gateway_exec = property_value('somnus-gateway.service', 'ExecStart')
    matches = re.findall(r'--config\s+(/[A-Za-z0-9_./-]+)(?=\s|;|$)', gateway_exec)
    if len(matches) != 1 or str(python) not in gateway_exec or '-m data_gateway' not in gateway_exec:
        parser.error('Cannot safely derive current gateway config path; no changes.')
    config = matches[0]  # Path only. Never open the private configuration.
    if property_value(UNIT, 'ActiveState') in ('activating', 'active', 'reloading'):
        parser.error('Weekly job currently running; retry after it completes. No changes.')
    timer_exists = property_value(TIMER, 'LoadState') != 'not-found'
    service_exists = property_value(UNIT, 'LoadState') != 'not-found'
    if service_exists:
        weekly_exec = property_value(UNIT, 'ExecStart')
        valid = (property_value(UNIT, 'User') == 'somnus-gateway'
                 and property_value(UNIT, 'ProtectSystem') == 'strict'
                 and '/var/lib/somnus-gateway' in property_value(UNIT, 'ReadWritePaths').split()
                 and str(python) in weekly_exec and '--config ' + config in weekly_exec
                 and 'weekly-feedback' in weekly_exec and '--ai-week' not in weekly_exec
                 and '--week-start' not in weekly_exec
                 and '/usr/bin/flock -n /var/lib/somnus-gateway/feedback-weekly.lock ' in weekly_exec)
        if not valid: parser.error('Custom weekly service requires manual review; no changes.')
    if timer_exists:
        calendar = property_value(TIMER, 'TimersCalendar')
        if 'Mon' not in calendar or '09:00:00' not in calendar or 'Asia/Shanghai' not in calendar:
            parser.error('Custom weekly timer requires manual review; no changes.')
        if property_value(TIMER, 'Unit') != UNIT:
            parser.error('Unexpected weekly timer target; no changes.')
    unit_path = Path('/etc/systemd/system') / UNIT
    timer_path = Path('/etc/systemd/system') / TIMER
    service_override = Path('/etc/systemd/system') / (UNIT + '.d/90-weekly-ai-timeout.conf')
    updates = {app / name: (source / name).read_bytes() for name in FILES}
    if not service_exists:
        updates[unit_path] = ('''[Unit]
Description=Somnus weekly feedback (rules and configured AI)
After=network.target
[Service]
Type=oneshot
User=somnus-gateway
Group=somnus-gateway
WorkingDirectory={app}
ExecStart=/usr/bin/flock -n /var/lib/somnus-gateway/feedback-weekly.lock {python} -m data_gateway --config {config} weekly-feedback
Environment=PYTHONDONTWRITEBYTECODE=1
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/somnus-gateway
UMask=0077
MemoryMax=256M
TasksMax=16
TimeoutStartSec=300
'''.format(app=app, python=python, config=config)).encode()
    if not timer_exists:
        updates[timer_path] = ('''[Unit]
Description=Somnus weekly feedback Monday 09:00 Shanghai
[Timer]
OnCalendar=Mon *-*-* 09:00:00 Asia/Shanghai
Persistent=true
AccuracySec=1min
RandomizedDelaySec=0
Unit=somnus-feedback-weekly.service
[Install]
WantedBy=timers.target
''').encode()
    updates[service_override] = b'[Unit]\nDescription=Somnus weekly feedback (rules and configured AI)\n[Service]\n# Allow the existing provider deadline without changing ExecStart.\nTimeoutStartSec=300\n'
    for path in updates:
        if path.is_symlink(): parser.error('Refusing symlink destination; no changes.')
    previous = {path: path.read_bytes() if path.exists() else None for path in updates}
    timer_active = property_value(TIMER, 'ActiveState') == 'active'
    timer_enabled = property_value(TIMER, 'UnitFileState') == 'enabled'
    # Coordinate with the unchanged weekly service without manipulating its timer.
    import fcntl
    import pwd
    import stat
    lock_path = Path('/var/lib/somnus-gateway/feedback-weekly.lock')
    identity = pwd.getpwnam('somnus-gateway')
    try:
        fd = os.open(lock_path, os.O_CREAT | os.O_EXCL | os.O_RDWR | os.O_NOFOLLOW, 0o600)
        os.fchown(fd, identity.pw_uid, identity.pw_gid)
    except FileExistsError:
        fd = os.open(lock_path, os.O_RDWR | os.O_NOFOLLOW)
    lock = os.fdopen(fd, 'r+b')
    if not stat.S_ISREG(os.fstat(fd).st_mode) or os.fstat(fd).st_uid != identity.pw_uid:
        lock.close()
        parser.error('Weekly lock has unexpected ownership/type; no code changes.')
    try: fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        lock.close()
        parser.error('Weekly job holds its shared lock; retry after completion. No code changes.')
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    backup = app.parent / 'backups' / ('weekly-ai-' + stamp)
    backup.mkdir(parents=True, mode=0o700)
    os.chmod(backup, 0o700)
    index = {}
    for number, (path, data) in enumerate(previous.items()):
        saved = str(number) + '.bak'
        index[str(path)] = saved if data is not None else None
        if data is not None: (backup / saved).write_bytes(data)
    (backup / 'manifest.json').write_text(json.dumps(index, indent=2), encoding='utf-8')
    try:
        if property_value(UNIT, 'ActiveState') in ('activating', 'active', 'reloading'):
            raise RuntimeError('Weekly job started during preflight; retry after completion.')
        for path, data in updates.items(): replace(path, data)
        check = ('import ast,pathlib; '
                 '[ast.parse(pathlib.Path(p).read_text(encoding="utf-8-sig"),feature_version=(3,10)) for p in '
                 + repr([name for name in FILES if name.endswith('.py')]) + ']; '
                 'import data_gateway.app,data_gateway.feedback,data_gateway.feedback_ai,data_gateway.__main__')
        subprocess.run([str(python), '-B', '-c', check], cwd=app,
                       env=dict(os.environ, PYTHONDONTWRITEBYTECODE='1'), check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        command('systemctl', 'daemon-reload')
        command('systemctl', 'restart', 'somnus-gateway.service')
        for _ in range(15):
            if command('systemctl', 'is-active', '--quiet', 'somnus-gateway.service', check=False).returncode == 0:
                time.sleep(1)
                if command('systemctl', 'is-active', '--quiet', 'somnus-gateway.service', check=False).returncode == 0: break
            time.sleep(1)
        else: raise RuntimeError('Gateway did not stay active.')
        if not timer_exists: command('systemctl', 'enable', TIMER)
        if (property_value(TIMER, 'ActiveState') == 'active') != timer_active:
            raise RuntimeError('Timer verification failed.')
    except Exception:
        if not timer_exists and not timer_enabled: command('systemctl', 'disable', TIMER, check=False)
        for path, data in previous.items():
            if data is None:
                if path.exists(): path.unlink()
            else: replace(path, data)
        command('systemctl', 'daemon-reload', check=False)
        command('systemctl', 'restart', 'somnus-gateway.service', check=False)
        # Existing timer was never stopped or restarted, preserving its state.
        print('Upgrade failed; original code and unit files restored. Existing timer was not stopped or restarted.', file=sys.stderr)
        print('Previous timer active=' + str(timer_active) + '; enabled=' + str(timer_enabled), file=sys.stderr)
        print('Backup: ' + str(backup), file=sys.stderr)
        lock.close()
        return 1
    print('Weekly AI code installed; gateway active; Monday 09:00 Asia/Shanghai timer configured.')
    print('No AI request or historical backfill was run. Existing profile, keys, nginx and databases unchanged.')
    print('Timer active=' + str(timer_active) + '; it was not started or restarted. Persistent setting preserved.')
    if not timer_active:
        print('Timer is not running. Explicitly start it when ready; Persistent=true may immediately catch up a missed run and incur AI charges.')
    print('Backup: ' + str(backup))
    lock.close()
    return 0


if __name__ == '__main__': raise SystemExit(main())
