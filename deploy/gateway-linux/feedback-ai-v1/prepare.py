"""Reproducible allowlisted feedback-AI server delta, with no private runtime data."""
import ast
import hashlib
import json
from pathlib import Path
import zipfile
OUT=Path(__file__).resolve().parent
ROOT=OUT.parents[2]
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

FILES=('data_gateway/feedback_ai.py','data_gateway/feedback_ai_routes.py','data_gateway/app.py',
       'data_gateway/__main__.py','data_gateway/feedback_routes.py','tools/configure_feedback_ai.py',
       'docs/FEEDBACK_AI.md','docs/FEEDBACK_AI_QUICKSTART.md')
contents={name:(ROOT/name).read_bytes() for name in FILES}
contents['upgrade_feedback_ai.py']=(ROOT/'tools/upgrade_feedback_ai.py').read_bytes()
contents['README.md']=(ROOT/'docs/FEEDBACK_AI_QUICKSTART.md').read_bytes()
contents['SHA256SUMS.json']=json.dumps({name:hashlib.sha256(contents[name]).hexdigest() for name in FILES},indent=2).encode()
contents['nginx-feedback-ai.example.conf']=b"""# Example only: the upgrader derives the trusted TLS snippet from existing configuration.
location = /api/feedback/ai/status { include /etc/nginx/snippets/somnus-feedback-upstream.conf; }
location = /api/feedback/ai/profile { include /etc/nginx/snippets/somnus-feedback-upstream.conf; }
location = /api/feedback/ai/draft { include /etc/nginx/snippets/somnus-feedback-ai.conf; }
# Draft only: client_max_body_size 12m; client_body_buffer_size 12m;
# proxy_request_buffering off; proxy_buffering off;
# proxy_read_timeout 150s; proxy_send_timeout 150s;
# Keep proxy_pass, Authorization, trusted CA, proxy_ssl_name and proxy_ssl_verify on.
"""
for name,data in contents.items():
    if name.endswith('.py'): ast.parse(data.decode('utf-8-sig'),feature_version=(3,10))
archive=OUTPUT/'somnus-feedback-ai-upgrade.zip'
with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED) as z:
    for name,data in sorted(contents.items()):
        info=zipfile.ZipInfo(name)
        info.create_system=3
        info.external_attr=0o100644<<16
        z.writestr(info,data,compress_type=zipfile.ZIP_DEFLATED)
digest=hashlib.sha256(archive.read_bytes()).hexdigest()
(OUTPUT/'SHA256SUMS').write_text(digest+'  '+archive.name+'\n',encoding='ascii')
print(archive)
print(digest)
print(str(len(contents))+' allowlisted files; Python 3.10 grammar PASS; no runtime secrets/databases')
