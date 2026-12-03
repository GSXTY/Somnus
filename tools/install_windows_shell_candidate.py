"""One reversible verified-backend + exact ASAR/tray/native-chrome update; no config, profile or plugin writes."""
import argparse
import datetime
import hashlib
import json
import os
from pathlib import Path
import shutil
import uuid

ROOT = Path(__file__).resolve().parents[1]
ALLOWED = frozenset({'resources/app.asar', 'resources/somnus/desktop-tray.cjs','resources/somnus/somnus-native-chrome.cjs'})
REQUIRED_BACKEND = {'app_version','server.business_connection','server.desktop_login','server.app','server.team_feedback','server.remote_data','ai_assistant.asgi'}


def sha(path):
    with Path(path).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def save(path, value):
    Path(path).write_text(json.dumps(value, indent=2) + '\n', encoding='utf-8')


def physical(path):
    path = Path(path).absolute()
    for part in (path, *path.parents):
        if part.is_symlink() or part.exists() and getattr(part.lstat(), 'st_file_attributes', 0) & 0x400:
            raise ValueError('Linked update path is forbidden')
    return path


def target(app, relative):
    relative = Path(relative)
    if relative.is_absolute() or '..' in relative.parts or any(part.startswith('.env') for part in relative.parts):
        raise ValueError('Unsafe update target')
    if relative.as_posix() not in ALLOWED and not relative.as_posix().startswith('resources/backend/'):
        raise ValueError('Update target is outside the exact ASAR and desktop-tray allowlist')
    result = physical(Path(app) / relative)
    if not result.resolve().is_relative_to(Path(app).resolve()):
        raise ValueError('Update target escaped application')
    return result


PROTECTION_POLICY = {'version':3, 'roots':['resources/bundles/**',
    'resources/somnus/** (code/config, excluding node_modules)',
    'resources/backend/_internal/page_design/web/**', 'resources/backend/.env*',
    'Somnus.exe', 'package.json', 'resources/*.json', 'backend manifest files'],
    'runtime_dependencies':'Not enumerated or replaced; protected by target allowlist'}


def snapshot(app, excluded, backend_paths=()):
    """Bounded product/config protection; never enumerate primary-runtime dependencies."""
    app=Path(app); values={}
    def capture(path):
        if not path.is_file() or path.is_symlink() or getattr(path.lstat(),'st_file_attributes',0)&0x400:
            return
        relative=path.relative_to(app).as_posix()
        if relative not in excluded:
            values[relative]=sha(path)
    for name in ('Somnus.exe','package.json'):
        capture(app/name)
    for directory,pattern in ((app/'resources','*.json'),(app/'resources/backend','.env*')):
        if directory.is_dir():
            for path in directory.glob(pattern):
                capture(path)
    for relative in backend_paths:
        if not relative.startswith('resources/backend/') or '..' in Path(relative).parts or any(part.startswith('.env') for part in Path(relative).parts): raise ValueError('Unknown protected backend path')
        capture(physical(app/relative))
    for relative in ('resources/bundles','resources/somnus','resources/backend/_internal/page_design/web'):
        folder=app/relative
        if not folder.exists():
            continue
        physical(folder)
        for directory,directories,files in os.walk(folder,followlinks=False):
            directories[:]=[name for name in directories if (relative!='resources/somnus' or name!='node_modules')
                and not (Path(directory)/name).is_symlink()
                and not getattr((Path(directory)/name).lstat(),'st_file_attributes',0)&0x400]
            for name in files:
                path=Path(directory)/name
                if relative!='resources/somnus' or path.suffix.lower() in ('.cjs','.mjs','.js','.json'):
                    capture(path)
    return values


def plan(app, stage, asar, asar_receipt, tray, tray_source, backend_receipt=None, backend_manifest=None, native_chrome=None, native_chrome_source=None):
    app, stage = physical(app), physical(stage)
    if stage.exists(): raise ValueError('Use a fresh transaction directory')
    info=json.loads(Path(asar_receipt).read_text(encoding='utf-8'))
    manager='dsh/node_modules/@deepseek-ai/dsh-client-ui-plugin-manager/lib/client.js'
    allowed_entries={manager,'package.json','dsh/node_modules/@deepseek-ai/dsh-client-ui-settings-general/lib/client.js','lib/task-notifications.mjs','lib/standalone-main.mjs','lib/somnus-desktop.mjs','lib/internal-beta-updater.mjs','lib/beta-update-controller.mjs'}
    if not info.get('preserved_entries_verified') or manager not in info.get('modules',{}) or not set(info['modules']).issubset(allowed_entries):
        raise ValueError('Unexpected ASAR changed-entry receipt')
    asar,tray,tray_source=map(physical,(asar,tray,tray_source))
    if sha(asar)!=info['staged_sha256'] or sha(app/'resources/app.asar')!=info['before_sha256']:
        raise ValueError('ASAR candidate or baseline changed')
    if sha(tray)!=sha(tray_source): raise ValueError('Tray source/candidate differ')
    if bool(native_chrome)!=bool(native_chrome_source):raise ValueError('Both native chrome inputs are required')
    if native_chrome:
        native_chrome,native_chrome_source=map(physical,(native_chrome,native_chrome_source))
        if sha(native_chrome)!=sha(native_chrome_source):raise ValueError('Native chrome source/candidate differ')
    sources={}
    for name,digest in info['source_hashes'].items():
        path=Path(name) if Path(name).is_absolute() else ROOT/name
        sources[str(physical(path).resolve())]=digest
    sources[str(tray_source.resolve())]=sha(tray_source)
    if native_chrome:sources[str(native_chrome_source.resolve())]=sha(native_chrome_source)
    backend_info=None; manifest={}; backend=None
    if bool(backend_receipt)!=bool(backend_manifest):raise ValueError('Both verified backend inputs are required')
    if backend_receipt:
        backend_info=json.loads(Path(backend_receipt).read_text(encoding='utf-8'))
        manifest=json.loads(Path(backend_manifest).read_text(encoding='utf-8'))
        if not backend_info.get('fresh_build') or not backend_info.get('frozen_code_matches_current_source') or not REQUIRED_BACKEND<=set(backend_info.get('verified_modules',[])):raise ValueError('Backend verification incomplete')
        backend=physical(backend_info['backend'])
        if len(manifest)!=backend_info['verified_backend_files'] or manifest.get('SomnusBackend.exe')!=backend_info['exe_sha256']:raise ValueError('Backend manifest identity mismatch')
        for name,digest in backend_info['source_hashes'].items():
            source=Path(name) if Path(name).is_absolute() else ROOT/name
            key=str(physical(source).resolve())
            if key in sources and sources[key]!=digest:raise ValueError('Candidate source receipts disagree')
            sources[key]=digest
    for source,digest in sources.items():
        if sha(source)!=digest:raise ValueError('Candidate source changed')
    entries=[]
    candidates=[]
    for name,digest in manifest.items():
        source=physical(backend/name)
        if not source.resolve().is_relative_to(backend.resolve()) or sha(source)!=digest:raise ValueError('Backend candidate escaped manifest or changed')
        candidates.append((source,'resources/backend/'+name))
    candidates.extend(((asar,'resources/app.asar'),(tray,'resources/somnus/desktop-tray.cjs')))
    if native_chrome:candidates.append((native_chrome,'resources/somnus/somnus-native-chrome.cjs'))
    for source,relative in candidates:
        destination=target(app,relative);digest=sha(source)
        before=sha(destination) if destination.exists() else None
        if before!=digest:entries.append(dict(relative=relative,source=str(source),sha256=digest,before_sha256=before))
    if not entries:raise ValueError('No changed candidate files')
    backend_paths=['resources/backend/'+name for name in manifest] if manifest else ['resources/backend/SomnusBackend.exe']
    result=dict(schema=1,state='planned',app=str(app),stage=str(stage),files=entries,source_hashes=sources,
        protected_files=snapshot(app,{item['relative'] for item in entries},backend_paths),protection_policy=PROTECTION_POLICY,
        protected_backend_paths=backend_paths,declared_backend_paths=['resources/backend/'+name for name in manifest],backend_receipt=str(backend_receipt) if backend_receipt else None,asar_receipt=str(Path(asar_receipt).absolute()),created_at=datetime.datetime.now(datetime.timezone.utc).isoformat())
    stage.mkdir(parents=True);save(stage/'plan.json',result);return result


def validate_targets(plan):
    declared=set(plan.get('declared_backend_paths',[]))
    if any(item['relative'] not in ALLOWED and item['relative'] not in declared for item in plan['files']):raise ValueError('Target is outside declared verified manifest')
    for relative in declared:
        if not relative.startswith('resources/backend/'):raise ValueError('Invalid declared backend target')
        target(plan['app'],relative)


def verify(plan):
    validate_targets(plan)
    for source, digest in plan['source_hashes'].items():
        path = Path(source) if Path(source).is_absolute() else ROOT/source
        if sha(physical(path)) != digest:
            raise ValueError('Candidate source changed')
    for item in plan['files']:
        if sha(physical(item['source'])) != item['sha256']:
            raise ValueError('Candidate payload changed')
    app = Path(plan['app'])
    if plan.get('protection_policy') != PROTECTION_POLICY:
        raise ValueError('Unknown resource protection policy')
    if snapshot(app, {item['relative'] for item in plan['files']}, plan['protected_backend_paths']) != plan['protected_files']:
        raise ValueError('Protected installed resources changed')


def lock_probe(plan):
    validate_targets(plan)
    app = Path(plan['app'])
    for path in [app/'Somnus.exe', *(target(app,item['relative']) for item in plan['files'])]:
        if path.exists():
            with path.open('r+b'):
                pass


def rollback(plan):
    validate_targets(plan)
    app, stage = Path(plan['app']), Path(plan['stage'])
    for item in reversed(plan['files']):
        destination = target(app,item['relative'])
        current = sha(destination) if destination.exists() else None
        if current == item['before_sha256']:
            continue
        if current != item['sha256']:
            raise ValueError('Rollback refuses to overwrite a later installed change')
        if item['before_sha256'] is None:
            destination.unlink()
        else:
            backup = physical(stage/'backup'/item['relative'])
            if sha(backup) != item['before_sha256']:
                raise ValueError('Backup checksum mismatch')
            pending = destination.with_name(destination.name+'.rollback-'+uuid.uuid4().hex)
            shutil.copy2(backup,pending)
            os.replace(pending,destination)
            if sha(destination) != item['before_sha256']:
                raise ValueError('Rollback verification failed')
    save(stage/'rollback.json',{'complete':True,'restored_files':len(plan['files'])})


def apply(plan):
    if plan['state'] != 'planned':
        raise ValueError('Transaction has already been applied')
    app, stage = Path(plan['app']), Path(plan['stage'])
    verify(plan)
    for item in plan['files']:
        destination = target(app,item['relative'])
        if (sha(destination) if destination.exists() else None) != item['before_sha256']:
            raise ValueError('Installed candidate target changed after planning')
    lock_probe(plan)
    for item in plan['files']:
        if item['before_sha256'] is not None:
            backup=stage/'backup'/item['relative'];backup.parent.mkdir(parents=True,exist_ok=True)
            shutil.copy2(target(app,item['relative']),backup)
            if sha(backup) != item['before_sha256']:
                raise ValueError('Backup verification failed')
    save(stage/'backup-manifest.json',{item['relative']:item['before_sha256'] for item in plan['files']})
    lock_probe(plan)
    try:
        for item in plan['files']:
            destination=target(app,item['relative']);destination.parent.mkdir(parents=True,exist_ok=True)
            pending=destination.with_name(destination.name+'.candidate-'+uuid.uuid4().hex)
            try:
                shutil.copy2(item['source'],pending)
                if sha(pending) != item['sha256']:
                    raise ValueError('Replacement checksum mismatch')
                os.replace(pending,destination)
            finally:
                if pending.exists():
                    pending.unlink()
        for item in plan['files']:
            if sha(target(app,item['relative'])) != item['sha256']:
                raise ValueError('Installed checksum mismatch')
        verify(plan)
    except BaseException:
        rollback(plan)
        raise
    plan['state']='applied'
    plan['installed_at']=datetime.datetime.now(datetime.timezone.utc).isoformat()
    plan['protected_files_verified']=True
    save(stage/'receipt.json',plan)
    return plan


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action',choices=('plan','apply','rollback'))
    parser.add_argument('--stage',type=Path,required=True)
    parser.add_argument('--asar',type=Path);parser.add_argument('--asar-receipt',type=Path)
    parser.add_argument('--tray',type=Path);parser.add_argument('--tray-source',type=Path)
    parser.add_argument('--backend-receipt',type=Path);parser.add_argument('--backend-manifest',type=Path)
    parser.add_argument('--native-chrome',type=Path);parser.add_argument('--native-chrome-source',type=Path)
    args=parser.parse_args();stage=physical(args.stage)
    if stage.resolve().is_relative_to(ROOT) and stage.resolve()!=(ROOT/'storage/runtime-stage/windows-notify1/deploy').resolve():
        parser.error('Only external storage or the approved windows-notify1/deploy stage is permitted')
    if args.action=='plan':
        if not all((args.asar,args.asar_receipt,args.tray,args.tray_source,args.backend_receipt,args.backend_manifest,args.native_chrome,args.native_chrome_source)):parser.error('Verified ASAR and tray candidates are required')
        result=plan(ROOT/'app',stage,args.asar,args.asar_receipt,args.tray,args.tray_source,args.backend_receipt,args.backend_manifest,args.native_chrome,args.native_chrome_source)
    else:
        result=json.loads((stage/'plan.json').read_text(encoding='utf-8'))
        if Path(result['stage']).resolve()!=stage.resolve() or Path(result['app']).resolve()!=(ROOT/'app').resolve():parser.error('Transaction identity mismatch')
        if args.action=='apply':result=apply(result)
        else:lock_probe(result);rollback(result)
    print(json.dumps(dict(state=args.action,changed_files=len(result['files']),stage=str(stage))))

if __name__=='__main__':main()
