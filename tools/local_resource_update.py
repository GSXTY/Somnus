"""Plan/verify reversible local app resource updates; never writes profiles or .env."""
import argparse
import datetime
import hashlib
import json
from pathlib import Path
import shutil

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ('package.json', 'index.js', 'cordis.patch.yml', 'icon.svg', 'dist/client.js')

def approved_workspace_deploy(stage):
    return Path(stage).resolve() in {(ROOT / 'storage/runtime-stage' / name / 'deploy').resolve() for name in ('fai1', 'wai1', 'docs1')}


def sha(path):
    with Path(path).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()

def physical(path):
    path = Path(path).absolute()
    for part in (path, *path.parents):
        if part.is_symlink() or part.exists() and getattr(part.lstat(), 'st_file_attributes', 0) & 0x400:
            raise ValueError('Linked deployment path is forbidden')
    return path

def destination(app, relative):
    relative = Path(relative)
    if relative.is_absolute() or '..' in relative.parts or '.env' in relative.parts:
        raise ValueError('Unsafe deployment path')
    target = physical(Path(app) / relative)
    if not target.resolve().is_relative_to(Path(app).resolve()): raise ValueError('Target escaped app')
    return target

def plan_update(app, backend, plugins, stage, source_hashes=None):
    app, stage = physical(app), physical(stage)
    if stage.exists(): raise ValueError('Use a fresh external stage directory')
    items = []
    candidates = []
    if backend is not None:
        backend = physical(backend)
        if not (backend / 'SomnusBackend.exe').is_file(): raise ValueError('Missing frozen backend')
        candidates = [(file, 'resources/backend/' + file.relative_to(backend).as_posix()) for file in sorted(backend.rglob('*')) if file.is_file()]
    for name, folder in plugins.items():
        if name not in ('somnus-feedback', 'somnus-home', 'somnus-documents'): raise ValueError('Undeclared plugin update')
        folder = physical(folder)
        runtime = (*RUNTIME, 'dist/THIRD_PARTY_NOTICES.txt') if name == 'somnus-documents' else RUNTIME
        candidates.extend((folder / relative, 'resources/bundles/' + name + '/' + relative) for relative in runtime)
    if not candidates: raise ValueError('No declared resources to update')
    for source, relative in candidates:
        physical(source)
        if any(part.startswith('.env') for part in source.parts): raise ValueError('Private config cannot be build input')
        target = destination(app, relative)
        digest = sha(source)
        before = sha(target) if target.exists() else None
        items.append(dict(source=str(source), relative=relative, sha256=digest, before_sha256=before, changed=before != digest))
    env = app / 'resources/backend/.env'
    stage.mkdir(parents=True)
    result = dict(schema=1, app=str(app), stage=str(stage), files=items, source_hashes=source_hashes or {},
                  env_sha256=sha(env) if env.exists() else None, state='planned')
    save(stage / 'plan.json', result)
    return result

def save(path, value):
    Path(path).write_text(json.dumps(value, indent=2) + '\n', encoding='utf-8')

def verify_inputs(plan):
    for source, digest in plan['source_hashes'].items():
        source_path = Path(source) if Path(source).is_absolute() else ROOT / source
        if sha(source_path) != digest: raise ValueError('Source changed after build: ' + str(source))
    for item in plan['files']:
        if sha(physical(item['source'])) != item['sha256']: raise ValueError('Staged resource changed')

def lock_probe(plan):
    blocked = []
    probes = [('Somnus.exe', physical(Path(plan['app']) / 'Somnus.exe'))]
    probes.extend((item['relative'], destination(plan['app'], item['relative'])) for item in plan['files'])
    for relative, target in probes:
        if target.exists():
            try:
                with target.open('r+b'): pass
            except OSError: blocked.append(relative)
    if blocked:
        save(Path(plan['stage']) / 'blocked.json', dict(locked_files=blocked))
        raise RuntimeError('Deployment blocked by locked files; see blocked.json')

def rollback(plan):
    errors = []
    for item in reversed(plan['files']):
        if not item['changed']: continue
        target = destination(plan['app'], item['relative'])
        try:
            if item['before_sha256'] is None:
                if target.exists(): target.unlink()
            else:
                backup = Path(plan['stage']) / 'backup' / item['relative']
                if sha(backup) != item['before_sha256']: raise ValueError('Backup checksum mismatch')
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(backup, target)
                if sha(target) != item['before_sha256']: raise ValueError('Restoration checksum mismatch')
        except Exception as error: errors.append(dict(relative=item['relative'], error=type(error).__name__))
    save(Path(plan['stage']) / 'rollback.json', dict(errors=errors, complete=not errors))
    if errors: raise RuntimeError('Rollback incomplete; see rollback.json')

def apply_update(plan):
    if plan['state'] != 'planned': raise ValueError('Plan has already been applied')
    verify_inputs(plan)
    for item in plan['files']:
        target = destination(plan['app'], item['relative'])
        if (sha(target) if target.exists() else None) != item['before_sha256']: raise ValueError('Installed resources changed after plan')
    lock_probe(plan)
    for item in plan['files']:
        if item['changed'] and item['before_sha256'] is not None:
            target = destination(plan['app'], item['relative']); backup = Path(plan['stage']) / 'backup' / item['relative']
            backup.parent.mkdir(parents=True, exist_ok=True); shutil.copy2(target, backup)
            if sha(backup) != item['before_sha256']: raise ValueError('Backup verification failed')
    lock_probe(plan)
    try:
        for item in plan['files']:
            if not item['changed']: continue
            target = destination(plan['app'], item['relative']); target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(item['source'], target)
        for item in plan['files']:
            if sha(destination(plan['app'], item['relative'])) != item['sha256']: raise ValueError('Installed checksum mismatch')
        env = Path(plan['app']) / 'resources/backend/.env'
        if (sha(env) if env.exists() else None) != plan['env_sha256']: raise ValueError('Private config changed')
    except BaseException:
        rollback(plan)
        raise
    plan['state'] = 'applied'
    plan['verified_at'] = datetime.datetime.now(datetime.timezone.utc).isoformat()
    save(Path(plan['stage']) / 'receipt.json', plan)
    return plan

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=('plan', 'apply', 'rollback'))
    parser.add_argument('--stage', required=True, type=Path)
    parser.add_argument('--approved-workspace-stage', action='store_true', help='Use only the explicitly approved fai1/deploy, wai1/deploy or docs1/deploy backup location')
    parser.add_argument('--backend', type=Path)
    parser.add_argument('--plugin', action='append', default=[])
    parser.add_argument('--verification', type=Path, help='Verified freeze receipt containing source_hashes')
    args = parser.parse_args()
    stage = physical(args.stage)
    if stage.resolve().is_relative_to(ROOT):
        if not args.approved_workspace_stage or not approved_workspace_deploy(stage):
            parser.error('Stage/backup must be external except the explicitly approved fai1/deploy, wai1/deploy or docs1/deploy location')
    if args.action == 'plan':
        if args.backend is None and not args.plugin: parser.error('--backend or a declared plugin is required')
        plugins = dict(value.split('=', 1) for value in args.plugin)
        hashes = {}
        if args.verification:
            receipt = json.loads(args.verification.read_text(encoding='utf-8'))
            if receipt.get('frozen_code_matches_current_source') is not True or Path(receipt['backend']).resolve() != args.backend.resolve(): parser.error('Freeze verification/backend identity mismatch')
            manifest = json.loads((args.verification.parent / 'backend-build-manifest.json').read_text(encoding='utf-8'))
            if any(sha(args.backend / relative) != digest for relative, digest in manifest.items()): parser.error('Frozen backend manifest mismatch')
            hashes = {str((ROOT / name).resolve()): digest for name, digest in receipt['source_hashes'].items()}
        plan = plan_update(ROOT / 'app', args.backend, plugins, stage, hashes)
    else:
        plan = json.loads((stage / 'plan.json').read_text(encoding='utf-8'))
        if Path(plan['app']).resolve() != (ROOT / 'app').resolve() or Path(plan['stage']).resolve() != stage.resolve(): parser.error('Plan app/stage identity mismatch')
        if args.action == 'apply': apply_update(plan)
        else:
            lock_probe(plan)
            rollback(plan)
    print(json.dumps(dict(action=args.action, files=len(plan['files']), stage=str(stage))))

if __name__ == '__main__': main()
