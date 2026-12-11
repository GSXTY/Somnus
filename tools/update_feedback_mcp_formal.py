"""Build a compatible frozen backend without discarding deployed runtime patches.

The existing formal package is the runtime baseline. Old PYZ entries are kept;
only operation MCP additions, one AssistantService method and the proxy route
allowlist are changed. No source-mode launch or user-profile mutation is used.
"""
import argparse
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import types

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path: sys.path.insert(0,str(ROOT))
METHOD = 'AssistantService.start_company_web_runtime'
PROXY_ROOTS = frozenset(('overview','items','service-status','assignees'))
HOST_FILES = ('dsh-next-host-adapter.mjs','acp-project.cjs','acp-dsh-web-model.cjs','acp-dsh-package-source.cjs')

def sha(path):
    with Path(path).open('rb') as stream:return hashlib.file_digest(stream,'sha256').hexdigest()

def frozen_archive(executable):
    from PyInstaller.archive.readers import CArchiveReader
    archive=CArchiveReader(str(executable));name=next(name for name in archive.toc if name.endswith('.pyz'))
    if archive.extract(name)[4:8]!=importlib.util.MAGIC_NUMBER:raise ValueError('The deployed backend Python bytecode version differs')
    return archive.open_embedded_archive(name)

def find(code,qualname):
    if code.co_qualname==qualname:return code
    for item in code.co_consts:
        if isinstance(item,types.CodeType):
            result=find(item,qualname)
            if result is not None:return result
    return None

def replace_method(code,qualname,replacement):
    if code.co_qualname==qualname:
        if code.co_argcount!=replacement.co_argcount or code.co_freevars!=replacement.co_freevars:raise ValueError('Method interface changed')
        return replacement
    return code.replace(co_consts=tuple(replace_method(value,qualname,replacement) if isinstance(value,types.CodeType) else value for value in code.co_consts))

def extend_proxy(code):
    matches=sum(isinstance(value,frozenset) and value==PROXY_ROOTS for value in code.co_consts)
    if matches!=1:raise ValueError('The deployed App proxy route allowlist changed')
    return code.replace(co_consts=tuple(value|{'operation-records'} if isinstance(value,frozenset) and value==PROXY_ROOTS else value for value in code.co_consts))

def preserve_analysis(analysis,original,source):
    from PyInstaller.config import CONF
    old=frozen_archive(Path(original)/'SomnusBackend.exe')
    cache=CONF['code_cache'].setdefault(id(analysis.pure),{})
    source=Path(source)
    # Keep the reviewed method body while preserving every unrelated old method.
    new_service=cache['ai_assistant.service']
    replacement=find(new_service,METHOD)
    if replacement is None:raise ValueError('Reviewed company runtime method is unavailable')
    updates={'ai_assistant.service':replace_method(old.extract('ai_assistant.service'),METHOD,replacement),
             'ai_assistant.web_data_mcp':cache['ai_assistant.web_data_mcp'],
             'server.app_feedback_proxy':extend_proxy(old.extract('server.app_feedback_proxy'))}
    # Existing team-feedback has this historical module name. Never overwrite it.
    if 'ai_assistant.feedback_operation_mcp' not in cache:raise ValueError('Operation MCP was not analyzed')
    entries={entry[0]:entry for entry in analysis.pure}
    for name,(kind,offset,length) in old.toc.items():
        if name in updates:cache[name]=updates[name]
        elif kind!=3:cache[name]=old.extract(name)
        if name not in entries:
            path=None if kind==3 else str(source/'preserved-runtime'/name.replace('.','/')/('__init__.py' if kind==1 else '__module__.py'))
            entry=(name,path,'PYMODULE');analysis.pure.append(entry);entries[name]=entry
    # New modules and their analyzed dependency closure remain in the collection.
    for name,code in updates.items():cache[name]=code


def build(original,storage):
    original,storage=Path(original).resolve(),Path(storage).resolve()
    if storage==ROOT or ROOT in storage.parents:raise ValueError('Build storage must be outside the source tree')
    frozen_archive(original/'SomnusBackend.exe')
    specdir=storage/'spec';specdir.mkdir(parents=True,exist_ok=True)
    spec=specdir/'electron_backend.spec'
    entry='from tools.update_feedback_mcp_formal import preserve_analysis\npreserve_analysis(analysis, '+repr(str(original))+', '+repr(str(ROOT))+')\n'
    original_spec=(ROOT/'desktop/electron_backend.spec').read_text(encoding='utf-8')
    if original_spec.count('exe = EXE(')!=1:raise ValueError('The complete freeze spec changed')
    body=original_spec.replace('exe = EXE(',entry+'exe = EXE(')
    wrapper='SPECPATH = '+repr(str(ROOT/'desktop'))+'\n'+body
    spec.write_text(wrapper,encoding='utf-8')
    env=dict(os.environ,PYTHONDONTWRITEBYTECODE='1',PYINSTALLER_CONFIG_DIR=str(storage/'pyinstaller-cache'))
    subprocess.run([sys.executable,'-B','-m','PyInstaller','--noconfirm','--distpath',str(storage/'backend'),'--workpath',str(storage/'work'),str(spec)],cwd=ROOT,env=env,check=True)
    return finish(original,storage)

def finish(original,storage):
    original,storage=Path(original).resolve(),Path(storage).resolve()
    frozen=storage/'backend/SomnusBackend'
    verify(original,frozen)
    target=storage/'runtime/SomnusBackend'
    if target.exists():raise ValueError('Keep the existing prepared runtime and choose new storage')
    shutil.copytree(original,target)
    shutil.copy2(frozen/'SomnusBackend.exe',target/'SomnusBackend.exe')
    verification=verify(original,target)
    # The entire old dependency body, public resources and any local settings survive.
    for file in (original/'_internal').rglob('*'):
        if file.is_file() and sha(file)!=sha(target/'_internal'/file.relative_to(original/'_internal')):raise ValueError('A dependency body file changed')
    (target/'somnus-backend-build.json').write_text(json.dumps(dict(schemaVersion=1,producer='Somnus compatible PyInstaller',sourceVersion=__import__('app_version').APP_VERSION,reviewedHead='f55dcb27397c6436b6664b8c6f1fec807e768bc0',runtimeBaselineSha256=sha(original/'SomnusBackend.exe'),sourceModeRequired=False,verification=verification,dependencyBody='existing formal backend unchanged'),indent=2),encoding='utf-8')
    return target

def verify(original,target):
    old=frozen_archive(Path(original)/'SomnusBackend.exe');new=frozen_archive(Path(target)/'SomnusBackend.exe')
    preserved=0
    for name,(kind,offset,length) in old.toc.items():
        if name in {'ai_assistant.service','ai_assistant.web_data_mcp','server.app_feedback_proxy'} or kind==3:continue
        if old.extract(name)!=new.extract(name):raise ValueError('An unrelated frozen module changed: '+name)
        preserved+=1
    old_service=old.extract('ai_assistant.service');new_service=new.extract('ai_assistant.service')
    desired=compile((ROOT/'ai_assistant/service.py').read_bytes(),new_service.co_filename,'exec',dont_inherit=True,optimize=0)
    expected=replace_method(old_service,METHOD,find(desired,METHOD))
    if expected!=new_service:raise ValueError('Unexpected AssistantService changes')
    if extend_proxy(old.extract('server.app_feedback_proxy'))!=new.extract('server.app_feedback_proxy'):raise ValueError('Unexpected proxy changes')
    for name in ('ai_assistant.feedback_operation_mcp','ai_assistant.web_data_mcp'):
        code=new.extract(name);source=ROOT/(name.replace('.','/')+'.py')
        if code!=compile(source.read_bytes(),code.co_filename,'exec',dont_inherit=True,optimize=0):raise ValueError('Reviewed module differs: '+name)
    if find(new.extract('ai_assistant.feedback_mcp'),'FeedbackMcp') is None:raise ValueError('The legacy team feedback MCP was lost')
    return dict(preservedModules=preserved,updatedExistingModules=['ai_assistant.service:company runtime method only','ai_assistant.web_data_mcp','server.app_feedback_proxy:allowlist only'],operationMcpModule='ai_assistant.feedback_operation_mcp',legacyDraftMcpPreserved=True,pythonMagic=importlib.util.MAGIC_NUMBER.hex())

def linked(path):
    info=Path(path).lstat()
    return Path(path).is_symlink() or bool(getattr(info,'st_file_attributes',0)&0x400)

def tree_hashes(root):
    output={}
    for folder,dirs,files in os.walk(root,followlinks=False):
        for name in dirs+files:
            if linked(Path(folder)/name):raise ValueError('Runtime resources must not contain links')
        for name in files:
            path=Path(folder)/name;output[path.relative_to(root).as_posix()]=sha(path)
    return output

def deploy(project,prepared,storage):
    from tools.update_feedback_mcp_test import overlay, extract
    project,prepared,storage=map(lambda p:Path(p).resolve(),(project,prepared,storage))
    app=project/'app';resources=app/'resources';original=resources/'backend'
    for path in (app,resources,original,resources/'somnus',resources/'app.asar',app/'Somnus.exe'):
        if linked(path):raise ValueError('Formal installation must not be linked')
    if storage==project or project in storage.parents:raise ValueError('Backup storage must be outside the project')
    # Do not terminate or close any user process.
    import psutil
    for process in psutil.process_iter(['name','exe']):
        if (process.info.get('name') or '').lower() in ('somnus.exe','somnusbackend.exe'):
            executable=process.info.get('exe')
            if executable and Path(executable).resolve().is_relative_to(app):raise ValueError('Exit formal Somnus including its tray process before updating')
    compatibility=verify(original,prepared)
    old_hashes=tree_hashes(original);new_hashes=tree_hashes(prepared)
    for name,value in old_hashes.items():
        if name not in ('SomnusBackend.exe','somnus-backend-build.json') and new_hashes.get(name)!=value:raise ValueError('The dependency body or local settings changed')
    stamp=datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ');backup=storage/'backups'/('formal-feedback-'+stamp);backup.mkdir(parents=True)
    shutil.copytree(original,backup/'backend')
    if tree_hashes(backup/'backend')!=old_hashes:raise ValueError('Backup verification failed')
    shutil.copy2(resources/'app.asar',backup/'app.asar')
    for name in HOST_FILES:
        destination=resources/'somnus'/name
        if linked(destination):raise ValueError('Host resource must not be linked')
        shutil.copy2(destination,backup/name)
    before_archive=sha(resources/'app.asar');shell_sha=sha(app/'Somnus.exe')
    pending=resources/('.backend-feedback-pending-'+stamp);previous=resources/('.backend-feedback-previous-'+stamp)
    shutil.copytree(prepared,pending)
    if tree_hashes(pending)!=new_hashes:raise ValueError('Staged backend checksum mismatch')
    adapter='dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/somnus-host-adapter.mjs'
    pending_archive=resources/('.feedback-operation-'+stamp+'.asar.pending')
    overlay(resources/'app.asar',pending_archive,{adapter:(ROOT/'electron/dsh-next-host-adapter.mjs').read_bytes()})
    moved=False
    try:
        original.rename(previous);moved=True;pending.rename(original)
        pending_archive.replace(resources/'app.asar')
        for name in HOST_FILES:shutil.copy2(ROOT/'electron'/name,resources/'somnus'/name)
        if tree_hashes(original)!=new_hashes:raise ValueError('Installed backend checksum mismatch')
        if extract(resources/'app.asar',adapter)!=(ROOT/'electron/dsh-next-host-adapter.mjs').read_bytes():raise ValueError('Installed native adapter checksum mismatch')
        for name in HOST_FILES:
            if sha(resources/'somnus'/name)!=sha(ROOT/'electron'/name):raise ValueError('Installed Host resource differs')
        if sha(app/'Somnus.exe')!=shell_sha:raise ValueError('Desktop shell changed unexpectedly')
        receipt=dict(schema_version=1,updated_at=datetime.now(timezone.utc).isoformat(),kind='formal-frozen-feedback-operation-mcp',formal_app=str(app),backup=str(backup),source_mode=False,temporary_source_required=False,profiles_modified=False,server_upgrade='user confirmed; not independently checked online',source_review='PR20 plus fix/feedback-mcp-formal-compat-20261210',compatibility=compatibility,backend_before=old_hashes['SomnusBackend.exe'],backend_after=sha(original/'SomnusBackend.exe'),archive_before=before_archive,archive_after=sha(resources/'app.asar'),shell_sha256=shell_sha,host_files={name:sha(resources/'somnus'/name) for name in HOST_FILES},backend_files=len(new_hashes),managed_probe='old/new managed probe both exit1 no ready; live startup not verified')
        (resources/'feedback-operation-mcp-formal-receipt.json').write_text(json.dumps(receipt,indent=2),encoding='utf-8')
    except BaseException:
        if moved:
            if original.exists():original.rename(resources/('.backend-feedback-failed-'+stamp))
            previous.rename(original)
        shutil.copy2(backup/'app.asar',resources/'app.asar')
        for name in HOST_FILES:shutil.copy2(backup/name,resources/'somnus'/name)
        raise
    # A fully verified external backup exists; remove only our known same-volume swap directory.
    if previous.resolve().is_relative_to(resources.resolve()) and previous.name=='.backend-feedback-previous-'+stamp:
        try:tree_hashes(previous);shutil.rmtree(previous)
        except OSError:receipt['previous_runtime_cleanup_pending']=str(previous)
    return receipt

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--original-backend',type=Path);parser.add_argument('--storage',type=Path,required=True);parser.add_argument('--reuse-frozen',action='store_true',help='Reuse only a completed frozen executable that passes every compatibility check')
    parser.add_argument('--deploy',action='store_true');parser.add_argument('--project',type=Path);parser.add_argument('--prepared',type=Path)
    args=parser.parse_args()
    if args.deploy:
        if not args.project or not args.prepared:parser.error('--deploy needs --project and --prepared')
        print(json.dumps(deploy(args.project,args.prepared,args.storage),indent=2))
    else:
        if not args.original_backend:parser.error('--original-backend is required for a build')
        print((finish if args.reuse_frozen else build)(args.original_backend,args.storage))

if __name__=='__main__':main()
