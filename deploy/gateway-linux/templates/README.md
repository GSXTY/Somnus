> Historical bootstrap contract. For current source packaging and compatibility limits, read [../README.md](../README.md). All IP addresses below are documentation examples.

# Ubuntu 22.04 / Python 3.10: gateway bootstrap

Source-only bundle, no real credentials/configuration/data/database/binaries.
This stage proves process liveness only, NOT database readiness. The SQLite URL is
an intentionally nonexistent placeholder required by the existing CLI. SQL/deep
are disabled. Nginx exposes only authenticated health; ALL business routes return
503 (including demo workbench). Backend remains loopback-only with HTTPS.

Run commands as root on ECS. Existing deployments must be backed up and reviewed
before extracting over them. This package does not migrate or delete any data.

## Upload and dependencies

For an existing server use ACCOUNTS-UPGRADE.md instead of overwriting app.
For a new server upload somnus-gateway-accounts.zip with SCP/SFTP to /opt/somnus-gateway, then:

```sh
cd /opt/somnus-gateway
unzip somnus-gateway-accounts.zip
python3.10 -m venv /opt/somnus-gateway/venv
venv/bin/python -m pip install --upgrade pip
venv/bin/python -m pip install -r app/requirements-linux.txt
# No-network source contract check:
cd app
../venv/bin/python smoke_check.py
```

The SQL-only dependency closure excludes numpy/pandas/Pillow/openpyxl and deep
analysis. Root repository requirements include packages incompatible with Python
3.10; use this requirements-linux.txt. Local installed package metadata supports
3.10; actual Linux wheel download/installation must be verified by these commands.

## Account and private configuration

```sh
id somnus-gateway >/dev/null 2>&1 || useradd --system --home /var/lib/somnus-gateway --shell /usr/sbin/nologin somnus-gateway
install -d -m 750 -o root -g somnus-gateway /etc/somnus-gateway /etc/somnus-gateway/tls
install -d -m 700 -o somnus-gateway -g somnus-gateway /var/lib/somnus-gateway
install -m 640 -o root -g somnus-gateway gateway.env.example /etc/somnus-gateway/gateway.env
# Token is written directly to private config, never printed:
../venv/bin/python - <<'PY'
from pathlib import Path
import secrets
p=Path('/etc/somnus-gateway/gateway.env')
p.write_text(p.read_text().replace('REPLACE_WITH_SERVER_GENERATED_SECRET',secrets.token_urlsafe(48)))
PY
apt-get install -y openssl tzdata
openssl req -x509 -newkey rsa:3072 -sha256 -days 365 -nodes \
  -keyout /etc/somnus-gateway/tls/server.key \
  -out /etc/somnus-gateway/tls/server.crt \
  -subj '/CN=localhost' \
  -addext 'subjectAltName=DNS:localhost,IP:203.0.113.10,IP:127.0.0.1' \
  -addext 'basicConstraints=critical,CA:TRUE' \
  -addext 'keyUsage=critical,digitalSignature,keyEncipherment,keyCertSign' \
  -addext 'extendedKeyUsage=serverAuth'
chown root:somnus-gateway /etc/somnus-gateway/tls/server.key
chmod 640 /etc/somnus-gateway/tls/server.key
chmod 644 /etc/somnus-gateway/tls/server.crt
openssl verify -CAfile /etc/somnus-gateway/tls/server.crt -verify_hostname localhost /etc/somnus-gateway/tls/server.crt
openssl verify -CAfile /etc/somnus-gateway/tls/server.crt -verify_ip 127.0.0.1 /etc/somnus-gateway/tls/server.crt
install -m 644 somnus-gateway.service /etc/systemd/system/somnus-gateway.service
systemctl daemon-reload
systemctl enable --now somnus-gateway
systemctl --no-pager status somnus-gateway
```

This self-signed certificate is a bootstrap trust anchor. Transfer ONLY server.crt
to the trusted client through your authenticated SFTP connection; never transfer
server.key. Do not disable certificate validation or use curl -k. Later a domain
certificate can replace it; backend HTTPS remains required. Do not regenerate a
certificate on an already configured production service without updating trust.

## Nginx and security group

```sh
install -m 644 nginx-bootstrap.conf /etc/nginx/sites-available/somnus-gateway
install -d -m 755 /etc/nginx/snippets
install -m 644 nginx-upstream.conf /etc/nginx/snippets/somnus-gateway-upstream.conf
ln -s /etc/nginx/sites-available/somnus-gateway /etc/nginx/sites-enabled/somnus-gateway
nginx -t
systemctl reload nginx
```

If that symlink/site already exists, review it instead of overwriting it. Open TCP
443 in ECS security group only for your current trusted client IP; retain SSH.
Keep 8443 and MySQL closed publicly. If UFW is active allow the same trusted client
to TCP443. The default HTTP nginx welcome page is separate; use HTTPS.

## Verify

```sh
curl --cacert /etc/somnus-gateway/tls/server.crt -s -o /dev/null -w '%{http_code}\n' https://127.0.0.1/api/data-gateway/health
# Expected 401, because Bearer auth is mandatory. Authenticated health:
../venv/bin/python - <<'PY'
import ssl, urllib.request
from pathlib import Path
cfg=dict(line.split('=',1) for line in Path('/etc/somnus-gateway/gateway.env').read_text().splitlines() if line and not line.startswith('#'))
ctx=ssl.create_default_context(cafile='/etc/somnus-gateway/tls/server.crt')
r=urllib.request.Request('https://127.0.0.1/api/data-gateway/health',headers={'Authorization':'Bearer '+cfg['DATA_AGENT_GATEWAY_TOKENS']})
print(urllib.request.urlopen(r,context=ctx).read().decode())
PY
curl --cacert /etc/somnus-gateway/tls/server.crt -s -o /dev/null -w '%{http_code}\n' https://127.0.0.1/api/workbench
# Expected 503. Health must show sql_enabled=false, deep_analysis_enabled=false.
ss -lntp
journalctl -u somnus-gateway -n 50 --no-pager
```

Backend must listen only on 127.0.0.1:8443. Health does not inspect/connect a DB.
Do not paste private configuration or tokens into chat/logs.

## Client and later real DB activation

Existing desktop client config keys are DATA_AGENT_REMOTE_URL=https://203.0.113.10,
DATA_AGENT_REMOTE_TOKEN=(private generated token), DATA_AGENT_REMOTE_CA=(absolute
local path to server.crt). Use the existing private profile, never source control.
HTTPS hostname verification stays enabled. Do not switch production data mode yet:
this bootstrap intentionally returns 503 for business routes.

After DB whitelist/credentials arrive: create a SELECT-only DB user, whitelist the
ECS actual outbound IP, and set actual ANALYTICS_DB_URL plus exact
ANALYTICS_SQL_TABLES in private config. URL-encode special characters in credentials.
Set DATA_AGENT_GATEWAY_SQL_TABLES to a subset of that allowlist and
DATA_AGENT_GATEWAY_SQL_ENABLED=1; leave DEEP_ENABLED=0. Review actual DB transport/TLS
support before activation; gateway HTTPS does not imply DB TLS. Restart and verify
schema/bounded SELECT locally over authenticated backend HTTPS. Only then replace
nginx's business 503 with explicit approved exact route locations, keeping HTTPS
upstream verification, Bearer forwarding and disabled/unapproved routes blocked.
Do not broad-proxy all /api. Liveness remains separate from DB readiness.

## Repair an earlier bootstrap with nginx upstream certificate mismatch / 502

Earlier nginx templates used `proxy_ssl_name 127.0.0.1`. Nginx 1.18 checks its
upstream name using DNS-name matching, so use `localhost` with a DNS SAN while
retaining both IP SANs for direct HTTPS clients. Keep `proxy_ssl_verify on`.

Upload the updated `repair-localhost-tls.sh` and run as root:

```sh
cd /opt/somnus-gateway/app
bash repair-localhost-tls.sh
```

The script first backs up the old certificate, private key and nginx site to a
new root-only `/root/somnus-gateway-tls-backup-*` directory, validates the new
certificate for `localhost` and both IPs, installs it, tests nginx, restarts the
gateway and reloads nginx. It does not change tokens or database configuration.
Expected final unauthenticated health HTTP status: 401 (not 502); business: 503.
If a client already trusts the old certificate, replace its trusted server.crt
with the new certificate through authenticated SFTP. Never copy the private key.
For rollback, restore the three files from the printed backup directory to their
original paths, run `nginx -t`, restart somnus-gateway and reload nginx.
