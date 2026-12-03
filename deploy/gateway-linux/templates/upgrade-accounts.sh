#!/bin/bash
# Source-only gateway upgrade; run from an interactive Ubuntu administrator terminal.
set -euo pipefail
test "$(id -u)" = 0 || { echo 'Run as root.' >&2; exit 1; }
test -t 0 || { echo 'Use an interactive terminal for the private administrator password prompts.' >&2; exit 1; }
exec 9>/run/somnus-gateway-upgrade.lock
flock -n 9 || { echo 'Another gateway upgrade is running.' >&2; exit 1; }
source_dir=$(cd -- "${1:-$(dirname -- "${BASH_SOURCE[0]}")}" && pwd)
live=/opt/somnus-gateway/app
config=/etc/somnus-gateway/gateway.env
site=/etc/nginx/sites-available/somnus-gateway
snippet=/etc/nginx/snippets/somnus-gateway-upstream.conf
database=/var/lib/somnus-gateway/accounts.sqlite3
python=/opt/somnus-gateway/venv/bin/python
test -f "$source_dir/data_gateway/accounts.py" && test -f "$source_dir/nginx-upstream.conf"
test -d "$live" && test -f "$config" && test -f "$site" && test -x "$python"
openssl verify -CAfile /etc/somnus-gateway/tls/server.crt -verify_hostname localhost /etc/somnus-gateway/tls/server.crt
test "$source_dir" != "$live" || { echo 'Extract the new bundle to a separate staging directory first.' >&2; exit 1; }
id somnus-gateway >/dev/null
# Check the config without showing any token/DB values; refuse moving an existing account DB.
"$python" - "$config" <<'PY'
from pathlib import Path
import sys
rows = [line.split('=',1)[1].strip().strip('"\x27') for line in Path(sys.argv[1]).read_text().splitlines()
        if line.strip().startswith('DATA_AGENT_GATEWAY_ACCOUNTS_DB=')]
assert len(rows) <= 1 and (not rows or rows[0] in ('', '/var/lib/somnus-gateway/accounts.sqlite3')), 'Existing account DB path requires manual review.'
PY
(cd "$source_dir" && PYTHONDONTWRITEBYTECODE=1 "$python" smoke_check.py)
umask 077
backup=$(mktemp -d /opt/somnus-gateway/backup-accounts-XXXXXXXX)
cp -p "$config" "$backup/gateway.env"
cp -p "$site" "$backup/nginx-site.conf"
snippet_existed=0
if test -f "$snippet"; then cp -p "$snippet" "$backup/nginx-upstream.conf"; snippet_existed=1; fi
app_moved=0
service_stopped=0
complete=0
rollback() {
  result=$?
  trap - EXIT
  if test "$result" != 0 && test "$service_stopped" = 1 && test "$complete" = 0; then
    echo "Upgrade failed; restoring application/config from $backup. Account DB is retained." >&2
    systemctl stop somnus-gateway || true
    if test "$app_moved" = 1; then
      if test -d "$live"; then mv "$live" "$backup/failed-app"; fi
      mv "$backup/app" "$live"
    fi
    cp -p "$backup/gateway.env" "$config"
    cp -p "$backup/nginx-site.conf" "$site"
    if test "$snippet_existed" = 1; then cp -p "$backup/nginx-upstream.conf" "$snippet"; else rm -f -- "$snippet"; fi
    if nginx -t; then systemctl start somnus-gateway || true; systemctl reload nginx || true; fi
  fi
  exit "$result"
}
trap rollback EXIT
systemctl stop somnus-gateway
service_stopped=1
if test -f "$database"; then cp -p "$database" "$backup/accounts.sqlite3"; fi
mv "$live" "$backup/app"
app_moved=1
cp -a "$source_dir" "$live"
# Package files are readable code, not secrets. Private config/data stay in /etc and /var/lib.
chmod -R u=rwX,go=rX "$live"
install -d -m 700 -o somnus-gateway -g somnus-gateway /var/lib/somnus-gateway
"$python" - "$config" <<'PY'
from pathlib import Path
import sys
p = Path(sys.argv[1])
text = p.read_text()
lines = text.splitlines(keepends=True)
prefix = 'DATA_AGENT_GATEWAY_ACCOUNTS_DB='
matching = [i for i,line in enumerate(lines) if line.strip().startswith(prefix)]
if matching:
    lines[matching[0]] = prefix + '/var/lib/somnus-gateway/accounts.sqlite3\n'
    p.write_text(''.join(lines))
else:
    p.write_text(text + ('\n' if text and not text.endswith('\n') else '') + prefix + '/var/lib/somnus-gateway/accounts.sqlite3\n')
PY
if test -f "$database"; then chown somnus-gateway:somnus-gateway "$database"; chmod 600 "$database"; fi
cd "$live"
# Detect initialization need under the exact service UID, without printing account data.
needs_init=$(runuser -u somnus-gateway -- "$python" - <<'PY'
from data_gateway.accounts import Accounts
a = Accounts('/var/lib/somnus-gateway/accounts.sqlite3')
with a._db() as db:
    total = db.execute('SELECT COUNT(*) FROM account_users').fetchone()[0]
    if total and not db.execute("SELECT 1 FROM account_users WHERE role='admin' AND active=1 LIMIT 1").fetchone():
        raise SystemExit('Account database has no active administrator; stop and review recovery.')
    print('yes' if total == 0 else 'no')
PY
)
if test "$needs_init" = yes; then
  runuser -u somnus-gateway -- env -u DATA_AGENT_GATEWAY_ACCOUNTS_DB PYTHONDONTWRITEBYTECODE=1 "$python" -m data_gateway --config "$config" init-admin
elif test "$needs_init" = no; then
  echo 'Existing accounts retained; administrator initialization skipped.'
else
  echo 'Could not determine account initialization state.' >&2
  exit 1
fi
install -d -m 755 /etc/nginx/snippets
install -m 644 "$live/nginx-upstream.conf" "$snippet"
install -m 644 "$live/nginx-bootstrap.conf" "$site"
nginx -t
systemctl start somnus-gateway
systemctl reload nginx
status=000
for attempt in $(seq 1 30); do
  status=$(curl --connect-timeout 2 --max-time 3 --cacert /etc/somnus-gateway/tls/server.crt -s -o /dev/null -w '%{http_code}' https://127.0.0.1/api/data-gateway/health || true)
  if test "$status" = 401; then break; fi
  sleep 1
done
test "$status" = 401 || { echo 'Gateway did not return expected unauthenticated health 401.' >&2; exit 1; }
"$python" - <<'PY'
from pathlib import Path
import json
import ssl
from urllib.request import HTTPSHandler, HTTPRedirectHandler, ProxyHandler, Request, build_opener
class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None
try:
    from server.cli import load_env
    import os
    os.environ.pop('DATA_AGENT_GATEWAY_TOKENS', None)
    load_env('/etc/somnus-gateway/gateway.env')
    token = os.environ.get('DATA_AGENT_GATEWAY_TOKENS', '').split(',')[0].strip()
    context = ssl.create_default_context(cafile='/etc/somnus-gateway/tls/server.crt')
    opener = build_opener(ProxyHandler({}), HTTPSHandler(context=context), NoRedirect())
    request = Request('https://127.0.0.1/api/data-gateway/health', headers={'Authorization': 'Bearer ' + token})
    with opener.open(request, timeout=5) as response:
        raw = response.read(65537)
    assert len(raw) <= 65536
    health = json.loads(raw)
    assert health.get('service') == 'data-agent-gateway'
    assert health.get('accounts_enabled') is True
    assert health.get('sql_enabled') is False and health.get('deep_analysis_enabled') is False
except Exception:
    raise SystemExit('Authenticated account-health validation failed; token and response are intentionally not printed.') from None
print('Authenticated health PASS: accounts enabled; SQL/deep disabled.')
PY
systemctl is-active --quiet somnus-gateway
complete=1
echo "Upgrade complete. Backup (private config/DB): $backup"
echo 'TLS and legacy token retained. Accounts enabled; SQL/deep/business data routes remain blocked.'
echo 'Use the software to log in with the administrator credentials you just entered; no password/token is printed.'
