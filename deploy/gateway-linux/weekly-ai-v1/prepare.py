"""Build an allowlisted weekly-AI code delta without runtime secrets or data."""
import ast
import hashlib
import json
from pathlib import Path
import runpy
import zipfile

OUT = Path(__file__).resolve().parent
ROOT = OUT.parents[2]
import argparse
import sys
sys.path.insert(0, str(ROOT))
from storage_paths import artifact_path
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--output', type=Path, help='Fresh output directory outside the source tree')
args = parser.parse_args()
OUTPUT = (args.output or artifact_path('gateway-linux', OUT.name, project_root=ROOT)).expanduser().absolute()
if OUTPUT == ROOT or ROOT in OUTPUT.parents:
    parser.error('Deployment artifacts must be outside the source tree')
for parent in (OUTPUT, *OUTPUT.parents):
    if parent.is_symlink():
        parser.error('Linked output path is forbidden')
OUTPUT = OUTPUT.resolve()
if OUTPUT == ROOT or ROOT in OUTPUT.parents:
    parser.error('Deployment artifacts must be outside the source tree')
OUTPUT.mkdir(parents=True, exist_ok=False)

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
archive = OUTPUT / 'somnus-weekly-ai-upgrade.zip'
with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED) as bundle:
    for name, data in sorted(contents.items()):
        info = zipfile.ZipInfo(name)
        info.create_system = 3
        info.external_attr = 0o100644 << 16
        bundle.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED)
digest = hashlib.sha256(archive.read_bytes()).hexdigest()
(OUTPUT / 'SHA256SUMS').write_text(digest + '  ' + archive.name + '\n', encoding='ascii')
print(archive)
print(digest)
print(str(len(contents)) + ' allowlisted entries; full payload hashes; Python 3.10 grammar PASS')
