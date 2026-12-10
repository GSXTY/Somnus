"""Create a fresh source-only server delta with reviewed R12 semantic anchors."""
import argparse
import ast
import hashlib
import json
from pathlib import Path
import zipfile

from source_patch import recipe, patched, fingerprint, CONTRACT_VERSION, SERIALIZER

HERE=Path(__file__).resolve().parent
SOURCE=HERE.parents[2]
ARCHIVE='somnus-app-feedback-display-zh-20261210-zh3.zip'
PATCHED=('data_gateway/app_feedback_pipeline/service.py','data_gateway/app_feedback_pipeline/classification.py','data_gateway/app_feedback_pipeline/__main__.py')
ADDED=('data_gateway/app_feedback_pipeline/presentation.py','data_gateway/app_feedback_pipeline/translation.py','data_gateway/app_feedback_pipeline/translation_store.py')
GUARDED=('data_gateway/app_feedback_pipeline/__init__.py','data_gateway/app_feedback_pipeline/handling.py',
         'data_gateway/app_feedback_pipeline/routes.py','data_gateway/app_feedback_pipeline/store.py','data_gateway/app_feedback_pipeline/sync.py',
         'data_gateway/direct_feedback_workflow.py','data_gateway/manual_feedback_workflow.py',
         'data_gateway/feedback_lifecycle.py','data_gateway/manual_feedback_deletion.py')


def sha(data):return hashlib.sha256(data).hexdigest()


def ast_hash(text):return sha(fingerprint(ast.parse(text)).encode())


def main(argv=None):
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--baseline-root',required=True,type=Path)
    parser.add_argument('--source-root',type=Path,default=SOURCE)
    parser.add_argument('--output',required=True,type=Path)
    args=parser.parse_args(argv)
    source=args.source_root.resolve();baseline=args.baseline_root.resolve();output=args.output.resolve()
    if output.exists() or output==source or source in output.parents:
        raise ValueError('Use a fresh output directory outside source; preserve existing artifacts')
    payload={}
    for name in ('upgrade.py','deployment_support.py','source_patch.py','unit_contract.py','README.md','test_package.py'):
        payload[name]=(HERE/name).read_bytes()
    plans={}
    for name in PATCHED:
        before=(baseline/name).read_text(encoding='utf-8-sig');after=(source/name).read_text(encoding='utf-8-sig')
        plan=recipe(before,after)
        if ast_hash(patched(before,plan))!=ast_hash(after):raise ValueError('Patch self-check failed')
        plans[name]=plan
    contracts={name:ast_hash((baseline/name).read_text(encoding='utf-8-sig')) for name in GUARDED}
    payload['patches.json']=(json.dumps(plans,indent=2)+'\n').encode()
    payload['baseline-contracts.json']=(json.dumps(dict(version=CONTRACT_VERSION,serializer=SERIALIZER,files=contracts),indent=2)+'\n').encode()
    for name in ADDED:
        path=source/name
        if not path.is_file() or path.is_symlink():raise ValueError('Missing or linked runtime input')
        payload[name]=path.read_bytes()
    for name,data in payload.items():
        if name.endswith('.py'):ast.parse(data.decode('utf-8-sig'),feature_version=(3,10))
    manifest=dict(release='20261210-display-zh3',purpose='server-app-feedback-display-zh-source-delta',ast_contract_version=CONTRACT_VERSION,ast_serializer=SERIALIZER,
                  targets=[*PATCHED,*ADDED],source_schema=1,handling_schema=1,translation_schema=1,
                  files={name:sha(data) for name,data in payload.items()},
                  excluded=['configuration','credentials','certificates','user data','desktop profiles','executables'])
    payload['manifest.json']=(json.dumps(manifest,indent=2)+'\n').encode()
    output.mkdir(parents=True)
    for name,data in payload.items():
        target=output/name;target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(data)
    archive=output/ARCHIVE
    with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED) as zipped:
        for name,data in sorted(payload.items()):
            info=zipfile.ZipInfo(name,date_time=(2026,12,10,0,0,0));info.create_system=3;info.external_attr=0o100644<<16
            zipped.writestr(info,data,compress_type=zipfile.ZIP_DEFLATED)
    digest=sha(archive.read_bytes())
    (output/'SHA256SUMS').write_text(digest+'  '+ARCHIVE+'\n',encoding='ascii')
    folder='app-feedback-display-zh-20261210-zh3'
    delivery=dict(archive=str(archive),filename=ARCHIVE,sha256=digest,bytes=archive.stat().st_size,
                  deployed=False,live_server_verified=False,upload_directory='/opt/somnus-gateway',extract_directory=folder,
                  commands=dict(extract=['cd /opt/somnus-gateway','unzip '+ARCHIVE+' -d '+folder],
                                check='sudo python3 -B '+folder+'/upgrade.py',
                                apply='sudo python3 -B '+folder+'/upgrade.py --apply',
                                status='sudo python3 -B '+folder+'/upgrade.py --status',
                                pilot='sudo python3 -B '+folder+'/upgrade.py --pilot'))
    (output/'delivery.json').write_text(json.dumps(delivery,indent=2)+'\n',encoding='utf-8')
    print(json.dumps(dict(archive=str(archive),sha256=digest,bytes=archive.stat().st_size,source_only=True,deployed=False)))


if __name__=='__main__':main()
