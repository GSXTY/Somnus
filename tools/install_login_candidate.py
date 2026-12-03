"""One reversible, hash-locked backend+ASAR update; no config, profile or plugin edits."""
import argparse
import datetime
import hashlib
import json
import os
from pathlib import Path
import shutil
import uuid

ROOT = Path(__file__).resolve().parents[1]
REQUIRED = {'server.business_connection', 'server.desktop_login', 'server.app',
            'server.team_feedback', 'server.remote_data', 'ai_assistant.asgi'}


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
    if relative.as_posix() != 'resources/app.asar' and not relative.as_posix().startswith('resources/backend/'):
        raise ValueError('Update target is outside the declared backend and ASAR')
    result = physical(Path(app) / relative)
    if not result.resolve().is_relative_to(Path(app).resolve()):
        raise ValueError('Update target escaped application')
    return result


PROTECTION_POLICY = {'version':2, 'roots':['resources/bundles/**',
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
        capture(target(app,relative))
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


def plan(app, stage, backend_receipt, backend_manifest, asar, asar_receipt):
    app, stage = physical(app), physical(stage)
    if stage.exists():
        raise ValueError('Use a fresh transaction directory')
    backend_info = json.loads(Path(backend_receipt).read_text(encoding='utf-8'))
    asar_info = json.loads(Path(asar_receipt).read_text(encoding='utf-8'))
    if not backend_info.get('fresh_build') or not backend_info.get('frozen_code_matches_current_source') or not REQUIRED <= set(backend_info.get('verified_modules', [])):
        raise ValueError('Backend freeze verification is incomplete')
    backend = physical(backend_info['backend'])
    manifest = json.loads(Path(backend_manifest).read_text(encoding='utf-8'))
    if not manifest or 'SomnusBackend.exe' not in manifest:
        raise ValueError('Missing verified backend manifest')
    asar = physical(asar)
    if sha(asar) != asar_info['staged_sha256'] or sha(app/'resources/app.asar') != asar_info['before_sha256']:
        raise ValueError('ASAR candidate or baseline changed')
    sources = {}
    for inputs in (backend_info['source_hashes'], asar_info['source_hashes']):
        for name, digest in inputs.items():
            source = Path(name) if Path(name).is_absolute() else ROOT/name
            key = str(physical(source).resolve())
            if key in sources and sources[key] != digest:
                raise ValueError('Candidate source receipts disagree')
            sources[key] = digest
    for name, digest in sources.items():
        source = Path(name) if Path(name).is_absolute() else ROOT/name
        if sha(physical(source)) != digest:
            raise ValueError('Source changed after candidate verification: ' + name)
    entries = []
    candidates = [(physical(backend/name), 'resources/backend/'+name, digest) for name, digest in manifest.items()]
    candidates.append((asar, 'resources/app.asar', asar_info['staged_sha256']))
    for source, relative, digest in candidates:
        if not source.resolve().is_relative_to(backend.resolve()) and source != asar:
            raise ValueError('Backend manifest escaped candidate')
        destination = target(app, relative)
        if sha(source) != digest:
            raise ValueError('Candidate file checksum mismatch')
        before = sha(destination) if destination.exists() else None
        if before != digest:
            entries.append({'relative':relative, 'source':str(source), 'sha256':digest, 'before_sha256':before})
    if not entries:
        raise ValueError('No changed candidate files')
    protected_backend_paths=['resources/backend/'+name for name in manifest]
    protected = snapshot(app, {item['relative'] for item in entries}, protected_backend_paths)
    result = {'schema':1, 'state':'planned', 'app':str(app), 'stage':str(stage),
              'files':entries, 'source_hashes':sources, 'protected_files':protected,
              'protection_policy':PROTECTION_POLICY, 'protected_backend_paths':protected_backend_paths,
              'backend_receipt':str(Path(backend_receipt).absolute()), 'asar_receipt':str(Path(asar_receipt).absolute()),
              'created_at':datetime.datetime.now(datetime.timezone.utc).isoformat()}
    stage.mkdir(parents=True)
    save(stage/'plan.json',result)
    return result


def verify(plan):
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
    app = Path(plan['app'])
    for path in [app/'Somnus.exe', *(target(app,item['relative']) for item in plan['files'])]:
        if path.exists():
            with path.open('r+b'):
                pass


def rollback(plan):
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
    parser.add_argument('--backend-receipt',type=Path)
    parser.add_argument('--backend-manifest',type=Path)
    parser.add_argument('--asar',type=Path)
    parser.add_argument('--asar-receipt',type=Path)
    args=parser.parse_args()
    stage=physical(args.stage)
    if stage.resolve().is_relative_to(ROOT) and stage.resolve() != (ROOT/'storage/runtime-stage/beta-login1/deploy').resolve():
        parser.error('Use an external stage or the approved beta-login1/deploy transaction')
    if args.action=='plan':
        if not all((args.backend_receipt,args.backend_manifest,args.asar,args.asar_receipt)):
            parser.error('All verified candidates are required')
        result=plan(ROOT/'app',stage,args.backend_receipt,args.backend_manifest,args.asar,args.asar_receipt)
    else:
        result=json.loads((stage/'plan.json').read_text(encoding='utf-8'))
        if Path(result['stage']).resolve()!=stage.resolve() or Path(result['app']).resolve()!=(ROOT/'app').resolve():
            parser.error('Transaction identity mismatch')
        if args.action=='apply':
            result=apply(result)
        else:
            rollback(result)
    print(json.dumps({'state':args.action,'changed_files':len(result['files']),'stage':str(stage)}))


if __name__=='__main__':
    main()
