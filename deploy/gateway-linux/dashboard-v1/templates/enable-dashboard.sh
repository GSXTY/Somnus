#!/bin/bash
# Existing account-enabled/feedback-v1 gateway -> schema3, preserving every database/blob.
set -euo pipefail
test "$(id -u)" = 0 || { echo 'Run as root.' >&2; exit 1; }
exec 9>/run/somnus-gateway-upgrade.lock
flock -n 9 || { echo 'Another gateway upgrade is running.' >&2; exit 1; }
source_dir=$(cd -- "${1:-$(dirname -- "${BASH_SOURCE[0]}")}" && pwd)
live=/opt/somnus-gateway/app
config=/etc/somnus-gateway/gateway.env
site=/etc/nginx/sites-available/somnus-gateway
snippet=/etc/nginx/snippets/somnus-feedback-upstream.conf
image_snippet=/etc/nginx/snippets/somnus-feedback-images.conf
dashboard_snippet=/etc/nginx/snippets/somnus-dashboard-upstream.conf
state=/var/lib/somnus-gateway
python=/opt/somnus-gateway/venv/bin/python
timer=/etc/systemd/system/somnus-feedback-weekly.timer
unit=/etc/systemd/system/somnus-feedback-weekly.service
test -f "$source_dir/data_gateway/feedback.py" && test -f "$source_dir/somnus-feedback-weekly.timer"
test -f "$source_dir/data_gateway/feedback_images.py" && test -f "$source_dir/nginx-dashboard-site.conf"
test -d "$live" && test "$source_dir" != "$live"
case "$source_dir/" in "$live/"*) echo 'Stage must be outside the live application tree.' >&2; exit 1;; esac
test -f "$config" && test -f "$site" && test -f /etc/nginx/snippets/somnus-gateway-upstream.conf
test -x "$python" && id somnus-gateway >/dev/null
test -f /etc/somnus-gateway/db-check.env && test -f "$source_dir/sql-tables.txt"
openssl verify -CAfile /etc/somnus-gateway/tls/server.crt -verify_hostname localhost /etc/somnus-gateway/tls/server.crt
"$python" - "$config" <<'PY'
from pathlib import Path
import sys
values = {}
for raw in Path(sys.argv[1]).read_text().splitlines():
    if raw.strip().startswith('#') or '=' not in raw: continue
    key, value = raw.split('=', 1)
    if key.strip() in ('DATA_AGENT_GATEWAY_ACCOUNTS_DB', 'DATA_AGENT_GATEWAY_FEEDBACK_DB'):
        key = key.strip()
        assert key not in values, 'Duplicate private DB configuration requires review.'
        values[key] = value.strip().strip('"\x27')
assert values.get('DATA_AGENT_GATEWAY_ACCOUNTS_DB') == '/var/lib/somnus-gateway/accounts.sqlite3', 'Upgrade the account service first, or review custom account DB path.'
assert values.get('DATA_AGENT_GATEWAY_FEEDBACK_DB', '') in ('', '/var/lib/somnus-gateway/feedback.sqlite3'), 'Existing feedback DB path requires manual review.'
PY
test -f "$state/accounts.sqlite3" || { echo 'Existing account DB is missing; do not create a replacement during upgrade.' >&2; exit 1; }
"$python" - "$state/accounts.sqlite3" <<'PY'
from contextlib import closing
from pathlib import Path
import sqlite3
import sys
with closing(sqlite3.connect(Path(sys.argv[1]).as_uri() + '?mode=ro', uri=True)) as db:
    assert db.execute("SELECT 1 FROM account_users WHERE role='admin' AND active=1 LIMIT 1").fetchone(), 'Existing active administrator is required; resolve account recovery first.'
PY
("$python" -m pip install --only-binary=:all: -r "$source_dir/requirements-linux.txt")
"$python" -c "import PIL; from PIL import Image, features; assert PIL.__version__ == '12.3.0' and features.check('webp')"
(cd "$source_dir" && PYTHONDONTWRITEBYTECODE=1 "$python" database_preflight.py /etc/somnus-gateway/db-check.env sql-tables.txt)
schema_before=$("$python" - "$state/feedback.sqlite3" <<'PY'
from pathlib import Path
from contextlib import closing
import sqlite3
import sys
p = Path(sys.argv[1])
if p.exists():
    with closing(sqlite3.connect(p.as_uri() + '?mode=ro', uri=True)) as db:
        print(db.execute('PRAGMA user_version').fetchone()[0])
else:
    print(0)
PY
)
(cd "$source_dir" && PYTHONDONTWRITEBYTECODE=1 "$python" smoke_check.py)
umask 077
backup=$(mktemp -d /opt/somnus-gateway/backup-dashboard-XXXXXXXX)
cp -p "$config" "$backup/gateway.env"
cp -p "$site" "$backup/nginx-site.conf"
for file in "$snippet" "$image_snippet" "$dashboard_snippet" "$timer" "$unit"; do
  if test -f "$file"; then cp -p "$file" "$backup/$(basename "$file")"; fi
done
timer_enabled=$(systemctl is-enabled somnus-feedback-weekly.timer 2>/dev/null || true)
timer_active=$(systemctl is-active somnus-feedback-weekly.timer 2>/dev/null || true)
app_moved=0
stopped=0
complete=0
compat_disabled=0
rollback() {
  result=$?
  trap - EXIT
  if test "$result" != 0 && test "$stopped" = 1 && test "$complete" = 0; then
    echo "Upgrade failed. Restoring code/config from $backup; current databases are retained." >&2
    systemctl stop somnus-feedback-weekly.timer somnus-feedback-weekly.service somnus-gateway || true
    if test "$app_moved" = 1; then
      if test -d "$live"; then mv "$live" "$backup/failed-app"; fi
      mv "$backup/app" "$live"
    fi
    cp -p "$backup/gateway.env" "$config"
    # Previous code cannot open schema3. Never revert the live DB: new records/images
    # may already exist. Disable only feedback until this v3 upgrade is retried.
    if test "$schema_before" -lt 3 && test -f "$state/feedback.sqlite3"; then
      compat_disabled=$("$python" - "$state/feedback.sqlite3" "$config" <<'PY'
from contextlib import closing
from pathlib import Path
import sqlite3
import sys
with closing(sqlite3.connect(Path(sys.argv[1]).as_uri() + '?mode=ro', uri=True)) as db:
    incompatible = db.execute('PRAGMA user_version').fetchone()[0] >= 3
if incompatible:
    path = Path(sys.argv[2]); rows = path.read_text().splitlines(keepends=True)
    prefix = 'DATA_AGENT_GATEWAY_FEEDBACK_DB'
    path.write_text(''.join(prefix + '=\n' if '=' in line and line.split('=',1)[0].strip() == prefix else line for line in rows))
print(1 if incompatible else 0)
PY
)
      if test "$compat_disabled" = 1; then echo 'Feedback temporarily disabled for old-code compatibility. Schema3 DB/images retained; rerun v3 upgrade.' >&2; fi
    fi
    cp -p "$backup/nginx-site.conf" "$site"
    for file in "$snippet" "$image_snippet" "$dashboard_snippet" "$timer" "$unit"; do
      if test -f "$backup/$(basename "$file")"; then cp -p "$backup/$(basename "$file")" "$file"; else rm -f -- "$file"; fi
    done
    systemctl daemon-reload
    if nginx -t; then systemctl start somnus-gateway || true; systemctl reload nginx || true; fi
    if test "$compat_disabled" = 1; then
      systemctl disable --now somnus-feedback-weekly.timer 2>/dev/null || true
    else
      if test "$timer_enabled" = enabled; then systemctl enable somnus-feedback-weekly.timer || true; else systemctl disable somnus-feedback-weekly.timer 2>/dev/null || true; fi
      if test "$timer_active" = active; then systemctl start somnus-feedback-weekly.timer || true; fi
    fi
  fi
  exit "$result"
}
trap rollback EXIT
# Stop both scheduler and any in-flight oneshot, then hold its exact shared lock.
stopped=1
if systemctl cat somnus-feedback-weekly.timer >/dev/null 2>&1; then systemctl stop somnus-feedback-weekly.timer; fi
if systemctl cat somnus-feedback-weekly.service >/dev/null 2>&1; then systemctl stop somnus-feedback-weekly.service; fi
systemctl stop somnus-gateway
install -d -m 700 -o somnus-gateway -g somnus-gateway "$state"
test ! -L "$state/feedback-weekly.lock"
if test ! -e "$state/feedback-weekly.lock"; then install -m 600 -o somnus-gateway -g somnus-gateway /dev/null "$state/feedback-weekly.lock"; fi
chown somnus-gateway:somnus-gateway "$state/feedback-weekly.lock"
chmod 600 "$state/feedback-weekly.lock"
exec 8<>"$state/feedback-weekly.lock"
flock -w 130 8
# sqlite backup API preserves a coherent snapshot, including possible WAL contents.
"$python" - "$state" "$backup" <<'PY'
from contextlib import closing
from pathlib import Path
import sqlite3
import sys
for name in ('accounts.sqlite3', 'feedback.sqlite3'):
    source = Path(sys.argv[1]) / name
    if source.exists():
        with closing(sqlite3.connect(source.as_uri() + '?mode=ro', uri=True)) as src, closing(sqlite3.connect(Path(sys.argv[2]) / name)) as dst:
            src.backup(dst)
PY
mv "$live" "$backup/app"
app_moved=1
cp -a "$source_dir" "$live"
chmod -R u=rwX,go=rX "$live"
"$python" - "$config" <<'PY'
from pathlib import Path
import sys
p = Path(sys.argv[1]); text = p.read_text(); lines = text.splitlines(keepends=True)
prefix = 'DATA_AGENT_GATEWAY_FEEDBACK_DB'
matching = [i for i,line in enumerate(lines) if '=' in line and line.split('=',1)[0].strip() == prefix]
assert len(matching) <= 1
if matching:
    lines[matching[0]] = prefix + '=/var/lib/somnus-gateway/feedback.sqlite3\n'
    p.write_text(''.join(lines))
else:
    p.write_text(text + ('\n' if text and not text.endswith('\n') else '') + prefix + '=/var/lib/somnus-gateway/feedback.sqlite3\n')
PY
"$python" - "$config" /etc/somnus-gateway/db-check.env "$live/sql-tables.txt" <<'PY'
from pathlib import Path
import re, sys
from urllib.parse import urlsplit
try:
    config, checked, tables_file = map(Path, sys.argv[1:])
    values = {}
    for line in checked.read_text().splitlines():
        if line.strip().startswith('#') or '=' not in line: continue
        key,value=line.split('=',1)
        if key.strip() == 'ANALYTICS_DB_URL':
            assert key.strip() not in values
            values[key.strip()] = value.strip().strip('"\x27')
    url=values['ANALYTICS_DB_URL']
    assert urlsplit(url).scheme in ('mysql','mysql+pymysql') and '\n' not in url and '\r' not in url
    tables=[line.strip() for line in tables_file.read_text().splitlines() if line.strip()]
    assert tables and len(tables)<=100 and len(tables)==len(set(tables))
    assert all(re.fullmatch(r'[a-z_][a-z0-9_]*',table) for table in tables)
    updates={'ANALYTICS_DB_URL':url,'ANALYTICS_SQL_TABLES':','.join(tables),'DATA_AGENT_GATEWAY_SQL_TABLES':','.join(tables),
             'DATA_AGENT_GATEWAY_ACCOUNT_DASHBOARD_ENABLED':'1','DATA_AGENT_GATEWAY_SQL_ENABLED':'1','DATA_AGENT_GATEWAY_ACCOUNT_SQL_ROLES':'admin,member','DATA_AGENT_GATEWAY_DEEP_ENABLED':'0',
             'ANALYTICS_SQL_MAX_ROWS':'200','ANALYTICS_SQL_TIMEOUT':'15'}
    lines=config.read_text().splitlines(); seen=set(); result=[]
    for line in lines:
        key=line.split('=',1)[0].strip() if '=' in line and not line.strip().startswith('#') else ''
        if key in updates:
            assert key not in seen
            seen.add(key); result.append(key+'='+updates[key])
        else: result.append(line)
    result.extend(key+'='+value for key,value in updates.items() if key not in seen)
    config.write_text('\n'.join(result)+'\n');config.chmod(0o600)
except Exception:
    raise SystemExit('Database configuration failed; private values intentionally not printed.') from None
print('Checked database URL installed; allowlist enabled for all active authenticated admin/member accounts.')
PY
chown root:somnus-gateway "$config"
chmod 640 "$config"
runuser -u somnus-gateway -- test -r "$config"
cd "$live"
# Bounded missing-week generation under service UID; no password, model or client needed.
runuser -u somnus-gateway -- env -u DATA_AGENT_GATEWAY_ACCOUNTS_DB -u DATA_AGENT_GATEWAY_FEEDBACK_DB PYTHONDONTWRITEBYTECODE=1 "$python" -m data_gateway --config "$config" weekly-feedback
install -m 644 "$live/nginx-feedback-upstream.conf" "$snippet"
install -m 644 "$live/nginx-feedback-images.conf" "$image_snippet"
install -m 644 "$live/nginx-dashboard-upstream.conf" "$dashboard_snippet"
install -m 644 "$live/nginx-dashboard-site.conf" "$site"
install -m 644 "$live/somnus-feedback-weekly.service" "$unit"
install -m 644 "$live/somnus-feedback-weekly.timer" "$timer"
nginx -t
systemctl daemon-reload
systemctl start somnus-gateway
systemctl reload nginx
status=000
for attempt in $(seq 1 30); do
  status=$(curl --connect-timeout 2 --max-time 3 --cacert /etc/somnus-gateway/tls/server.crt -s -o /dev/null -w '%{http_code}' https://127.0.0.1/api/data-gateway/health || true)
  if test "$status" = 401; then break; fi
  sleep 1
done
test "$status" = 401 || { echo 'Health did not become ready.' >&2; exit 1; }
"$python" - <<'PY'
import json
import os
import ssl
from pathlib import Path
from urllib.request import Request, build_opener, HTTPSHandler, ProxyHandler, HTTPRedirectHandler
from server.cli import load_env
class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs): return None
try:
    os.environ.pop('DATA_AGENT_GATEWAY_TOKENS', None)
    load_env('/etc/somnus-gateway/gateway.env')
    token = os.environ['DATA_AGENT_GATEWAY_TOKENS'].split(',')[0].strip()
    ctx = ssl.create_default_context(cafile='/etc/somnus-gateway/tls/server.crt')
    opener = build_opener(ProxyHandler({}), HTTPSHandler(context=ctx), NoRedirect())
    request = Request('https://127.0.0.1/api/data-gateway/health', headers={'Authorization': 'Bearer ' + token})
    with opener.open(request, timeout=5) as response: raw = response.read(65537)
    assert len(raw) <= 65536
    health = json.loads(raw)
    assert health.get('accounts_enabled') is True and health.get('feedback_enabled') is True
    assert health.get('feedback_schema') == 3
    assert health.get('sql_enabled') is True and health.get('deep_analysis_enabled') is False
    assert health.get('dashboard_enabled') is True
    tables = [line.strip() for line in Path('/opt/somnus-gateway/app/sql-tables.txt').read_text().splitlines() if line.strip()]
    for path, body in [('/api/sql/schema', None), ('/api/sql/query', json.dumps({'sql':'SELECT 1 FROM `'+tables[0]+'` LIMIT 1'}).encode())]:
        headers={'Authorization':'Bearer '+token}
        if body is not None: headers['Content-Type']='application/json'
        request=Request('https://127.0.0.1'+path,data=body,headers=headers)
        with opener.open(request,timeout=20) as response:
            assert response.status==200
            result=response.read(2097153)
        assert len(result)<=2097152 and isinstance(json.loads(result),dict)
    request=Request('https://127.0.0.1/api/workbench?source=live&model=all',headers={'Authorization':'Bearer '+token})
    with opener.open(request,timeout=90) as response:
        assert response.status==200
        dashboard_raw=response.read(2097153)
    assert len(dashboard_raw)<=2097152
    overview=json.loads(dashboard_raw)
    assert overview.get('source',{}).get('mode')=='live' and overview['source'].get('connected') is True
    assert overview.get('users')==[] and overview.get('alerts')==[]
except Exception:
    raise SystemExit('Authenticated feature health failed; credentials/response intentionally not printed.') from None
print('Health PASS: accounts/feedback schema3 enabled, SQL/dashboard enabled; deep disabled.')
PY
# Release before enabling Persistent timer; otherwise its immediate catch-up would contend.
flock -u 8
exec 8>&-
systemctl enable --now somnus-feedback-weekly.timer
systemctl start somnus-feedback-weekly.service
systemctl is-active --quiet somnus-gateway
systemctl is-active --quiet somnus-feedback-weekly.timer
complete=1
echo "Feedback upgrade complete. Private code/config/DB backup: $backup"
echo 'All active authenticated accounts can use allowlisted read-only SQL. Schema3 migration complete. Account DB, TLS and legacy credentials retained. Raw/images remain owner/admin-only; assignee may only follow status.'
systemctl list-timers somnus-feedback-weekly.timer --no-pager
