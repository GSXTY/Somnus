"""Operate installed zh3 translation queue; no installation and no direct model calls."""
import argparse
import ast
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
from deployment_support import DeploymentError,discover_facts,deployment_lock,physical,run,unit_active,child_env
from source_patch import fingerprint
HERE=Path(__file__).resolve().parent
FILES={'runner.py','batch.py','source_patch.py','deployment_support.py','unit_contract.py','test_batch.py','README.md','contracts.json'}
RELEASE='translation-backfill-current-20261211-v1'

def package_integrity():
    value=json.loads((HERE/'manifest.json').read_text(encoding='utf-8'))
    if value.get('release')!=RELEASE or set(value.get('files',{}))!=FILES:raise DeploymentError('Unexpected current-inventory batch package')
    for name,digest in value['files'].items():
        path=physical(HERE/name,exists=True)
        if hashlib.sha256(path.read_bytes()).hexdigest()!=digest:raise DeploymentError('Batch package checksum mismatch')
    return value

def runtime_contract(app):
    contracts=json.loads((HERE/'contracts.json').read_text(encoding='utf-8'))
    for name,expected in contracts.items():
        if name not in {'data_gateway/app_feedback_pipeline/translation_store.py','data_gateway/app_feedback_pipeline/translation.py','data_gateway/app_feedback_pipeline/__main__.py','data_gateway/app_feedback_pipeline/service.py'}:raise DeploymentError('Unknown runtime dependency contract')
        tree=ast.parse(physical(Path(app)/name,exists=True).read_text(encoding='utf-8-sig'))
        if name.endswith('/service.py'):
            matches=[node for node in tree.body if isinstance(node,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='CURRENT_SQL' for t in node.targets)]
            if len(matches)!=1:raise DeploymentError('Current analysis projection contract is unavailable')
            tree=matches[0]
        if hashlib.sha256(fingerprint(tree).encode()).hexdigest()!=expected:raise DeploymentError('Installed zh3 dependency differs: '+name)

def invoke(action,facts,snapshot):
    args=[facts['python'],'-B',str(HERE/'runner.py'),'--worker',action,'--app-dir',facts['code_root'],'--database',facts['pipeline_db'],'--snapshot',str(snapshot)]
    if facts['service_user']!='root':args=['runuser','-u',facts['service_user'],'-g',facts['service_group'],'--',*args]
    result=run(args,cwd=facts['code_root'],env=child_env(facts),timeout=180)
    try:value=json.loads(result.stdout)
    except (ValueError,TypeError):raise DeploymentError('Batch worker returned an invalid safe status') from None
    if not isinstance(value,dict):raise DeploymentError('Batch worker returned an invalid safe status')
    return value

def main(argv=None):
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action',nargs='?',choices=('plan','apply','status'),default='plan')
    parser.add_argument('--worker',action='store_true',help=argparse.SUPPRESS)
    parser.add_argument('--app-dir',help=argparse.SUPPRESS);parser.add_argument('--database',help=argparse.SUPPRESS);parser.add_argument('--snapshot',help=argparse.SUPPRESS)
    args=parser.parse_args(argv);package_integrity()
    if args.worker:
        if not args.app_dir or not args.database or not args.snapshot:raise DeploymentError('Missing managed worker paths')
        runtime_contract(args.app_dir);sys.path.insert(0,args.app_dir)
        import batch
        result=batch.apply(Path(args.database),Path(args.snapshot)) if args.action=='apply' else batch.status(Path(args.database),Path(args.snapshot)) if args.action=='status' else batch.plan(Path(args.database))
    else:
        if os.name!='posix' or os.geteuid()!=0:raise DeploymentError('Run with sudo on the existing Linux gateway')
        facts=discover_facts();snapshot=Path(facts['state_root'])/'translation-backfill-current-20261211.json'
        timer_active=unit_active(facts['worker_timer'])
        if args.action=='apply' and not timer_active:raise DeploymentError('Existing minute timer is not active; no batch was queued')
        if args.action=='apply':
            with deployment_lock():result=invoke(args.action,facts,snapshot)
        else:result=invoke(args.action,facts,snapshot)
        result.update(worker_timer_active=timer_active,server_configuration_changed=False,model_credentials_exported=False)
    print(json.dumps(result,ensure_ascii=True))

if __name__=='__main__':
    try:main()
    except Exception as error:
        from batch import BatchError
        message=str(error) if isinstance(error,(DeploymentError,BatchError)) else 'Batch operation stopped; existing data and provider details were not printed'
        print(json.dumps(dict(state='stopped',message=message)));sys.exit(1)
