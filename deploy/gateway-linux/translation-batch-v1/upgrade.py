"""Narrow bounded-translation worker upgrade; no queue, budget or gateway writes."""
import argparse
import ast
from contextlib import closing
import datetime
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import sqlite3
import sys
import time
from deployment_support import HERE,DeploymentError,physical,atomic_write,run,save_json,sha,discover_facts,deployment_lock,unit_active,unit_property
from source_patch import fingerprint
from unit_contract import python_config_command
RELEASE='20261211-translation-batch-v1'
TARGET='data_gateway/app_feedback_pipeline/translation.py'
DEPS=('data_gateway/app_feedback_pipeline/translation_store.py','data_gateway/app_feedback_pipeline/__main__.py','data_gateway/app_feedback_pipeline/classification.py')
FILES={'upgrade.py','deployment_support.py','unit_contract.py','source_patch.py','test_upgrade.py','README.md','contracts.json',TARGET}

def semantic(path):return hashlib.sha256(fingerprint(ast.parse(physical(path,exists=True).read_text(encoding='utf-8-sig'))).encode()).hexdigest()
def disk(path):return sha(physical(path,exists=True))

def integrity():
    value=json.loads((HERE/'manifest.json').read_text(encoding='utf-8'))
    if value.get('release')!=RELEASE or set(value.get('files',{}))!=FILES:raise DeploymentError('Incorrect bounded-translation package')
    for name,digest in value['files'].items():
        if disk(HERE/name)!=digest:raise DeploymentError('Package checksum mismatch')
    return value

def duration(text):
    if text=='infinity':return math.inf
    units={'us':1e-6,'ms':.001,'s':1,'min':60,'h':3600,'d':86400}
    pieces=text.split();total=0
    if not pieces:raise DeploymentError('Unknown worker runtime limit')
    for part in pieces:
        match=re.fullmatch(r'([0-9]+(?:\.[0-9]+)?)(us|ms|s|min|h|d)',part)
        if not match:raise DeploymentError('Unknown worker runtime limit')
        total+=float(match[1])*units[match[2]]
    return total

def worker_contract(facts):
    worker=facts['worker_service'];timer=facts['worker_timer']
    if any(unit_property(name,'LoadState')!='loaded' for name in (worker,timer)):raise DeploymentError('Existing pipeline worker/timer must be loaded')
    if unit_property(worker,'WorkingDirectory')!=facts['code_root']:raise DeploymentError('Worker code root differs')
    python_config_command(unit_property(worker,'ExecStart'),facts['python'],facts['env_file'],'data_gateway.app_feedback_pipeline',action='run-once')
    if (unit_property(worker,'User') or 'root')!=facts['service_user']:raise DeploymentError('Worker identity differs from original gateway')
    for prop in ('TimeoutStartUSec','RuntimeMaxUSec'):
        if duration(unit_property(worker,prop))<420:raise DeploymentError('Existing worker '+prop+' is shorter than 420s; no code or configuration changed')

def source_contract(facts):
    contracts=json.loads((HERE/'contracts.json').read_text(encoding='utf-8'));root=Path(facts['code_root'])
    if set(contracts.get('dependencies',{}))!=set(DEPS):raise DeploymentError('Unknown worker dependency inventory')
    for name,digest in contracts['dependencies'].items():
        if semantic(root/name)!=digest:raise DeploymentError('Existing worker dependency differs: '+name)
    actual=semantic(root/TARGET)
    if actual not in (contracts['before'],contracts['after']):raise DeploymentError('Unknown translation worker source; no files changed')
    return actual==contracts['after']

def safe_status(facts):
    # Pure read: no Accounts/PipelineStore constructors, no env or provider calls.
    source=Path(facts['pipeline_db']);path=physical(source.with_name(source.stem+'.display-zh.sqlite3'),exists=True)
    with closing(sqlite3.connect(path.as_uri()+'?mode=ro',uri=True)) as db:
        if db.execute('PRAGMA user_version').fetchone()[0]!=1:raise DeploymentError('Unsupported translation schema')
        row=db.execute("SELECT value_json FROM translation_meta WHERE key='budget'").fetchone();budget=json.loads(row[0]) if row else {}
        counts=dict(db.execute('SELECT state,COUNT(*) FROM translation_jobs GROUP BY state'))
    if set(budget)!={'approved_total','attempts_total'} or any(type(v) is not int or not 0<=v<=100 for v in budget.values()):raise DeploymentError('Unsupported existing translation budget')
    return dict(budget=budget,counts=counts)

def import_check(facts):
    # The payload module is imported against installed peers, without opening a DB.
    code=("import importlib.util,sqlite3,socket; "
          "sqlite3.connect=lambda *a,**k:(_ for _ in ()).throw(RuntimeError('database access during import')); "
          "socket.create_connection=lambda *a,**k:(_ for _ in ()).throw(RuntimeError('network access during import')); "
          "spec=importlib.util.spec_from_file_location('data_gateway.app_feedback_pipeline.translation_candidate',"+repr(str(HERE/TARGET))+"); "
          "module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module); "
          "assert callable(module.run_batch); print('batch-import-ok')")
    args=[facts['python'],'-B','-c',code]
    if facts['service_user']!='root':args=['runuser','-u',facts['service_user'],'-g',facts['service_group'],'--',*args]
    env={key:value for key,value in os.environ.items() if not key.startswith(('DATA_AGENT_GATEWAY_','ANALYTICS_','AI_ASSISTANT_','SOMNUS_')) and key not in ('PYTHONPATH','PYTHONHOME')};env['PYTHONDONTWRITEBYTECODE']='1'
    result=run(args,cwd=facts['code_root'],env=env,timeout=30)
    if result.stdout.strip()!='batch-import-ok':raise DeploymentError('Candidate import check failed')

def preflight(facts):
    integrity();worker_contract(facts);installed=source_contract(facts);import_check(facts)
    return dict(installed=installed,old=disk(Path(facts['code_root'])/TARGET),new=disk(HERE/TARGET),status=safe_status(facts))

def worker_running(facts):
    name=facts['worker_service'];state=unit_property(name,'ActiveState');sub=unit_property(name,'SubState')
    if state not in ('active','inactive','failed','activating','deactivating','reloading'):raise DeploymentError('Cannot verify current worker state')
    for prop in ('MainPID','ControlPID'):
        value=unit_property(name,prop)
        if not value.isdigit():raise DeploymentError('Cannot verify current worker PID')
        if int(value)>0:return True
    return state in ('activating','deactivating','reloading') or state=='active' and sub not in ('exited','dead','failed')

def wait_naturally(facts,active,*,timeout=360,_clock=time.monotonic,_sleep=time.sleep):
    try:
        if active:run(['systemctl','stop',facts['worker_timer']],timeout=15)
        deadline=_clock()+timeout;notice=0
        while worker_running(facts):
            now=_clock()
            if now>=deadline:raise DeploymentError('Current worker still processing; no source changed and timer restored')
            if now>=notice:
                print(json.dumps(dict(stage='waiting_for_current_worker',paid_request_will_not_be_killed=True)),flush=True);notice=now+15
            _sleep(min(1,deadline-now))
    except BaseException:
        if active:run(['systemctl','start',facts['worker_timer']],timeout=15)
        raise

def backup(facts,plan):
    root=physical(Path(facts['backup_root'])/('translation-batch-'+datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')))
    root.mkdir(parents=True,mode=0o700);os.chmod(root,0o700)
    target=physical(Path(facts['code_root'])/TARGET,exists=True);st=target.stat();shutil.copyfile(target,root/'translation.py');os.chmod(root/'translation.py',0o600)
    receipt=dict(release=RELEASE,code_root=facts['code_root'],old=plan['old'],new=plan['new'],mode=st.st_mode&0o777,state='backed_up')
    save_json(root/'receipt.json',receipt);return root,receipt

def apply(facts,plan):
    if plan['installed']:return dict(applied=True,already_applied=True,**safe_status(facts))
    active=unit_active(facts['worker_timer']);wait_naturally(facts,active)
    target=Path(facts['code_root'])/TARGET;written=False;saved=None;receipt=None
    try:
        if disk(target)!=plan['old']:raise DeploymentError('Worker source changed after preflight')
        worker_contract(facts);source_contract(facts)
        saved,receipt=backup(facts,plan)
        written=True;atomic_write(target,(HERE/TARGET).read_bytes(),mode=receipt['mode'])
        if disk(target)!=plan['new']:raise DeploymentError('Installed worker checksum mismatch')
        receipt['state']='installed';save_json(saved/'receipt.json',receipt)
    except BaseException:
        if written:
            try:current=disk(target)
            except (OSError,DeploymentError):current=None
            if current not in (plan['old'],plan['new']):
                receipt['state']='rollback_blocked_by_external_change';save_json(saved/'receipt.json',receipt)
                raise DeploymentError('External worker source modification preserved; automatic rollback refused; original timer restoration attempted') from None
            atomic_write(target,(saved/'translation.py').read_bytes(),mode=receipt['mode']);receipt['state']='code_restored';save_json(saved/'receipt.json',receipt)
        raise
    finally:
        if active:run(['systemctl','start',facts['worker_timer']],timeout=15)
    return dict(applied=True,backup=str(saved),gateway_restarted=False,queue_reenqueued=False,**safe_status(facts))

def rollback(facts,folder):
    folder=physical(folder,exists=True);receipt=json.loads(physical(folder/'receipt.json',exists=True).read_text())
    if receipt.get('release')!=RELEASE or receipt.get('code_root')!=facts['code_root'] or folder.parent!=physical(facts['backup_root']) or not folder.name.startswith('translation-batch-'):raise DeploymentError('Rollback belongs to another deployment')
    target=Path(facts['code_root'])/TARGET
    if disk(target) not in (receipt['old'],receipt['new']) or disk(folder/'translation.py')!=receipt['old']:raise DeploymentError('Later update or invalid backup prevents rollback')
    active=unit_active(facts['worker_timer']);wait_naturally(facts,active)
    try:
        if disk(target) not in (receipt['old'],receipt['new']):raise DeploymentError('Worker source changed while waiting')
        atomic_write(target,(folder/'translation.py').read_bytes(),mode=receipt['mode'])
    finally:
        if active:run(['systemctl','start',facts['worker_timer']],timeout=15)
    return dict(rolled_back=True,queue_and_paid_evidence_retained=True,**safe_status(facts))

def main(argv=None):
    parser=argparse.ArgumentParser(description=__doc__);group=parser.add_mutually_exclusive_group()
    group.add_argument('--apply',action='store_true');group.add_argument('--status',action='store_true');group.add_argument('--rollback',metavar='BACKUP');args=parser.parse_args(argv)
    if os.name!='posix' or os.geteuid()!=0:raise DeploymentError('Run with sudo on the existing Linux gateway')
    integrity();facts=discover_facts()
    if args.rollback:
        with deployment_lock():result=rollback(facts,Path(args.rollback))
    elif args.apply:
        with deployment_lock():result=apply(facts,preflight(facts))
    else:
        plan=preflight(facts);result=dict(installed=plan['installed'],worker_timer_active=unit_active(facts['worker_timer']),**plan['status'])
        if not args.status:result['check']=True
    print(json.dumps(result))

if __name__=='__main__':
    try:main()
    except KeyboardInterrupt:
        print(json.dumps(dict(state='interrupted',message='Inspect timer/status; retain backup receipt')));sys.exit(130)
    except Exception as error:
        message=str(error) if isinstance(error,DeploymentError) else 'Upgrade stopped; inspect safe status and backup receipt. Private output was not printed.'
        print(json.dumps(dict(check=False,state='failed',message=message)));sys.exit(1)
