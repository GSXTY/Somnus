"""Install only the verified feedback-AI code delta; preserve all private configuration."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

FILES = ('data_gateway/feedback_ai.py', 'data_gateway/feedback_ai_routes.py', 'data_gateway/app.py',
         'data_gateway/__main__.py', 'data_gateway/feedback_routes.py', 'tools/configure_feedback_ai.py',
         'docs/FEEDBACK_AI.md', 'docs/FEEDBACK_AI_QUICKSTART.md')

def nginx_plan(site_text, proxy):
    if site_text.count('    location / { return 503; }') != 1:
        raise ValueError('Unknown site')
    rows = [line.strip() for line in proxy.splitlines() if line.strip()]
    required = {'proxy_pass https://127.0.0.1:8443;', 'proxy_set_header Authorization $http_authorization;',
                'proxy_set_header Host $host;', 'proxy_set_header X-Real-IP $remote_addr;',
                'proxy_ssl_verify on;', 'proxy_ssl_trusted_certificate /etc/somnus-gateway/tls/server.crt;',
                'proxy_ssl_name localhost;'}
    allowed = {'proxy_pass', 'proxy_set_header', 'proxy_ssl_verify', 'proxy_ssl_trusted_certificate', 'proxy_ssl_name',
               'proxy_connect_timeout', 'proxy_read_timeout', 'proxy_send_timeout', 'client_body_timeout',
               'client_max_body_size', 'proxy_request_buffering', 'proxy_buffering', 'client_body_buffer_size',
               'proxy_http_version'}
    if not required.issubset(rows) or len(rows) != len(set(rows)) or any(line.split()[0] not in allowed for line in rows):
        raise ValueError('Unknown upstream')
    for name in ('proxy_pass','proxy_ssl_verify','proxy_ssl_trusted_certificate','proxy_ssl_name'):
        if sum(line.startswith(name+' ') for line in rows) != 1: raise ValueError('Ambiguous upstream')
    if any(line.startswith('proxy_set_header ') and line not in required for line in rows): raise ValueError('Unknown forwarding')
    excluded = ('client_max_body_size ', 'client_body_buffer_size ', 'proxy_read_timeout ', 'proxy_send_timeout ',
                'client_body_timeout ', 'proxy_request_buffering ', 'proxy_buffering ', 'proxy_http_version ')
    proxy = '\n'.join(line for line in rows if not line.startswith(excluded))+'\n'
    proxy += 'proxy_http_version 1.1;\nclient_max_body_size 12m;\nclient_body_buffer_size 12m;\nproxy_request_buffering off;\nproxy_buffering off;\nproxy_read_timeout 150s;\nproxy_send_timeout 150s;\nclient_body_timeout 30s;\n'
    locations = ('    location = /api/feedback/ai/status { include /etc/nginx/snippets/somnus-feedback-upstream.conf; }\n'
                 '    location = /api/feedback/ai/profile { include /etc/nginx/snippets/somnus-feedback-upstream.conf; }\n'
                 '    location = /api/feedback/ai/draft { include /etc/nginx/snippets/somnus-feedback-ai.conf; }\n')
    if '/api/feedback/ai/' not in site_text:
        site_text = site_text.replace('    location / { return 503; }',locations+'    location / { return 503; }')
    elif locations not in site_text: raise ValueError('Unknown AI locations')
    return site_text, proxy


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--app-dir', type=Path, default=Path('/opt/somnus-gateway/app'))
    parser.add_argument('--python', type=Path)
    parser.add_argument('--service', default='somnus-gateway.service')
    args = parser.parse_args()
    if os.name != 'posix' or os.geteuid() != 0: parser.error('Run with sudo on the Linux gateway.')
    if not args.service.replace('-', '').replace('.', '').replace('_', '').isalnum(): parser.error('Invalid service name.')
    app = args.app_dir.resolve(strict=True)
    python = args.python or app.parent / 'venv/bin/python'
    if not python.is_file() or not (app/'data_gateway/accounts.py').is_file(): parser.error('Existing gateway/venv not found.')
    installed = (app/'data_gateway/app.py').read_text(encoding='utf-8-sig')
    if 'account_dashboard_enabled' not in installed: parser.error('Requires the existing dashboard-enabled account gateway. No files changed.')
    source = Path(__file__).resolve().parent
    site = Path('/etc/nginx/sites-available/somnus-gateway')
    upstream = Path('/etc/nginx/snippets/somnus-feedback-upstream.conf')
    ai_snippet = Path('/etc/nginx/snippets/somnus-feedback-ai.conf')
    if not site.is_file() or site.is_symlink() or not upstream.is_file(): parser.error('Known gateway nginx configuration not found; no files changed.')
    old_nginx = {site:site.read_bytes(), ai_snippet:ai_snippet.read_bytes() if ai_snippet.exists() else None}
    try: site_text, proxy = nginx_plan(site.read_text(), upstream.read_text())
    except ValueError: parser.error('Custom nginx configuration requires manual review; no files changed.')
    expected = json.loads((source/'SHA256SUMS.json').read_text())
    if set(expected) != set(FILES): parser.error('Invalid update file manifest.')
    for name in FILES:
        if hashlib.sha256((source/name).read_bytes()).hexdigest() != expected[name]: parser.error('Update checksum mismatch; nothing changed.')
        target = app/name
        if target.resolve().is_relative_to(app) is False or target.is_symlink(): parser.error('Unsafe target path.')
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    backup = app.parent/'backups'/('feedback-ai-'+stamp)
    backup.mkdir(parents=True, mode=0o700)
    os.chmod(backup,0o700)
    previous = {}
    for name in FILES:
        target = app/name
        previous[name] = target.read_bytes() if target.exists() else None
        if previous[name] is not None:
            saved = backup/name; saved.parent.mkdir(parents=True,exist_ok=True)
            saved.write_bytes(previous[name])
    (backup/'manifest.json').write_text(json.dumps({name:value is not None for name,value in previous.items()}))
    for target, data in old_nginx.items():
        if data is not None: (backup/target.name).write_bytes(data)
    def replace(target, data):
        target.parent.mkdir(parents=True,exist_ok=True)
        fd, temp = tempfile.mkstemp(prefix='.feedback-ai-update-',dir=target.parent)
        try:
            with os.fdopen(fd,'wb') as stream: stream.write(data); stream.flush(); os.fsync(stream.fileno())
            os.chmod(temp,0o644)
            os.replace(temp,target)
        finally:
            if os.path.exists(temp): os.unlink(temp)
    def service(action):
        return subprocess.run(['systemctl',action,args.service],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        for name in FILES: replace(app/name,(source/name).read_bytes())
        replace(site,site_text.encode())
        replace(ai_snippet,proxy.encode())
        subprocess.run(['nginx','-t'],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        env = dict(os.environ,PYTHONDONTWRITEBYTECODE='1')
        check = 'import ast,pathlib; [ast.parse(pathlib.Path(p).read_text(encoding="utf-8-sig")) for p in '+repr([name for name in FILES if name.endswith('.py')])+']; import data_gateway.app,data_gateway.feedback_ai,data_gateway.feedback_ai_routes'
        subprocess.run([str(python),'-c',check],cwd=app,env=env,check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        service('restart')
        # Require sustained systemd activity rather than an immediate post-restart flag.
        import time
        active = False
        for _ in range(15):
            result = subprocess.run(['systemctl','is-active','--quiet',args.service])
            if result.returncode == 0:
                time.sleep(1)
                if subprocess.run(['systemctl','is-active','--quiet',args.service]).returncode == 0:
                    active = True; break
            time.sleep(1)
        if not active: raise RuntimeError('service failed')
        subprocess.run(['systemctl','reload','nginx'],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    except Exception:
        for name, data in previous.items():
            if data is None:
                if (app/name).exists(): (app/name).unlink()
            else: replace(app/name,data)
        for target, data in old_nginx.items():
            if data is None:
                if target.exists(): target.unlink()
            else: replace(target,data)
        try: service('restart')
        except Exception: pass
        try: subprocess.run(['systemctl','reload','nginx'],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        except Exception: pass
        print('Upgrade failed; original code restored. Private configuration and databases were not modified.',file=sys.stderr)
        print('Inspect the service state locally; no service logs were printed.',file=sys.stderr)
        return 1
    print('Feedback AI code installed; service active. AI remains disabled until private configuration is supplied.')
    print('Code backup: '+str(backup))
    print('Next: read docs/FEEDBACK_AI.md for private setup and the exact nginx draft location.')
    return 0

if __name__ == '__main__': raise SystemExit(main())
