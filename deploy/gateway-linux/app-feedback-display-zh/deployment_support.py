import argparse

import ast

from contextlib import closing, contextmanager

import datetime

import hashlib

import json

import os

from pathlib import Path, PurePosixPath

import re

import shutil

import sqlite3

import subprocess

import sys

import tempfile

import time
HERE=Path(__file__).resolve().parent
SERVICE='somnus-gateway.service'
WORKER='somnus-app-feedback-pipeline.service'
TIMER='somnus-app-feedback-pipeline.timer'
ENABLED='DATA_AGENT_GATEWAY_APP_FEEDBACK_PIPELINE_ENABLED'
DATABASE='DATA_AGENT_GATEWAY_APP_FEEDBACK_PIPELINE_DB'


class DeploymentError(ValueError):
    """Operator-safe message authored by this upgrade, never upstream content."""

def sha(path):return hashlib.sha256(Path(path).read_bytes()).hexdigest()

def physical(value,*,exists=False):
    p=Path(value)
    if not p.is_absolute() or any(ord(c)<32 for c in str(p)):raise DeploymentError('Absolute ordinary path required')
    for item in (p,*p.parents):
        if item.is_symlink():raise DeploymentError('Linked deployment paths require manual review')
    if exists and not p.exists():raise DeploymentError('Required deployment path is missing')
    return p

def run(args,**kw):return subprocess.run(args,check=True,capture_output=True,text=True,**kw)

def unit_property(name,prop):return run(['systemctl','show',name,'--property='+prop,'--value']).stdout.strip()

def unit_active(name):return subprocess.run(['systemctl','is-active',name],capture_output=True,text=True).stdout.strip()=='active'

def unit_enabled(name):return subprocess.run(['systemctl','is-enabled',name],capture_output=True,text=True).stdout.strip()=='enabled'

def env_values(path):
    result={}
    for line in path.read_text(encoding='utf-8-sig').splitlines():
        text=line.strip()
        if not text or text.startswith('#') or '=' not in text:continue
        key,value=text.split('=',1);key=key.removeprefix('export ').strip();value=value.strip()
        if len(value)>1 and value[0]==value[-1] and value[0] in ('"',"'"):value=value[1:-1]
        if key in result:raise DeploymentError('Duplicate private environment key; review configuration locally')
        result[key]=value
    return result

def selected_pipeline_database(facts,values):
    """Preserve the database actually selected by an existing managed install."""
    fallback=values.get(DATABASE,str(Path(facts['feedback_db']).parent/'app-feedback-pipeline.sqlite3'))
    settings=physical(Path(facts['env_file']).parent/'app-feedback-pipeline.conf')
    override=physical(Path(facts['unit_root'])/(facts['service']+'.d')/'app-feedback-pipeline.conf')
    if not settings.exists():
        if override.exists():raise DeploymentError('Installed pipeline EnvironmentFile is missing; refusing to guess a replacement database')
        return fallback
    physical(override,exists=True)
    expected='[Service]\nEnvironmentFile='+systemd_value(settings.as_posix())+'\n'
    if override.read_text(encoding='utf-8-sig').strip()!=expected.strip():raise DeploymentError('Existing pipeline configuration is not the reviewed managed EnvironmentFile')
    managed=env_values(settings)
    if set(managed)!={ENABLED,DATABASE} or managed[ENABLED] not in ('0','1') or not managed[DATABASE]:raise DeploymentError('Custom or incomplete pipeline settings require review; no empty replacement database will be created')
    for file in (settings,override):
        if os.name=='posix' and (file.stat().st_uid!=0 or file.stat().st_mode&0o022):raise DeploymentError('Managed pipeline configuration must remain root-owned and not group/world writable')
    selected=Path(managed[DATABASE])
    physical(selected,exists=True)
    if not selected.is_file():raise DeploymentError('Existing managed pipeline database is missing; refusing an empty replacement')
    return str(selected)

def discover_facts(overrides=None):
    base=Path('/opt/somnus-gateway')
    facts=dict(code_root=str(base/'app'),python=str(base/'venv/bin/python'),env_file='/etc/somnus-gateway/gateway.env',
               service=SERVICE,worker_service=WORKER,worker_timer=TIMER,backup_root=str(base/'backups'),nginx_site='/etc/nginx/sites-available/somnus-gateway',
               nginx_snippet='/etc/nginx/snippets/somnus-feedback-upstream.conf',unit_root='/etc/systemd/system')
    if overrides:
        extra=json.loads(Path(overrides).read_text())
        if set(extra)-set(facts):raise DeploymentError('Unknown deployment fact')
        facts.update(extra)
    if not re.fullmatch(r'[A-Za-z0-9_.@-]+\.service',facts['service']):raise DeploymentError('Invalid existing service name')
    if not re.fullmatch(r'[A-Za-z0-9_.@-]+\.service',facts['worker_service']) or not re.fullmatch(r'[A-Za-z0-9_.@-]+\.timer',facts['worker_timer']):raise DeploymentError('Invalid existing pipeline scheduler identity')
    for key in ('code_root','env_file','nginx_site','nginx_snippet'):physical(facts[key],exists=True)
    physical(facts['backup_root']);physical(facts['unit_root'],exists=True)
    python=Path(facts['python'])
    if not python.is_absolute() or not python.is_file() or not os.access(python,os.X_OK):raise DeploymentError('Existing venv interpreter is required')
    if unit_property(facts['service'],'WorkingDirectory')!=facts['code_root']:raise DeploymentError('Service working directory does not match confirmed code root')
    start=unit_property(facts['service'],'ExecStart')
    from unit_contract import python_config_command
    python_config_command(start,facts['python'],facts['env_file'],'data_gateway')
    if unit_property(facts['service'],'DynamicUser')=='yes':raise DeploymentError('Dynamic service identities require a reviewed deployment')
    user=unit_property(facts['service'],'User') or 'root';group=unit_property(facts['service'],'Group')
    if not group:
        import pwd,grp
        group=grp.getgrgid(pwd.getpwnam(user).pw_gid).gr_name
    if not re.fullmatch(r'[A-Za-z_][A-Za-z0-9_-]*',user) or not re.fullmatch(r'[A-Za-z_][A-Za-z0-9_-]*',group):raise DeploymentError('Unsupported existing service identity')
    facts.update(service_user=user,service_group=group)
    values=env_values(Path(facts['env_file']))
    for env,key in [('DATA_AGENT_GATEWAY_ACCOUNTS_DB','accounts_db'),('DATA_AGENT_GATEWAY_FEEDBACK_DB','feedback_db')]:
        value=values.get(env,'')
        if not value:raise DeploymentError('Existing account and legacy feedback database settings are required')
        p=Path(value)
        if not p.is_absolute():p=Path(facts['env_file']).parent/p
        facts[key]=str(physical(p,exists=True))
    db=selected_pipeline_database(facts,values)
    if not Path(db).is_absolute():raise DeploymentError('Pipeline database must be an absolute path')
    facts['pipeline_db']=str(physical(db));facts['state_root']=str(physical(Path(db).parent,exists=True))
    systemd_value(facts['pipeline_db'])
    if facts['pipeline_db'] in (facts['accounts_db'],facts['feedback_db']):raise DeploymentError('Pipeline requires a dedicated database')
    facts['handling_db']=derived_handling_database(facts)
    cert=Path(values.get('DATA_AGENT_GATEWAY_CERT','/etc/somnus-gateway/tls/server.crt'))
    if not cert.is_absolute():cert=Path(facts['env_file']).parent/cert
    facts['certificate']=str(physical(cert,exists=True))
    facts['port']=int(values.get('DATA_AGENT_GATEWAY_PORT','8443'))
    if not 1<=facts['port']<=65535:raise DeploymentError('Invalid existing gateway port')
    return facts

def systemd_value(value):
    if any(c in value for c in ('\n','\r','\x00','%','"','\\')):raise DeploymentError('Systemd value needs manual review')
    return '"'+value+'"' if ' ' in value else value

def derived_handling_database(facts):
    """Use the packaged server's single pure derivation, not a guessed filename."""
    code='import json; from data_gateway.app_feedback_pipeline.handling import handling_database_path; print(json.dumps({"path":str(handling_database_path('+repr(facts['pipeline_db'])+'))}))'
    args=[facts['python'],'-B','-c',code]
    if facts['service_user']!='root':args=['runuser','-u',facts['service_user'],'-g',facts['service_group'],'--',*args]
    packet=json.loads(run(args,cwd=facts['code_root'],env=child_env(facts),timeout=20).stdout)
    handling=physical(packet['path'])
    if handling.parent!=Path(facts['pipeline_db']).parent or str(handling) in (facts['pipeline_db'],facts['accounts_db'],facts['feedback_db']):raise DeploymentError('Human handling requires the dedicated adjacent database selected by the server')
    if handling.exists() and not handling.is_file():raise DeploymentError('Handling storage is not a regular file')
    return str(handling)

def atomic_write(path,data,*,mode=0o644):
    path=physical(path);path.parent.mkdir(parents=True,exist_ok=True)
    fd,temp=tempfile.mkstemp(prefix='.somnus-pipeline-',dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as stream:stream.write(data);stream.flush();os.fsync(stream.fileno())
        os.chmod(temp,mode)
        if path.exists():st=path.stat();os.chown(temp,st.st_uid,st.st_gid)
        os.replace(temp,path)
    finally:
        if os.path.exists(temp):os.unlink(temp)

def db_snapshot(source,target):
    with closing(sqlite3.connect(Path(source).as_uri()+'?mode=ro',uri=True)) as src:
        with closing(sqlite3.connect(target)) as dst:src.backup(dst)

def save_json(path,value):atomic_write(path,(json.dumps(value,indent=2)+'\n').encode(),mode=0o600)

def probe_http(facts,path):
    result=subprocess.run(['curl','--silent','--output','/dev/null','--write-out','%{http_code}','--cacert',facts['certificate'],
                           'https://localhost:'+str(facts['port'])+path],capture_output=True,text=True,timeout=8)
    return result.stdout.strip() if result.returncode==0 else None

@contextmanager
def deployment_lock():
    import fcntl
    with open('/run/somnus-gateway-upgrade.lock','a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        yield



def child_env(facts):
    value={key:val for key,val in os.environ.items() if not key.startswith(('DATA_AGENT_GATEWAY_','ANALYTICS_','AI_ASSISTANT_','SOMNUS_')) and key not in ('PYTHONPATH','PYTHONHOME')}
    value['PYTHONDONTWRITEBYTECODE']='1'
    value[ENABLED]='1';value[DATABASE]=facts['pipeline_db']
    return value
