"""Read-only operation-records source delta. Default execution is a read-only check."""
import argparse
import ast
from contextlib import closing
import datetime
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
from deployment_support import (HERE,DeploymentError,atomic_write,child_env,db_snapshot,
    deployment_lock,discover_facts,env_values,physical,probe_http,run,save_json,sha,unit_active,unit_property)
from source_patch import PatchError,patched,fingerprint,CONTRACT_VERSION,SERIALIZER
from unit_contract import ContractError,gateway_config_source,python_config_command
RELEASE='20261210-operations-v1'
PURPOSE='server-app-feedback-operation-records-source-delta'
PATCHED=('data_gateway/app_feedback_pipeline/service.py','data_gateway/app_feedback_pipeline/routes.py')
ADDED=('data_gateway/app_feedback_pipeline/operation_queries.py',)
NGINX='@nginx-site'
TARGETS=(*PATCHED,*ADDED,NGINX)
GUARDED=('data_gateway/app_feedback_pipeline/__init__.py','data_gateway/app_feedback_pipeline/handling.py',
    'data_gateway/app_feedback_pipeline/store.py','data_gateway/feedback_lifecycle.py',
    'data_gateway/direct_feedback_workflow.py')

def target_path(facts,name):
    if name==NGINX:return physical(facts['nginx_site'],exists=True)
    if name not in (*PATCHED,*ADDED):raise DeploymentError('Unknown deployment target')
    return physical(Path(facts['code_root'])/name)

def integrity():
    value=json.loads((HERE/'manifest.json').read_text(encoding='utf-8'))
    inventory={'upgrade.py','deployment_support.py','source_patch.py','unit_contract.py','patches.json','baseline-contracts.json','README.md','test_package.py',*ADDED}
    if value.get('release')!=RELEASE or value.get('purpose')!=PURPOSE or value.get('targets')!=list(TARGETS) or set(value.get('files',{}))!=inventory:
        raise DeploymentError('Incorrect operation-records upgrade package')
    for name,digest in value['files'].items():
        if Path(name).is_absolute() or '..' in Path(name).parts or '\\' in name or disk_hash(HERE/name)!=digest:
            raise DeploymentError('Package checksum or path validation failed')
        if name.endswith('.py'):ast.parse((HERE/name).read_text(encoding='utf-8-sig'),feature_version=(3,10))
    return value

def nginx_plan(text):
    line='    location = /api/app-feedback/v1/operation-records { include /etc/nginx/snippets/somnus-feedback-upstream.conf; }'
    if '/api/app-feedback/v1/operation-records' in text:
        if text.splitlines().count(line)!=1 or text.count(line)!=1:raise DeploymentError('Existing operation-records nginx route differs; manual review required')
        return text
    anchor='    location / { return 503; }'
    if text.splitlines().count(anchor)!=1 or text.count(anchor)!=1:raise DeploymentError('Unknown nginx server block; no route changed')
    return text.replace(anchor,line+'\n'+anchor)

def upstream_contract(facts):
    expected=Path('/etc/nginx/snippets/somnus-feedback-upstream.conf')
    if Path(facts['nginx_snippet'])!=expected:raise DeploymentError('Custom upstream location needs review')
    rows=[line.strip() for line in physical(expected,exists=True).read_text(encoding='utf-8-sig').splitlines() if line.strip() and not line.lstrip().startswith('#')]
    required={'proxy_pass https://127.0.0.1:'+str(facts['port'])+';',
        'proxy_set_header Authorization $http_authorization;',
        'proxy_ssl_verify on;', 'proxy_ssl_name localhost;',
        'proxy_ssl_trusted_certificate '+facts['certificate']+';'}
    if not required<=set(rows):raise DeploymentError('Existing nginx TLS/auth forwarding contract differs')
    for directive in ('proxy_pass','proxy_ssl_verify','proxy_ssl_name','proxy_ssl_trusted_certificate'):
        if sum(row.startswith(directive+' ') for row in rows)!=1:raise DeploymentError('Ambiguous existing nginx trust forwarding')
    if sum(row.startswith('proxy_set_header Authorization ') for row in rows)!=1:
        raise DeploymentError('Ambiguous existing nginx account authentication forwarding')

def proposed_sources(facts):
    root=Path(facts['code_root']);plans=json.loads((HERE/'patches.json').read_text())
    contracts=json.loads((HERE/'baseline-contracts.json').read_text())
    if contracts.get('version')!=CONTRACT_VERSION or contracts.get('serializer')!=SERIALIZER or set(contracts.get('files',{}))!=set(GUARDED):
        raise DeploymentError('Unknown semantic dependency contract')
    for name,digest in contracts['files'].items():
        text=physical(root/name,exists=True).read_text(encoding='utf-8-sig')
        if hashlib.sha256(fingerprint(ast.parse(text)).encode()).hexdigest()!=digest:
            raise DeploymentError('Installed dependency differs: '+name+'; no source changed')
    targets={name:patched(physical(root/name,exists=True).read_text(encoding='utf-8-sig'),plans[name]).encode('utf-8') for name in PATCHED}
    for name in ADDED:
        path=target_path(facts,name);data=(HERE/name).read_bytes()
        if path.exists() and path.read_bytes()!=data:raise DeploymentError('Another version owns '+name)
        targets[name]=data
    targets[NGINX]=nginx_plan(physical(facts['nginx_site'],exists=True).read_text(encoding='utf-8-sig')).encode('utf-8')
    return targets

def database_contract(facts):
    for key,version,required in [('pipeline_db',1,{'pipeline_sources','pipeline_source_revisions'}),('handling_db',1,{'handling_events','handling_current'}),('accounts_db',1,{'account_users','account_sessions'}),('feedback_db',8,{'feedback_issues'})]:
        path=physical(facts[key],exists=True)
        with closing(sqlite3.connect(path.as_uri()+'?mode=ro',uri=True)) as db:
            actual=db.execute('PRAGMA user_version').fetchone()[0]
            tables={row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if actual!=version or not required<=tables:raise DeploymentError('Unsupported existing '+key+' schema; no migration is performed')

def staging_check(facts,targets):
    with tempfile.TemporaryDirectory(prefix='somnus-operation-import-') as folder:
        temp=Path(folder);package=temp/'data_gateway';pipeline=package/'app_feedback_pipeline';pipeline.mkdir(parents=True)
        for directory in (temp,package,pipeline):os.chmod(directory,0o755)
        original=Path(facts['code_root'])/'data_gateway/app_feedback_pipeline'
        for path in original.glob('*.py'):
            physical(path,exists=True);dest=pipeline/path.name;dest.write_bytes(path.read_bytes());os.chmod(dest,0o644)
        for name,data in targets.items():
            if name==NGINX:continue
            dest=temp/name;dest.write_bytes(data);os.chmod(dest,0o644)
        code=("import sqlite3,socket,data_gateway; "
            "sqlite3.connect=lambda *a,**k:(_ for _ in ()).throw(RuntimeError('database during import')); "
            "socket.create_connection=lambda *a,**k:(_ for _ in ()).throw(RuntimeError('network during import')); "
            f"data_gateway.__path__.insert(0,{str(package)!r}); "
            "from data_gateway.app_feedback_pipeline import service,routes,operation_queries; "
            "assert hasattr(service.PipelineService,'operation_records'); "
            "assert routes.method_allowed('/api/app-feedback/v1/operation-records','GET'); "
            "assert not routes.method_allowed('/api/app-feedback/v1/operation-records','POST'); "
            "print('operation-import-ok')")
        result=run(service_command(facts,['-c',code]),cwd=facts['code_root'],env=child_env(facts),timeout=40)
        if result.stdout.strip()!='operation-import-ok':raise DeploymentError('Merged source import/route check failed')

def preflight(facts):
    integrity()
    if not unit_active(facts['service']):raise DeploymentError('Existing gateway must be active')
    method=scheduler_contract(facts);database_contract(facts);upstream_contract(facts)
    targets=proposed_sources(facts);staging_check(facts,targets)
    configs=private_configs(facts)+[physical(facts['nginx_snippet'],exists=True)]
    watched=[target_path(facts,name) for name in TARGETS]+configs
    return dict(targets=targets,configs=[str(p) for p in configs],expected={str(p):disk_hash(p) for p in watched},config_loading_method=method,
        already_applied=all(disk_hash(target_path(facts,name))==hashlib.sha256(data).hexdigest() for name,data in targets.items()))

def snapshot_databases(facts,plan,backup):
    for key in ('accounts_db','feedback_db','pipeline_db','handling_db'):
        path=backup/(key+'.sqlite3');db_snapshot(physical(facts[key],exists=True),path);os.chmod(path,0o600)

def health(facts):
    for _ in range(15):
        if unit_active(facts['service']) and probe_http(facts,'/api/data-gateway/health') in ('200','401') and probe_http(facts,'/api/app-feedback/v1/service-status')=='401':return
        time.sleep(1)
    raise DeploymentError('Gateway verified-TLS/authentication route health did not recover')


def verify_operation_route(facts):
    if probe_http(facts,'/api/app-feedback/v1/operation-records')!='401':raise DeploymentError('Installed operation route authentication probe failed')

def disk_hash(path):
    path=physical(path)
    if path.exists() and not path.is_file():raise DeploymentError('Expected an ordinary deployment file')
    return sha(path) if path.exists() else None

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

def service_command(facts,arguments):
    args=[facts['python'],'-B',*arguments]
    if facts['service_user']!='root':args=['runuser','-u',facts['service_user'],'-g',facts['service_group'],'--',*args]
    return args

def private_configs(facts):
    result=[physical(facts['env_file'],exists=True)]
    values=env_values(result[0])
    for key in ('DATA_AGENT_GATEWAY_FEEDBACK_AI_CONFIG','DATA_AGENT_GATEWAY_FEEDBACK_AI_STATE'):
        if values.get(key):result.append(physical(values[key],exists=True))
    managed=Path(facts['env_file']).parent/'app-feedback-pipeline.conf'
    if managed.exists():result.append(physical(managed,exists=True))
    return result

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

def backup_files(facts,plan):
    stamp=datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    backup=physical(Path(facts['backup_root'])/('feedback-operations-'+stamp))
    backup.mkdir(parents=True,mode=0o700);os.chmod(backup,0o700)
    receipt=dict(release=RELEASE,facts=facts,files={},configs=[],state='backing_up',timer_was_active=unit_active(facts['worker_timer']))
    for index,(name,payload) in enumerate(plan['targets'].items()):
        target=physical(target_path(facts,name));exists=target.is_file();st=target.stat() if exists else None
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

def validate_rollback(facts,backup,receipt):
    if receipt.get('release')!=RELEASE or set(receipt.get('files',{}))!=set(TARGETS):
        raise DeploymentError('Unknown operation-records rollback receipt')
    if backup.parent!=physical(facts['backup_root']) or not backup.name.startswith('feedback-operations-'):
        raise DeploymentError('Invalid operation-records rollback directory')
    if receipt.get('facts')!=facts:raise DeploymentError('Rollback belongs to another installation')
    for name,item in receipt['files'].items():
        current=disk_hash(target_path(facts,name))
        if current not in (item['old'],item['new']):raise DeploymentError('A later code update owns a rollback target')
        if item['existed'] and disk_hash(backup/item['saved'])!=item['old']:
            raise DeploymentError('Backup checksum mismatch')

def restore_files(facts,backup,receipt):
    validate_rollback(facts,backup,receipt)
    for name,item in receipt['files'].items():
        target=physical(target_path(facts,name))
        if item['existed']:atomic_write(target,(backup/item['saved']).read_bytes(),mode=item['mode'])
        elif target.exists():target.unlink()

def apply(facts,plan):
    if plan['already_applied']:
        health(facts);verify_operation_route(facts);return dict(applied=True,already_applied=True,paid_requests_started=False)
    validate_expected(plan);backup,receipt=backup_files(facts,plan)
    paused=False;gateway_stopped=False;written=False
    try:
        quiesce(facts,receipt['timer_was_active']);paused=True
        validate_expected(plan)
        run(['systemctl','stop',facts['service']],timeout=90);gateway_stopped=True
        snapshot_databases(facts,plan,backup)
        receipt['state']='writing_sources';save_json(backup/'receipt.json',receipt)
        for name,payload in plan['targets'].items():
            written=True;atomic_write(target_path(facts,name),payload,mode=receipt['files'][name]['mode'])
        if any(disk_hash(target_path(facts,name))!=item['new'] for name,item in receipt['files'].items()):
            raise DeploymentError('Installed source checksum mismatch')
        if any(sha(item['path'])!=item['sha256'] for item in receipt['configs']):
            raise DeploymentError('Private configuration changed concurrently')
        run(['nginx','-t'],timeout=20)
        run(['systemctl','start',facts['service']],timeout=90);gateway_stopped=False
        run(['systemctl','reload','nginx'],timeout=20);health(facts);verify_operation_route(facts)
        receipt['state']='installed';save_json(backup/'receipt.json',receipt)
    except BaseException:
        try:
            if written:
                if not gateway_stopped:run(['systemctl','stop',facts['service']],timeout=90)
                restore_files(facts,backup,receipt)
            run(['nginx','-t'],timeout=20)
            run(['systemctl','reload','nginx'],timeout=20)
            run(['systemctl','start',facts['service']],timeout=90);health(facts)
            receipt['state']='code_restored' if written else 'not_applied'
        except BaseException:receipt['state']='manual_recovery_required'
        save_json(backup/'receipt.json',receipt)
        raise
    finally:
        if paused and receipt['timer_was_active']:run(['systemctl','start',facts['worker_timer']],timeout=10)
    return dict(applied=True,backup=str(backup),paid_requests_started=False,private_configuration_preserved=True,
                live_authenticated_client_verification_required=True)

def rollback(facts,backup):
    receipt=json.loads(physical(backup/'receipt.json',exists=True).read_text())
    validate_rollback(facts,backup,receipt)
    active=unit_active(facts['worker_timer']);quiesce(facts,active)
    try:
        run(['systemctl','stop',facts['service']],timeout=90)
        restore_files(facts,backup,receipt)
        run(['nginx','-t'],timeout=20)
        run(['systemctl','reload','nginx'],timeout=20)
        run(['systemctl','start',facts['service']],timeout=90);health(facts)
    finally:
        if active:run(['systemctl','start',facts['worker_timer']],timeout=10)
    return dict(rolled_back=True,databases_retained=True,private_configuration_unchanged=True)

def main(argv=None):
    parser=argparse.ArgumentParser(description=__doc__);mode=parser.add_mutually_exclusive_group()
    mode.add_argument('--check',action='store_true');mode.add_argument('--apply',action='store_true');mode.add_argument('--status',action='store_true');mode.add_argument('--rollback',metavar='BACKUP_PATH')
    parser.add_argument('--facts');args=parser.parse_args(argv)
    if os.name!='posix' or os.geteuid()!=0:raise DeploymentError('Run with sudo on the existing Linux gateway')
    integrity();facts=discover_facts(args.facts)
    if args.rollback:
        with deployment_lock():result=rollback(facts,physical(args.rollback,exists=True))
    elif args.apply:
        with deployment_lock():result=apply(facts,preflight(facts))
    else:
        plan=preflight(facts)
        result=dict(installed=plan['already_applied'],gateway_active=unit_active(facts['service']),authenticated_client_verified=False) if args.status else dict(check=True,already_applied=plan['already_applied'],runtime_files=3,database_schema_changed=False,private_configuration_changed=False,paid_requests_started=False)
    print(json.dumps(result))

if __name__=='__main__':
    try:main()
    except KeyboardInterrupt:
        print(json.dumps(dict(state='interrupted',message='Retain backup receipt and inspect status before retrying')));sys.exit(130)
    except Exception as error:
        message=str(error) if isinstance(error,(DeploymentError,PatchError)) else 'Upgrade stopped; inspect local status and backup receipt. Private subprocess output was not echoed.'
        print(json.dumps(dict(check=False,state='failed',message=message)));sys.exit(1)
