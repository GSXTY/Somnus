"""Fresh backend-only build plus frozen-code and full file verification."""
import argparse
import datetime
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import types

ROOT = Path(__file__).resolve().parents[1]
APPROVED_WORKSPACE_STAGES = ('fai1', 'wai1', 'beta-login1', 'windows-notify1')

def approved_workspace_stage(value):
    value = Path(value).resolve()
    if value not in {(ROOT / 'storage/runtime-stage' / name).resolve() for name in APPROVED_WORKSPACE_STAGES}:
        raise ValueError('Only explicitly approved workspace stages are permitted')
    return value

def sha(path):
    with Path(path).open('rb') as stream:return hashlib.file_digest(stream,'sha256').hexdigest()

def normal(value):
    if isinstance(value,types.CodeType):
        fields=('co_argcount','co_posonlyargcount','co_kwonlyargcount','co_nlocals','co_stacksize','co_flags','co_code','co_names','co_varnames','co_freevars','co_cellvars','co_name','co_qualname','co_firstlineno','co_linetable','co_exceptiontable')
        return {**{key:normal(getattr(value,key)) for key in fields},'co_consts':normal(value.co_consts)}
    if isinstance(value,bytes):return {'bytes':value.hex()}
    if isinstance(value,tuple):return {'tuple':[normal(item) for item in value]}
    if isinstance(value,frozenset):return {'frozenset':sorted((normal(item) for item in value),key=repr)}
    if value is Ellipsis:return {'ellipsis':True}
    if isinstance(value,complex):return {'complex':repr(value)}
    return value

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--storage',required=True,type=Path)
    parser.add_argument('--module',action='append',required=True)
    parser.add_argument('--workspace-stage',type=Path,help='Explicit bounded fallback approved for this update only')
    args=parser.parse_args()
    storage=args.storage.resolve()
    if storage==ROOT or storage.is_relative_to(ROOT):parser.error('Use external TEMP SOMNUS_DEV_STORAGE')
    external_storage=storage
    if args.workspace_stage:
        try: storage=approved_workspace_stage(args.workspace_stage)
        except ValueError as error: parser.error(str(error))
        build=storage/'b'
    else:
        build=storage/'artifacts/build/electron'
    if build.exists():parser.error('Fresh storage required: never reuse PyInstaller work/PYZ caches')
    required={'server.desktop_login','server.business_connection','server.app','server.team_feedback','server.remote_data','ai_assistant.asgi'}
    modules=sorted(required | set(args.module))
    sources={name:ROOT/(name.replace('.','/')+'.py') for name in modules}
    for name,path in sources.items():
        if not path.resolve().is_relative_to(ROOT) or not path.is_file():parser.error('Unknown source module: '+name)
    watched=[*sources.values(),ROOT/'desktop/electron_backend.spec',ROOT/'page_design/web/build-manifest.json']
    hashes={str(path.relative_to(ROOT)).replace('\\','/'):sha(path) for path in watched}
    frontend=json.loads((ROOT/'page_design/web/build-manifest.json').read_text(encoding='utf-8'))
    for source in frontend.get('source_files', []):
        path=ROOT/'page_design/frontend'/source['path']
        if not path.resolve().is_relative_to(ROOT/'page_design/frontend') or sha(path)!=source['sha256']:
            raise RuntimeError('Frontend source manifest is stale')
        hashes[path.relative_to(ROOT).as_posix()]=source['sha256']
    storage.mkdir(parents=True,exist_ok=True)
    env={**os.environ,'SOMNUS_DEV_STORAGE':str(external_storage),'PYTHONDONTWRITEBYTECODE':'1'}
    with (storage/'backend-build.log').open('w',encoding='utf-8') as log:
        command='import build_electron; build_electron.build_backend()'
        if args.workspace_stage:
            command='import build_electron; from pathlib import Path; build_electron.BUILD=Path('+repr(str(build))+'); build_electron.build_backend()'
        subprocess.run([sys.executable,'-c',command],cwd=ROOT,env=env,stdout=log,stderr=subprocess.STDOUT,check=True)
    for name,digest in hashes.items():
        if sha(ROOT/name)!=digest:raise RuntimeError('Source changed during freeze: '+name)
    from PyInstaller.archive.readers import CArchiveReader
    backend=build/'backend/SomnusBackend'
    pyz=CArchiveReader(str(backend/'SomnusBackend.exe')).open_embedded_archive('PYZ.pyz')
    for name,path in sources.items():
        frozen=pyz.extract(name)
        if normal(frozen)!=normal(compile(path.read_bytes(),str(path),'exec',optimize=0)):
            raise RuntimeError('Frozen module differs from source: '+name)
    manifest={file.relative_to(backend).as_posix():sha(file) for file in backend.rglob('*') if file.is_file()}
    if any(any(part.startswith('.env') for part in Path(name).parts) for name in manifest):raise RuntimeError('Private env file in frozen payload')
    for asset in frontend['assets']:
        if sha(ROOT/'page_design/web'/asset['path'])!=asset['sha256'] or sha(backend/'_internal/page_design/web'/asset['path'])!=asset['sha256']:
            raise RuntimeError('Frontend manifest mismatch')
    for name in ('index.html','embed.html','login.html','build-manifest.json'):
        if sha(ROOT/'page_design/web'/name)!=sha(backend/'_internal/page_design/web'/name):raise RuntimeError('Frontend entry mismatch: '+name)
    (storage/'backend-build-manifest.json').write_text(json.dumps(manifest,indent=2),encoding='utf-8')
    receipt=dict(built_at=datetime.datetime.now(datetime.timezone.utc).isoformat(),backend=str(backend),fresh_build=True,source_hashes=hashes,
                 verified_modules=modules,frozen_code_matches_current_source=True,verified_backend_files=len(manifest),frontend_manifest=frontend,
                 exe_sha256=manifest['SomnusBackend.exe'],installer_created=False,
                 storage_exception='Explicitly approved bounded '+storage.relative_to(ROOT).as_posix()+'; TEMP exec-session paths are cleared and cannot retain cross-step candidates; previous standard resource-step/external workspace access denials remain documented; no privilege/storage_paths changes' if args.workspace_stage else None)
    (storage/'freeze-verification.json').write_text(json.dumps(receipt,indent=2),encoding='utf-8')
    print(json.dumps(dict(storage=str(storage),backend=str(backend),verified_modules=modules,files=len(manifest))))

if __name__=='__main__':main()
