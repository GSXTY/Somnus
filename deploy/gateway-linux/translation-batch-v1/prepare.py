"""Reproducible one-module translation pacing server delta."""
import argparse
import ast
import hashlib
import json
from pathlib import Path
import sys
import zipfile
from source_patch import fingerprint
from upgrade import RELEASE,TARGET,DEPS
HERE=Path(__file__).resolve().parent
ARCHIVE='somnus-translation-batch-20261211-v1.zip'

def semantic(path):return hashlib.sha256(fingerprint(ast.parse(path.read_text(encoding='utf-8-sig'))).encode()).hexdigest()
def main(argv=None):
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--baseline-root',type=Path,required=True)
    parser.add_argument('--source-root',type=Path,default=HERE.parents[2]);parser.add_argument('--output',type=Path)
    args=parser.parse_args(argv);baseline=args.baseline_root.resolve();source=args.source_root.resolve();sys.path.insert(0,str(baseline))
    from storage_paths import artifact_path
    output=(args.output or artifact_path('gateway-linux','translation-batch-v1',project_root=source)).resolve()
    if output.exists() or output==source or source in output.parents:raise ValueError('Use a fresh external output directory')
    payload={name:(HERE/name).read_bytes() for name in ('upgrade.py','deployment_support.py','unit_contract.py','source_patch.py','test_upgrade.py','README.md')}
    payload[TARGET]=(source/TARGET).read_bytes()
    contracts=dict(before=semantic(baseline/TARGET),after=semantic(source/TARGET),dependencies={name:semantic(baseline/name) for name in DEPS})
    payload['contracts.json']=(json.dumps(contracts,indent=2)+'\n').encode()
    for name,data in payload.items():
        if name.endswith('.py'):ast.parse(data.decode('utf-8-sig'),feature_version=(3,10))
    manifest=dict(release=RELEASE,base_commit='ed9e6aa633bc93a42e3ad8b199ad8332b42bccf9',targets=[TARGET],database_migration=False,configuration_changes=False,files={name:hashlib.sha256(data).hexdigest() for name,data in payload.items()})
    payload['manifest.json']=(json.dumps(manifest,indent=2)+'\n').encode();output.mkdir(parents=True)
    for name,data in payload.items():target=output/name;target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(data)
    archive=output/ARCHIVE
    with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED) as zipped:
        for name,data in sorted(payload.items()):
            info=zipfile.ZipInfo(name,date_time=(2026,12,11,0,0,0));info.create_system=3;info.external_attr=0o100644<<16;zipped.writestr(info,data,compress_type=zipfile.ZIP_DEFLATED)
    digest=hashlib.sha256(archive.read_bytes()).hexdigest()
    (output/'SHA256SUMS').write_text(digest+'  '+ARCHIVE+'\n',encoding='ascii')
    (output/'delivery.json').write_text(json.dumps(dict(archive=str(archive),sha256=digest,bytes=archive.stat().st_size,server_deployed=False,queue_reenqueued=False,gateway_restart_required=False),indent=2)+'\n',encoding='utf-8')
    print(json.dumps(dict(archive=str(archive),sha256=digest,bytes=archive.stat().st_size)))
if __name__=='__main__':main()
