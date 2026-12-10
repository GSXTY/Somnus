"""Build a reproducible, source-only App operation-records gateway delta."""
import argparse
import ast
import hashlib
import json
from pathlib import Path
import sys
import zipfile
from source_patch import recipe,patched,fingerprint,CONTRACT_VERSION,SERIALIZER
HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[2]
sys.path.insert(0,str(ROOT))
from storage_paths import artifact_path
from upgrade import PATCHED,ADDED,GUARDED,TARGETS,RELEASE,PURPOSE
ARCHIVE='somnus-feedback-operations-20261210-v1.zip'

def semantic(text):return hashlib.sha256(fingerprint(ast.parse(text)).encode()).hexdigest()

def main(argv=None):
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--baseline-root',type=Path,required=True)
    parser.add_argument('--source-root',type=Path,default=ROOT)
    parser.add_argument('--output',type=Path)
    args=parser.parse_args(argv);source=args.source_root.resolve();baseline=args.baseline_root.resolve()
    output=args.output or artifact_path('gateway-linux','feedback-operations-v1',project_root=source)
    for path in (output,*output.parents):
        if path.is_symlink():raise ValueError('Linked output is forbidden')
    output=output.resolve()
    if output.exists() or output==source or source in output.parents:raise ValueError('Use fresh output outside source')
    payload={name:(HERE/name).read_bytes() for name in ('upgrade.py','source_patch.py','deployment_support.py','unit_contract.py','README.md','test_package.py')}
    plans={}
    for name in PATCHED:
        before=(baseline/name).read_text(encoding='utf-8-sig');after=(source/name).read_text(encoding='utf-8-sig');plan=recipe(before,after)
        if name.endswith('/service.py'):
            # Only the read adapter and added method belong to this feature.
            # Do not require or overwrite unrelated Chinese display/classification changes.
            for operation in plan['operations']:
                if operation['key']!='FunctionDef:operation_records' or operation['before'] is not None:
                    raise ValueError('Unexpected service implementation delta')
            plan['guards']=[guard for guard in plan['guards'] if guard.get('header') is not None or guard['key'] in ('FunctionDef:read_db','FunctionDef:handling_available')]
        if semantic(patched(before,plan))!=semantic(after):raise ValueError('Semantic patch self-check failed')
        plans[name]=plan
    payload['patches.json']=(json.dumps(plans,indent=2)+'\n').encode()
    contracts={name:semantic((baseline/name).read_text(encoding='utf-8-sig')) for name in GUARDED}
    payload['baseline-contracts.json']=(json.dumps(dict(version=CONTRACT_VERSION,serializer=SERIALIZER,files=contracts),indent=2)+'\n').encode()
    for name in ADDED:payload[name]=(source/name).read_bytes()
    for name,data in payload.items():
        if name.endswith('.py'):ast.parse(data.decode('utf-8-sig'),feature_version=(3,10))
    manifest=dict(release=RELEASE,purpose=PURPOSE,targets=list(TARGETS),files={name:hashlib.sha256(data).hexdigest() for name,data in payload.items()},database_migrations=False)
    payload['manifest.json']=(json.dumps(manifest,indent=2)+'\n').encode()
    output.mkdir(parents=True)
    for name,data in payload.items():
        target=output/name;target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(data)
    archive=output/ARCHIVE
    with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED) as zipped:
        for name,data in sorted(payload.items()):
            info=zipfile.ZipInfo(name,date_time=(2026,12,10,0,0,0));info.create_system=3;info.external_attr=0o100644<<16
            zipped.writestr(info,data,compress_type=zipfile.ZIP_DEFLATED)
    digest=hashlib.sha256(archive.read_bytes()).hexdigest()
    (output/'SHA256SUMS').write_text(digest+'  '+ARCHIVE+'\n',encoding='ascii')
    (output/'delivery.json').write_text(json.dumps(dict(archive=str(archive),sha256=digest,bytes=archive.stat().st_size,deployed=False,live_server_verified=False,extract_directory='feedback-operations-20261210-v1'),indent=2)+'\n',encoding='utf-8')
    print(json.dumps(dict(archive=str(archive),sha256=digest,bytes=archive.stat().st_size,deployed=False)))

if __name__=='__main__':main()
