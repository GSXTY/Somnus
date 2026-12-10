"""Build a complete current Linux gateway source payload; never deploy it or read private configuration."""
import argparse
import ast
import hashlib
import json
from pathlib import Path
import re
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
from storage_paths import artifact_path

# Explicit source closure for accounts, SQL/dashboard, feedback/images and both AI flows.
# Optional DeepAnalysis/desktop services are deliberately not enabled by this package.
FILES = ('app_version.py',) + tuple('data_gateway/' + name + '.py' for name in (
    '__init__', '__main__', 'app', 'routes', 'usage', 'sql_policy', 'accounts', 'account_routes',
    'feedback', 'feedback_routes', 'feedback_images', 'feedback_ai', 'feedback_ai_routes',
    'feedback_details', 'mobile_feedback', 'app_feedback_sync', 'app_feedback_ai',
    'app_feedback_analysis', 'weekly_analysis', 'manual_feedback_workflow',
    'direct_feedback_workflow', 'feedback_lifecycle', 'manual_feedback_deletion')) + tuple(
    'data_gateway/app_feedback_pipeline/' + name + '.py' for name in (
        '__init__', '__main__', 'store', 'sync', 'classification', 'service', 'routes', 'handling',
        'presentation', 'translation', 'translation_store')) + tuple(
    'agent_core/' + name + '.py' for name in (
        '__init__', 'sql_access', 'sql_agent', 'sql_cache', 'workbench', 'analytics', 'live_dashboard',
        'dashboard_range', 'operations_overview')) + tuple(
    'server/' + name + '.py' for name in ('__init__', 'cli', 'paths')) + (
    'tools/configure_feedback_ai.py', 'tools/upgrade_feedback_ai.py', 'tools/upgrade_weekly_ai.py',
    'docs/FEEDBACK_AI.md', 'docs/FEEDBACK_AI_QUICKSTART.md',
    'docs/WEEKLY_FEEDBACK_AI.md', 'docs/WEEKLY_FEEDBACK_AI_QUICKSTART.md')
TEMPLATES = {
    'requirements-linux.txt': 'feedback-v3/templates/requirements-linux.txt',
    'gateway.env.example': 'templates/gateway.env.example',
    'somnus-gateway.service': 'templates/somnus-gateway.service',
    'nginx-bootstrap.conf': 'templates/nginx-bootstrap.conf',
    'nginx-upstream.conf': 'templates/nginx-upstream.conf',
    'somnus-feedback-weekly.service': 'feedback/templates/somnus-feedback-weekly.service',
    'somnus-feedback-weekly.timer': 'feedback/templates/somnus-feedback-weekly.timer',
    'sql-tables.txt': 'database-v1/templates/sql-tables.txt',
    'smoke_check.py': 'templates/smoke_check.py',
    'README.md': 'README.md',
}


def checked(path):
    path = Path(path)
    for item in (path, *path.parents):
        if item.is_symlink():
            raise ValueError('Linked deployment input is forbidden')
        if item == ROOT:
            break
    if not path.is_file():
        raise ValueError('Missing declared deployment source: ' + path.name)
    data = path.read_bytes()
    if path.suffix == '.py':
        ast.parse(data.decode('utf-8-sig'), feature_version=(3, 10))
    if re.search(rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\bgh[pousr]_[A-Za-z0-9]{30,}\b', data):
        raise ValueError('Private credential material in deployment source')
    return data


def build(output=None):
    output = Path(output or artifact_path('gateway-linux', 'current', project_root=ROOT)).expanduser().absolute()
    if output == ROOT or ROOT in output.parents:
        raise ValueError('Deployment artifacts must be outside the source tree')
    for parent in (output, *output.parents):
        if parent.is_symlink():
            raise ValueError('Linked output path is forbidden')
    output = output.resolve()
    if output == ROOT or ROOT in output.parents:
        raise ValueError('Deployment artifacts must be outside the source tree')
    contents = {name: checked(ROOT / name) for name in FILES}
    contents.update({name: checked(HERE / source) for name, source in TEMPLATES.items()})
    manifest = {name: hashlib.sha256(data).hexdigest() for name, data in sorted(contents.items())}
    contents['SOURCE_SHA256.json'] = json.dumps(manifest, indent=2, sort_keys=True).encode() + b'\n'
    output.mkdir(parents=True, exist_ok=False)
    archive = output / 'somnus-gateway-current.zip'
    with zipfile.ZipFile(archive, 'x', zipfile.ZIP_DEFLATED) as bundle:
        for name, data in sorted(contents.items()):
            info = zipfile.ZipInfo('app/' + name)
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            bundle.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED)
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    (output / 'SHA256SUMS').write_text(digest + '  ' + archive.name + '\n')
    return archive


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, help='Fresh directory outside the source tree')
    args = parser.parse_args()
    print(build(args.output))
