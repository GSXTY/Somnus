"""Narrow server display upgrade; read-only preflight is the default."""
import argparse
import ast
from contextlib import closing
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time

from deployment_support import (HERE, DeploymentError, atomic_write, child_env, db_snapshot,
    deployment_lock, discover_facts, env_values, physical, probe_http, run, save_json, sha,
    unit_active, unit_property)
from source_patch import PatchError, patched, fingerprint, CONTRACT_VERSION, SERIALIZER
from unit_contract import ContractError, gateway_config_source, python_config_command

RELEASE='20261210-display-zh3'
PURPOSE='server-app-feedback-display-zh-source-delta'
PATCHED=('data_gateway/app_feedback_pipeline/service.py',
         'data_gateway/app_feedback_pipeline/classification.py',
         'data_gateway/app_feedback_pipeline/__main__.py')
ADDED=('data_gateway/app_feedback_pipeline/presentation.py',
       'data_gateway/app_feedback_pipeline/translation.py',
       'data_gateway/app_feedback_pipeline/translation_store.py')
TARGETS=(*PATCHED,*ADDED)
GUARDED=('data_gateway/app_feedback_pipeline/__init__.py','data_gateway/app_feedback_pipeline/handling.py',
         'data_gateway/app_feedback_pipeline/routes.py','data_gateway/app_feedback_pipeline/store.py','data_gateway/app_feedback_pipeline/sync.py',
         'data_gateway/direct_feedback_workflow.py','data_gateway/manual_feedback_workflow.py',
         'data_gateway/feedback_lifecycle.py','data_gateway/manual_feedback_deletion.py')


class DependencyContractError(DeploymentError):
    def __init__(self,diagnostics):
        super().__init__('Installed dependency contracts differ; all mismatches are reported and no files changed')
        self.diagnostics=diagnostics


def disk_hash(path):
    path=physical(path)
    if path.exists() and not path.is_file():raise DeploymentError('Expected an ordinary deployment file')
    return sha(path) if path.exists() else None


def integrity():
    value=json.loads((HERE/'manifest.json').read_text(encoding='utf-8'))
    if (value.get('release')!=RELEASE or value.get('purpose')!=PURPOSE or value.get('targets')!=list(TARGETS)
            or value.get('ast_contract_version')!=CONTRACT_VERSION or value.get('ast_serializer')!=SERIALIZER):
        raise DeploymentError('Incorrect display upgrade package')
    expected={'upgrade.py','deployment_support.py','source_patch.py','unit_contract.py','patches.json','baseline-contracts.json','README.md','test_package.py',*ADDED}
    if set(value.get('files',{}))!=expected:raise DeploymentError('Unknown package inventory')
    for name,digest in value['files'].items():
        if Path(name).is_absolute() or '..' in Path(name).parts or '\\' in name or disk_hash(HERE/name)!=digest:
            raise DeploymentError('Payload checksum or path validation failed')
        if name.endswith('.py'):ast.parse((HERE/name).read_text(encoding='utf-8-sig'),feature_version=(3,10))
    return value


def selected_units(facts):
    return facts['worker_service'],facts['worker_timer']


def scheduler_contract(facts):
    worker,timer=selected_units(facts)
    if unit_property(worker,'LoadState')!='loaded' or unit_property(timer,'LoadState')!='loaded':
        raise DeploymentError('Existing pipeline worker and timer must be loaded')
    if unit_property(worker,'WorkingDirectory')!=facts['code_root']:
        raise DeploymentError('Worker source root differs from gateway')
    command=unit_property(worker,'ExecStart')
    python_config_command(command,facts['python'],facts['env_file'],'data_gateway.app_feedback_pipeline',action='run-once')
    if (unit_property(worker,'User') or 'root')!=facts['service_user']:
        raise DeploymentError('Worker and gateway identities differ')
    for unit in (worker,timer):
        for prop in ('PartOf','BindsTo','Requires'):
            if facts['service'] in unit_property(unit,prop).split():
                raise DeploymentError('Gateway restart would interrupt the paid worker')
    return gateway_config_source(unit_property(facts['service'],'ExecStart'),
        unit_property(facts['service'],'EnvironmentFiles'),facts['python'],facts['env_file'])


def database_contract(facts):
    required={
        'pipeline_db':(1,{'pipeline_sources','pipeline_source_revisions','pipeline_jobs','pipeline_results','pipeline_reviews','pipeline_meta','pipeline_audit'}),
        'handling_db':(1,{'handling_current','handling_events'}),
        'accounts_db':(1,{'account_users','account_sessions','account_login_limits'}),
    }
    for key,(version,tables) in required.items():
        path=physical(facts[key],exists=True)
        with closing(sqlite3.connect(path.as_uri()+'?mode=ro',uri=True)) as db:
            if db.execute('PRAGMA user_version').fetchone()[0]!=version:
                raise DeploymentError('Existing '+key+' schema is unsupported')
            present={row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")}
            if present!=tables:raise DeploymentError('Existing '+key+' tables differ from reviewed schema')
    with closing(sqlite3.connect(physical(facts['feedback_db'],exists=True).as_uri()+'?mode=ro',uri=True)) as db:
        if db.execute('PRAGMA user_version').fetchone()[0]!=8:
            raise DeploymentError('Existing manual feedback schema must remain 8')
    sidecar=physical(Path(facts['pipeline_db']).with_name(Path(facts['pipeline_db']).stem+'.display-zh.sqlite3'))
    if str(sidecar) in {facts[key] for key in ('pipeline_db','handling_db','accounts_db','feedback_db')}:
        raise DeploymentError('Translation storage must be independent')
    if sidecar.exists():
        with closing(sqlite3.connect(sidecar.as_uri()+'?mode=ro',uri=True)) as db:
            tables={row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")}
            if db.execute('PRAGMA user_version').fetchone()[0]!=1 or tables!={'translation_jobs','translation_results','translation_meta','translation_audit'}:
                raise DeploymentError('Existing translation storage is unsupported')
    return str(sidecar)


def proposed_sources(facts):
    root=Path(facts['code_root']);patches=json.loads((HERE/'patches.json').read_text())
    envelope=json.loads((HERE/'baseline-contracts.json').read_text())
    if (envelope.get('version')!=CONTRACT_VERSION or envelope.get('serializer')!=SERIALIZER
            or set(envelope.get('files',{}))!=set(GUARDED)):
        raise DeploymentError('Unknown semantic dependency contract format')
    contracts=envelope['files'];mismatches=[]
    for name,digest in contracts.items():
        path=physical(root/name);raw=None;actual=None;reason=None
        try:
            raw=path.read_bytes()
            try:actual=hashlib.sha256(fingerprint(ast.parse(raw.decode('utf-8-sig'))).encode()).hexdigest()
            except (SyntaxError,UnicodeError,PatchError):reason='invalid_python'
        except OSError:reason='missing_or_unreadable'
        if actual!=digest:
            mismatches.append(dict(path=name,bytes=len(raw) if raw is not None else None,
                raw_sha256=hashlib.sha256(raw).hexdigest() if raw is not None else None,
                canonical_sha256=actual,reason=reason or 'semantic_mismatch'))
    if mismatches:raise DependencyContractError(mismatches)
    targets={}
    try:
        for name in PATCHED:
            targets[name]=patched(physical(root/name,exists=True).read_text(encoding='utf-8-sig'),patches[name]).encode('utf-8')
    except (PatchError,SyntaxError) as error:
        raise DeploymentError('Installed pipeline differs from reviewed patch contracts; no files changed') from error
    for name in ADDED:
        target=physical(root/name);payload=(HERE/name).read_bytes()
        if target.exists() and target.read_bytes()!=payload:
            raise DeploymentError('A different implementation already owns '+name)
        targets[name]=payload
    return targets


def service_command(facts,arguments):
    args=[facts['python'],'-B',*arguments]
    if facts['service_user']!='root':args=['runuser','-u',facts['service_user'],'-g',facts['service_group'],'--',*args]
    return args


def staging_check(facts,targets):
    """Import the merged modules without database access or any provider call."""
    with tempfile.TemporaryDirectory(prefix='somnus-display-import-') as directory:
        temporary=Path(directory);package=temporary/'data_gateway';pipeline=package/'app_feedback_pipeline'
        pipeline.mkdir(parents=True)
        for folder in (temporary,package,pipeline):os.chmod(folder,0o755)
        originals=Path(facts['code_root'])/'data_gateway/app_feedback_pipeline'
        for original in originals.glob('*.py'):
            if original.is_symlink():raise DeploymentError('Linked pipeline source requires review')
            (pipeline/original.name).write_bytes(original.read_bytes())
            os.chmod(pipeline/original.name,0o644)
        for name,payload in targets.items():
            dest=temporary/name;dest.write_bytes(payload);os.chmod(dest,0o644)
        code=("import sqlite3,socket,data_gateway; "
              "sqlite3.connect=lambda *a,**k:(_ for _ in ()).throw(RuntimeError('database access during import')); "
              "socket.create_connection=lambda *a,**k:(_ for _ in ()).throw(RuntimeError('network access during import')); "
              f"data_gateway.__path__.insert(0,{str(package)!r}); "
              "from data_gateway.app_feedback_pipeline import service,classification,__main__,presentation,translation,translation_store; "
              "assert 'source-language title' not in classification.SYSTEM_PROMPT; "
              "assert translation_store.POLICY=='app-display-zh-1'; "
              "print('display-import-ok')")
        result=run(service_command(facts,['-c',code]),cwd=facts['code_root'],env=child_env(facts),timeout=40)
        if result.stdout.strip()!='display-import-ok':raise DeploymentError('Merged pipeline import failed')


def private_configs(facts):
    result=[physical(facts['env_file'],exists=True)]
    values=env_values(result[0])
    for key in ('DATA_AGENT_GATEWAY_FEEDBACK_AI_CONFIG','DATA_AGENT_GATEWAY_FEEDBACK_AI_STATE'):
        if values.get(key):result.append(physical(values[key],exists=True))
    managed=Path(facts['env_file']).parent/'app-feedback-pipeline.conf'
    if managed.exists():result.append(physical(managed,exists=True))
    return result


def preflight(facts):
    integrity()
    if not unit_active(facts['service']):raise DeploymentError('Existing gateway must be active')
    loading_method=scheduler_contract(facts);sidecar=database_contract(facts)
    targets=proposed_sources(facts);staging_check(facts,targets)
    configs=private_configs(facts)
    watched=[Path(facts['code_root'])/name for name in TARGETS]+configs
    expected={str(path):disk_hash(path) for path in watched}
    return dict(targets=targets,expected=expected,configs=[str(path) for path in configs],sidecar=sidecar,config_loading_method=loading_method,
                already_applied=all(disk_hash(Path(facts['code_root'])/name)==hashlib.sha256(payload).hexdigest() for name,payload in targets.items()))


def validate_expected(plan):
    if any(disk_hash(name)!=digest for name,digest in plan['expected'].items()):
        raise DeploymentError('Source/config changed after preflight; rerun check')


def worker_running(facts):
    worker,_=selected_units(facts)
    state=unit_property(worker,'ActiveState');sub=unit_property(worker,'SubState')
    if state not in ('active','inactive','failed','activating','deactivating','reloading'):
        raise DeploymentError('Cannot verify current worker state')
    for name in ('MainPID','ControlPID'):
        value=unit_property(worker,name)
        if not value.isdigit():raise DeploymentError('Cannot verify current worker process')
        if int(value)>0:return True
    return state in ('activating','deactivating','reloading') or state=='active' and sub not in ('exited','dead','failed')


def quiesce(facts,timer_active,timeout=75,clock=time.monotonic,sleep=time.sleep):
    _,timer=selected_units(facts)
    try:
        if timer_active:run(['systemctl','stop',timer],timeout=10)
        deadline=clock()+min(75,max(0,timeout));notice=0
        while worker_running(facts):
            current=clock()
            if current>=deadline:raise DeploymentError('Paid worker still running; no code changed, timer restored')
            if current>=notice:
                print(json.dumps(dict(stage='waiting_for_existing_worker',worker_will_not_be_killed=True)),flush=True);notice=current+15
            sleep(min(1,deadline-current))
    except BaseException:
        if timer_active:run(['systemctl','start',timer],timeout=10)
        raise


def health(facts):
    for _ in range(15):
        if (unit_active(facts['service']) and probe_http(facts,'/api/data-gateway/health') in ('200','401')
                and probe_http(facts,'/api/app-feedback/v1/service-status')=='401'):
            return
        time.sleep(1)
    raise DeploymentError('Gateway verified-TLS health did not recover')


def backup_files(facts,plan):
    stamp=datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    backup=physical(Path(facts['backup_root'])/('app-feedback-display-zh-'+stamp))
    backup.mkdir(parents=True,mode=0o700);os.chmod(backup,0o700)
    receipt=dict(release=RELEASE,facts=facts,files={},configs=[],state='backing_up',timer_was_active=unit_active(facts['worker_timer']))
    for index,(name,payload) in enumerate(plan['targets'].items()):
        target=physical(Path(facts['code_root'])/name);exists=target.is_file();st=target.stat() if exists else None
        item=dict(existed=exists,old=disk_hash(target),new=hashlib.sha256(payload).hexdigest(),mode=st.st_mode&0o777 if st else 0o644,
                  uid=st.st_uid if st else 0,gid=st.st_gid if st else 0,saved='files/'+str(index))
        if exists:
            saved=backup/item['saved'];saved.parent.mkdir(exist_ok=True);shutil.copyfile(target,saved);os.chmod(saved,0o600)
        receipt['files'][name]=item
    for index,name in enumerate(plan['configs']):
        saved=backup/('config-'+str(index));shutil.copyfile(name,saved);os.chmod(saved,0o600)
        receipt['configs'].append(dict(path=name,sha256=sha(name),saved=saved.name))
    save_json(backup/'receipt.json',receipt)
    return backup,receipt


def snapshot_databases(facts,plan,backup):
    for key in ('accounts_db','feedback_db','pipeline_db','handling_db'):
        db_snapshot(physical(facts[key],exists=True),backup/(key+'.sqlite3'))
    sidecar=physical(plan['sidecar'])
    if sidecar.exists():db_snapshot(sidecar,backup/'display-zh.sqlite3')
    for path in backup.glob('*.sqlite3'):os.chmod(path,0o600)


def validate_rollback(facts,backup,receipt):
    if receipt.get('release')!=RELEASE or set(receipt.get('files',{}))!=set(TARGETS):
        raise DeploymentError('Unknown display rollback receipt')
    if backup.parent!=physical(facts['backup_root']) or not backup.name.startswith('app-feedback-display-zh-'):
        raise DeploymentError('Invalid display rollback directory')
    if receipt.get('facts')!=facts:raise DeploymentError('Rollback belongs to another installation')
    for name,item in receipt['files'].items():
        current=disk_hash(Path(facts['code_root'])/name)
        if current not in (item['old'],item['new']):raise DeploymentError('A later code update owns a rollback target')
        if item['existed'] and disk_hash(backup/item['saved'])!=item['old']:
            raise DeploymentError('Backup checksum mismatch')


def restore_files(facts,backup,receipt):
    validate_rollback(facts,backup,receipt)
    for name,item in receipt['files'].items():
        target=physical(Path(facts['code_root'])/name)
        if item['existed']:atomic_write(target,(backup/item['saved']).read_bytes(),mode=item['mode'])
        elif target.exists():target.unlink()
    # Preserve all SQLite records, including translations made after deployment.


def apply(facts,plan):
    if plan['already_applied']:
        health(facts);return dict(applied=True,already_applied=True,paid_requests_started=False)
    validate_expected(plan);backup,receipt=backup_files(facts,plan)
    paused=False;gateway_stopped=False;written=False
    try:
        quiesce(facts,receipt['timer_was_active']);paused=True
        validate_expected(plan)
        run(['systemctl','stop',facts['service']],timeout=90);gateway_stopped=True
        snapshot_databases(facts,plan,backup)
        receipt['state']='writing_sources';save_json(backup/'receipt.json',receipt)
        for name,payload in plan['targets'].items():
            written=True;atomic_write(Path(facts['code_root'])/name,payload,mode=receipt['files'][name]['mode'])
        if any(disk_hash(Path(facts['code_root'])/name)!=item['new'] for name,item in receipt['files'].items()):
            raise DeploymentError('Installed source checksum mismatch')
        if any(sha(item['path'])!=item['sha256'] for item in receipt['configs']):
            raise DeploymentError('Private configuration changed concurrently')
        run(['systemctl','start',facts['service']],timeout=90);gateway_stopped=False;health(facts)
        receipt['state']='installed';save_json(backup/'receipt.json',receipt)
    except BaseException:
        try:
            if written:
                if not gateway_stopped:run(['systemctl','stop',facts['service']],timeout=90)
                restore_files(facts,backup,receipt)
            run(['systemctl','start',facts['service']],timeout=90);health(facts)
            receipt['state']='code_restored' if written else 'not_applied'
        except BaseException:receipt['state']='manual_recovery_required'
        save_json(backup/'receipt.json',receipt)
        raise
    finally:
        if paused and receipt['timer_was_active']:run(['systemctl','start',facts['worker_timer']],timeout=10)
    return dict(applied=True,backup=str(backup),paid_requests_started=False,private_configuration_preserved=True,
                translation_backfill='explicit_one_item_pilot_only',live_authenticated_client_verification_required=True)


def rollback(facts,backup):
    receipt=json.loads(physical(backup/'receipt.json',exists=True).read_text())
    validate_rollback(facts,backup,receipt)
    active=unit_active(facts['worker_timer']);quiesce(facts,active)
    try:
        run(['systemctl','stop',facts['service']],timeout=90)
        restore_files(facts,backup,receipt)
        run(['systemctl','start',facts['service']],timeout=90);health(facts)
    finally:
        if active:run(['systemctl','start',facts['worker_timer']],timeout=10)
    return dict(rolled_back=True,databases_retained=True,private_configuration_unchanged=True)


def pipeline_cli(facts,action,extra=()):
    if action not in ('translate-status','translate-enqueue','translate-run-once'):
        raise DeploymentError('Unsupported bounded translation operation')
    args=service_command(facts,['-m','data_gateway.app_feedback_pipeline','--config',facts['env_file'],action,*extra])
    try:result=run(args,cwd=facts['code_root'],env=child_env(facts),timeout=175)
    except subprocess.CalledProcessError:raise DeploymentError('Translation operation failed; inspect server configuration and safe status') from None
    try:packet=json.loads(result.stdout.strip().splitlines()[-1])
    except (ValueError,IndexError):raise DeploymentError('Invalid translation operator response') from None
    if not isinstance(packet,dict):raise DeploymentError('Invalid translation operator response')
    return packet


def safe_status(packet):
    """Never print record IDs, source content, credentials or provider endpoints."""
    keys={'state','enqueued','approved_total','attempts_total','remaining','counts','queued','ready','processing','failed',
          'needs_review','stale','total','translated','reused','policy_id','policy','schema_version','exists','error_code',
          'budget','next_retry_at','enabled','translation_schema_version','translation_storage_exists','attempted','skipped'}
    if not isinstance(packet,dict):return {}
    result={}
    for key,value in packet.items():
        if key not in keys:continue
        if isinstance(value,dict):result[key]=safe_status(value)
        elif type(value) in (int,bool) or value is None:result[key]=value
        elif isinstance(value,str) and re.fullmatch(r'[a-z0-9_-]{1,80}',value):result[key]=value
    if 'budget' in result:
        approved=result['budget'].get('approved_total',0);attempts=result['budget'].get('attempts_total',0)
        if type(approved) is int and type(attempts) is int:
            result['remaining_budget']=max(0,approved-attempts)
    if 'counts' in result:
        result['counts']={key:result['counts'].get(key,0) for key in ('queued','processing','ready','failed','needs_review','stale')}
    return result


def pilot(facts,plan):
    if not plan['already_applied']:raise DeploymentError('Apply and verify the display upgrade before the pilot')
    validate_expected(plan)
    previous=pipeline_cli(facts,'translate-status')
    budget=previous.get('budget',{});counts=previous.get('counts',{})
    approved=budget.get('approved_total',0)
    if type(approved) is not int or approved<0 or not isinstance(counts,dict) or any(type(value) is not int or value<0 for value in counts.values()):
        raise DeploymentError('Invalid persisted translation budget or counts')
    if approved>1:raise DeploymentError('A larger separately approved budget already exists; this one-item pilot will not change it')
    if approved>=1 and sum(counts.values())>0:
        queued=dict(state='already_approved',enqueued=0,approved_total=approved)
    else:
        queued=pipeline_cli(facts,'translate-enqueue',('--limit','1','--budget','1'))
    finished=pipeline_cli(facts,'translate-run-once')
    return dict(pilot=True,enqueue=safe_status(queued),worker=safe_status(finished),lifetime_paid_attempt_budget=1)


def main(argv=None):
    parser=argparse.ArgumentParser(description=__doc__);mode=parser.add_mutually_exclusive_group()
    mode.add_argument('--check',action='store_true');mode.add_argument('--apply',action='store_true')
    mode.add_argument('--status',action='store_true');mode.add_argument('--rollback',metavar='BACKUP_PATH')
    mode.add_argument('--pilot',action='store_true',help='Explicit one-item lifetime-budgeted paid translation pilot')
    parser.add_argument('--facts');args=parser.parse_args(argv)
    if os.name!='posix' or os.geteuid()!=0:raise DeploymentError('Run with sudo on the existing Linux gateway')
    integrity();facts=discover_facts(args.facts)
    if args.rollback:
        with deployment_lock():result=rollback(facts,physical(args.rollback,exists=True))
    elif args.apply:
        with deployment_lock():result=apply(facts,preflight(facts))
    else:
        plan=preflight(facts)
        if args.status:
            result=dict(installed=plan['already_applied'],gateway_active=unit_active(facts['service']),
                        timer_active=unit_active(facts['worker_timer']),paid_requests_started=False)
            if plan['already_applied']:result['translation']=safe_status(pipeline_cli(facts,'translate-status'))
        elif args.pilot:
            with deployment_lock():
                result=pilot(facts,plan)
        else:
            result=dict(check=True,already_applied=plan['already_applied'],runtime_files=len(TARGETS),
                        source_patch_mode='method_level_preserving_other_hooks',database_schema_changed=False,
                        private_configuration_changed=False,paid_requests_started=False)
        if plan.get('config_loading_method') in ('cli_config','environment_file'):
            result['config_loading_method']=plan['config_loading_method']
    print(json.dumps(result,ensure_ascii=True))


if __name__=='__main__':
    try:main()
    except KeyboardInterrupt:
        print(json.dumps(dict(state='interrupted',message='Retain backup receipt and inspect status before retrying')));sys.exit(130)
    except Exception as error:
        message=str(error) if isinstance(error,(DeploymentError,PatchError)) else 'Upgrade stopped; inspect safe status and backup receipt. Private subprocess output was not echoed.'
        result=dict(check=False,state='failed',message=message)
        if isinstance(error,ContractError):result['contract_diagnostics']=error.diagnostics
        if isinstance(error,DependencyContractError):result['dependency_mismatches']=error.diagnostics
        print(json.dumps(result));sys.exit(1)
