#!/bin/bash
# Root-only repair for the earlier bootstrap nginx upstream-name mismatch.
set -euo pipefail
test "$(id -u)" = 0 || { echo 'Run as root.' >&2; exit 1; }
test "$#" = 1 || { echo 'Usage: repair-localhost-tls.sh SERVER_IP' >&2; exit 1; }
server_ip=$(python3 - "$1" <<'IP'
import ipaddress, sys
print(ipaddress.ip_address(sys.argv[1]))
IP
)
conf=/etc/nginx/sites-available/somnus-gateway
tls=/etc/somnus-gateway/tls
test -f "$tls/server.crt" && test -f "$tls/server.key" && test -f "$conf"
# Fail before changing anything if this is not the known bootstrap config.
python3.10 - "$conf" <<'PY'
from pathlib import Path
import sys
text = Path(sys.argv[1]).read_text()
assert text.count('proxy_ssl_name 127.0.0.1;') == 1, 'Expected exactly one old proxy_ssl_name; review config manually.'
assert 'proxy_ssl_verify on;' in text, 'Upstream verification must stay enabled.'
PY
umask 077
backup=$(mktemp -d /root/somnus-gateway-tls-backup-XXXXXXXX)
cp -p "$tls/server.crt" "$backup/server.crt"
cp -p "$tls/server.key" "$backup/server.key"
cp -p "$conf" "$backup/nginx-site.conf"
echo "Backup (private key included; keep private): $backup"
openssl req -x509 -newkey rsa:3072 -sha256 -days 365 -nodes \
  -keyout "$backup/new-server.key" -out "$backup/new-server.crt" \
  -subj '/CN=localhost' \
  -addext "subjectAltName=DNS:localhost,IP:$server_ip,IP:127.0.0.1" \
  -addext 'basicConstraints=critical,CA:TRUE' \
  -addext 'keyUsage=critical,digitalSignature,keyEncipherment,keyCertSign' \
  -addext 'extendedKeyUsage=serverAuth'
openssl verify -CAfile "$backup/new-server.crt" -verify_hostname localhost "$backup/new-server.crt"
openssl verify -CAfile "$backup/new-server.crt" -verify_ip 127.0.0.1 "$backup/new-server.crt"
openssl verify -CAfile "$backup/new-server.crt" -verify_ip "$server_ip" "$backup/new-server.crt"
install -m 640 -o root -g somnus-gateway "$backup/new-server.key" "$tls/server.key"
install -m 644 -o root -g root "$backup/new-server.crt" "$tls/server.crt"
python3.10 - "$conf" <<'PY'
from pathlib import Path
import sys
p = Path(sys.argv[1])
text = p.read_text()
assert text.count('proxy_ssl_name 127.0.0.1;') == 1
p.write_text(text.replace('proxy_ssl_name 127.0.0.1;', 'proxy_ssl_name localhost;'))
PY
nginx -t
systemctl restart somnus-gateway
systemctl reload nginx
echo 'Unauthenticated health should be 401; business route should be 503:'
status=000
for attempt in $(seq 1 30); do
  status=$(curl --connect-timeout 2 --max-time 3 --cacert "$tls/server.crt" -s -o /dev/null -w '%{http_code}' https://127.0.0.1/api/data-gateway/health || true)
  if test "$status" = 401; then break; fi
  sleep 1
done
echo "health: $status"
test "$status" = 401 || { echo 'Health did not become ready; inspect journalctl/nginx error log. Original files remain in the printed backup directory.' >&2; exit 1; }
curl --cacert "$tls/server.crt" -s -o /dev/null -w '%{http_code}\n' https://127.0.0.1/api/workbench
