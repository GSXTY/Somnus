import ast
import hashlib
from pathlib import Path
import shutil
import zipfile

ROOT = Path(__file__).resolve().parents[2]
OUT = Path(__file__).resolve().parent
STAGE = OUT / 'app'
STAGE.mkdir(exist_ok=True)
files = ['app_version.py'] + [f'data_gateway/{n}.py' for n in ('__init__', '__main__', 'app', 'routes', 'sql_policy', 'usage', 'accounts', 'account_routes')] + [f'agent_core/{n}.py' for n in ('__init__', 'sql_access', 'sql_agent', 'workbench', 'analytics', 'live_dashboard')] + [f'server/{n}.py' for n in ('__init__', 'cli', 'paths')]
for name in files:
    src = ROOT / name
    ast.parse(src.read_text(encoding='utf-8-sig'), feature_version=(3, 10))
    dst = STAGE / name
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, dst)
templates = ['requirements-linux.txt', 'gateway.env.example', 'somnus-gateway.service',
             'nginx-bootstrap.conf', 'nginx-upstream.conf', 'README.md', 'smoke_check.py',
             'repair-localhost-tls.sh', 'upgrade-accounts.sh', 'ACCOUNTS-UPGRADE.md']
for name in templates:
    src = OUT / 'templates' / name
    if src.is_symlink() or not src.is_file():
        raise ValueError('Expected regular deployment template: ' + name)
    (STAGE / name).write_text(src.read_text(encoding='utf-8'), encoding='utf-8', newline='\n')
archive = OUT / 'somnus-gateway-accounts.zip'
with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED) as z:
    for name in sorted(files + templates):
        # Explicit whitelist also excludes residual files in an older staging directory.
        info = zipfile.ZipInfo('app/' + name)
        info.create_system = 3
        info.external_attr = (0o100755 if name.endswith('.sh') else 0o100644) << 16
        z.writestr(info, (STAGE / name).read_bytes(), compress_type=zipfile.ZIP_DEFLATED)
digest = hashlib.sha256(archive.read_bytes()).hexdigest()
(OUT / 'SHA256SUMS').write_text(f'{digest}  {archive.name}\n', encoding='ascii')
print(archive)
print(digest)
print('Python 3.10 grammar PASS:', len(files), 'source files')
