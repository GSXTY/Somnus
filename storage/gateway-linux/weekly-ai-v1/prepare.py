"""Build an allowlisted weekly-AI code delta without runtime secrets or data."""
import ast
import hashlib
import json
from pathlib import Path
import runpy
import zipfile

OUT = Path(__file__).resolve().parent
ROOT = OUT.parents[2]
definition = runpy.run_path(str(ROOT / 'tools/upgrade_weekly_ai.py'))
FILES = definition['FILES']
contents = {name: (ROOT / name).read_bytes() for name in FILES}
contents['upgrade_weekly_ai.py'] = (ROOT / 'tools/upgrade_weekly_ai.py').read_bytes()
contents['README.md'] = (ROOT / 'docs/WEEKLY_FEEDBACK_AI_QUICKSTART.md').read_bytes()
if set(contents) != set(definition['PAYLOAD']): raise ValueError('Manifest mismatch')
contents['SHA256SUMS.json'] = json.dumps(
    {name: hashlib.sha256(data).hexdigest() for name, data in sorted(contents.items())},
    indent=2, sort_keys=True).encode('ascii')
for name, data in contents.items():
    if name.endswith('.py'): ast.parse(data.decode('utf-8-sig'), feature_version=(3, 10))
archive = OUT / 'somnus-weekly-ai-upgrade.zip'
with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED) as bundle:
    for name, data in sorted(contents.items()):
        info = zipfile.ZipInfo(name)
        info.create_system = 3
        info.external_attr = 0o100644 << 16
        bundle.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED)
digest = hashlib.sha256(archive.read_bytes()).hexdigest()
(OUT / 'SHA256SUMS').write_text(digest + '  ' + archive.name + '\n', encoding='ascii')
print(archive)
print(digest)
print(str(len(contents)) + ' allowlisted entries; full payload hashes; Python 3.10 grammar PASS')
