"""Build a closed source-only current-inventory operations runner."""
import argparse
import ast
import hashlib
import json
from pathlib import Path
import sys
import zipfile
from source_patch import fingerprint
HERE=Path(__file__).resolve().parent
COMMIT='ed9e6aa633bc93a42e3ad8b199ad8332b42bccf9'
ARCHIVE='somnus-app-feedback-chinese-backfill-20261211-v1.zip'
RELEASE='translation-backfill-current-20261211-v1'
FILES=('runner.py','batch.py','source_patch.py','deployment_support.py','unit_contract.py','test_batch.py','README.md')
RUNTIME=('data_gateway/app_feedback_pipeline/translation_store.py','data_gateway/app_feedback_pipeline/translation.py','data_gateway/app_feedback_pipeline/__main__.py','data_gateway/app_feedback_pipeline/service.py')

def main(argv=None):
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source-root',type=Path,default=HERE.parents[2]);parser.add_argument('--output',type=Path)
    args=parser.parse_args(argv);source=args.source_root.resolve();sys.path.insert(0,str(source))
    from storage_paths import artifact_path
    output=(args.output or artifact_path('gateway-linux','translation-backfill-v1',project_root=source)).resolve()
    if output.exists() or output==source or source in output.parents:raise ValueError('Use fresh output outside source')
    for item in (output,*output.parents):
        if item.is_symlink():raise ValueError('Linked output path is forbidden')
    payload={name:(HERE/name).read_bytes() for name in FILES};contracts={}
    for name in RUNTIME:
        tree=ast.parse((source/name).read_text(encoding='utf-8-sig'))
        if name.endswith('/service.py'):
            tree=next(node for node in tree.body if isinstance(node,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='CURRENT_SQL' for t in node.targets))
        contracts[name]=hashlib.sha256(fingerprint(tree).encode()).hexdigest()
    payload['contracts.json']=(json.dumps(contracts,indent=2)+'\n').encode()
    for name,data in payload.items():
        if name.endswith('.py'):ast.parse(data.decode('utf-8-sig'),feature_version=(3,10))
    manifest=dict(release=RELEASE,source_commit=COMMIT,server_code_installation=False,database_migration=False,files={name:hashlib.sha256(data).hexdigest() for name,data in payload.items()})
    payload['manifest.json']=(json.dumps(manifest,indent=2)+'\n').encode()
    output.mkdir(parents=True)
    for name,data in payload.items():(output/name).write_bytes(data)
    archive=output/ARCHIVE
    with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED) as zipped:
        for name,data in sorted(payload.items()):
            info=zipfile.ZipInfo(name,date_time=(2026,12,11,0,0,0));info.create_system=3;info.external_attr=0o100644<<16
            zipped.writestr(info,data,compress_type=zipfile.ZIP_DEFLATED)
    digest=hashlib.sha256(archive.read_bytes()).hexdigest()
    (output/'SHA256SUMS').write_text(digest+'  '+ARCHIVE+'\n',encoding='ascii')
    (output/'delivery.json').write_text(json.dumps(dict(archive=str(archive),sha256=digest,bytes=archive.stat().st_size,source_commit=COMMIT,server_executed=False,translations_completed_by_us=0),indent=2)+'\n',encoding='utf-8')
    print(json.dumps(dict(archive=str(archive),sha256=digest,bytes=archive.stat().st_size)))

if __name__=='__main__':main()
