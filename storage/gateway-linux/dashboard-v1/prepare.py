"""Source-only aggregate live dashboard enablement; older account/feedback archives stay untouched."""
import ast
import hashlib
from pathlib import Path
import zipfile

OUT = Path(__file__).resolve().parent
ROOT = OUT.parents[2]
BASE = OUT.parent / 'templates'
STAGE = OUT / 'app'
STAGE.mkdir(exist_ok=True)
sources = ['app_version.py'] + [f'data_gateway/{name}.py' for name in (
    '__init__', '__main__', 'app', 'routes', 'sql_policy', 'usage', 'accounts', 'account_routes', 'feedback', 'feedback_routes', 'feedback_images')]
sources += [f'agent_core/{name}.py' for name in ('__init__', 'sql_access', 'sql_agent', 'workbench', 'analytics', 'live_dashboard')]
sources += [f'server/{name}.py' for name in ('__init__', 'cli', 'paths')]
base_templates = ['somnus-gateway.service', 'nginx-upstream.conf', 'repair-localhost-tls.sh']
previous_templates = ['somnus-feedback-weekly.timer', 'somnus-feedback-weekly.service', 'nginx-feedback-upstream.conf']
templates = ['requirements-linux.txt', 'nginx-feedback-images.conf', 'nginx-dashboard-site.conf', 'enable-dashboard.sh', 'DASHBOARD-UPGRADE.md', 'sql-tables.txt', 'database_preflight.py', 'smoke_check.py', 'nginx-dashboard-upstream.conf']
contents = {}
for name in sources:
    src = ROOT / name
    if src.is_symlink() or not src.is_file(): raise ValueError('Expected regular source file: ' + name)
    data = src.read_bytes()
    ast.parse(data.decode('utf-8-sig'), feature_version=(3, 10))
    contents[name] = data
for folder, names in ((BASE, base_templates), (OUT.parent / 'feedback/templates', previous_templates), (OUT / 'templates', templates)):
    for name in names:
        src = folder / name
        if src.is_symlink() or not src.is_file(): raise ValueError('Expected regular deployment template: ' + name)
        contents[name] = src.read_text(encoding='utf-8').replace('\r\n', '\n').encode()
archive = OUT / 'somnus-gateway-dashboard-v1.zip'
with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED) as z:
    for name, data in sorted(contents.items()):
        target = STAGE / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        info = zipfile.ZipInfo('app/' + name)
        info.create_system = 3
        info.external_attr = (0o100755 if name.endswith('.sh') else 0o100644) << 16
        z.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED)
digest = hashlib.sha256(archive.read_bytes()).hexdigest()
(OUT / 'SHA256SUMS').write_text(digest + '  ' + archive.name + '\n', encoding='ascii')
print(archive)
print(digest)
print(len(contents), 'explicitly whitelisted source/template files; Python 3.10 grammar PASS')
