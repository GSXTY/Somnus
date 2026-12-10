"""Install the feedback MCP source overlay only into an existing app-test.

A source-mode test launcher is required; no frozen production backend is rebuilt.
ASAR updates use the project's stage-next append-overlay layout and preserve all
unmodified packed data and unpacked records. No Node build dependency is needed.
"""
import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import shutil
import struct
import sys

HOST_FILES = ('dsh-next-host-adapter.mjs','acp-project.cjs','acp-dsh-web-model.cjs','acp-dsh-package-source.cjs')

def linked(path):
    info=Path(path).lstat()
    return Path(path).is_symlink() or bool(getattr(info,'st_file_attributes',0)&0x400)

def digest(path):
    with Path(path).open('rb') as stream:return hashlib.file_digest(stream,'sha256').hexdigest()

def header(path):
    with Path(path).open('rb') as stream:
        raw=stream.read(16)
        if len(raw)!=16:raise ValueError('Invalid ASAR header')
        size_size,header_size,payload_size,string_size=struct.unpack('<IIII',raw)
        if size_size!=4 or header_size<8 or header_size>64*1024*1024 or payload_size!=header_size-4 or string_size>payload_size-4:raise ValueError('Invalid ASAR pickle')
        body=stream.read(string_size)
    return json.loads(body),8+header_size

def records(tree,prefix=''):
    for name,value in tree.get('files',{}).items():
        path=prefix+name
        if 'files' in value:yield from records(value,path+'/')
        else:yield path,value

def extract(path,name):
    tree,start=header(path);entry=dict(records(tree))[name]
    if any(key in entry for key in ('unpacked','link','files')):raise ValueError('Unsupported ASAR overlay record')
    with Path(path).open('rb') as stream:
        stream.seek(start+int(entry['offset']));data=stream.read(entry['size'])
    if len(data)!=entry['size']:raise ValueError('Truncated ASAR entry')
    return data

def overlay(input_path,output_path,changes):
    tree,start=header(input_path);offset=Path(input_path).stat().st_size-start
    for name,contents in changes.items():
        parts=name.split('/');parent=tree
        for part in parts[:-1]:parent=parent['files'][part]
        previous=parent['files'][parts[-1]]
        if any(key in previous for key in ('unpacked','link','files')):raise ValueError('Unsupported ASAR overlay record')
        block_size=4*1024*1024
        integrity=dict(algorithm='SHA256',hash=hashlib.sha256(contents).hexdigest(),blockSize=block_size,blocks=[hashlib.sha256(contents[pos:pos+block_size]).hexdigest() for pos in range(0,len(contents),block_size)])
        parent['files'][parts[-1]]=dict(previous,size=len(contents),offset=str(offset),integrity=integrity)
        offset+=len(contents)
    data=json.dumps(tree,ensure_ascii=False,separators=(',',':')).encode('utf-8')
    payload=struct.pack('<I',len(data))+data
    payload+=b'\0'*((-len(payload))%4)
    pickle=struct.pack('<I',len(payload))+payload
    with Path(output_path).open('xb') as target,Path(input_path).open('rb') as source:
        target.write(struct.pack('<II',4,len(pickle)));target.write(pickle)
        source.seek(start);shutil.copyfileobj(source,target)
        for contents in changes.values():target.write(contents)
    for name,contents in changes.items():
        if extract(output_path,name)!=contents:raise ValueError('ASAR overlay verification failed')

def validate(source,project,storage):
    source,project,storage=map(lambda p:Path(p).resolve(),(source,project,storage))
    target=project/'app-test';resources=target/'resources'
    if not (target/'Somnus.exe').is_file() or not (resources/'app.asar').is_file():raise ValueError('An existing physical app-test is required')
    for path in (target,resources,resources/'somnus',resources/'app.asar',target/'Somnus.exe',*target.glob('*.cmd')):
        if linked(path):raise ValueError('Test resource must not be linked: '+str(path))
    if storage==project or project in storage.parents:raise ValueError('Backup storage must be outside the project')
    for name in HOST_FILES:
        if not (source/'electron'/name).is_file() or not (resources/'somnus'/name).is_file():raise ValueError('Missing Host resource: '+name)
        if linked(resources/'somnus'/name):raise ValueError('Host resource must not be linked: '+name)
    tree,_=header(resources/'app.asar')
    names=[name for name,row in records(tree) if name.endswith('/somnus-host-adapter.mjs')]
    if len(names)!=1:raise ValueError('Expected exactly one packed native Host adapter')
    return target,resources,names[0]

def prepare(source,project,storage):
    source,project,storage=map(lambda p:Path(p).resolve(),(source,project,storage))
    target,resources,adapter=validate(source,project,storage)
    stamp=datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    work=storage/('feedback-test-'+stamp);work.mkdir(parents=True)
    archive=work/'app.asar.pending'
    overlay(resources/'app.asar',archive,{adapter:(source/'electron/dsh-next-host-adapter.mjs').read_bytes()})
    source_target=resources/'feedback-mcp-source'
    source_pending=resources/('feedback-mcp-source-pending-'+stamp)
    # Only tracked source export content is expected here; never follow dependency/data junctions.
    def ignore(directory,names):
        return [name for name in names if name in {'.git','.venv','node_modules','data','app','app-test','__pycache__','vendor','probe'} or linked(Path(directory)/name)]
    shutil.copytree(source,source_pending,ignore=ignore)
    packaged_web=resources/'backend/_internal/page_design/web'
    if not (packaged_web/'index.html').is_file() or linked(packaged_web):raise ValueError('Existing test frontend assets are unavailable')
    shutil.copytree(packaged_web,source_pending/'page_design/web',dirs_exist_ok=True,ignore=ignore)
    return target,resources,work,archive,source_pending,source_target,adapter

def install(source,project,storage,python):
    target,resources,work,archive,pending,destination,adapter=prepare(source,project,storage)
    source=Path(source).resolve();original_archive=digest(resources/'app.asar')
    backup=work/'backup';backup.mkdir()
    tracked=[resources/'app.asar']+[resources/'somnus'/name for name in HOST_FILES]+list(target.glob('*.cmd'))
    for path in tracked:
        relative=path.relative_to(target);saved=backup/relative;saved.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(path,saved)
    source_previous=resources/('feedback-mcp-source-previous-'+work.name)
    moved=False
    try:
        if destination.exists():destination.rename(source_previous);moved=True
        pending.rename(destination)
        local_archive=resources/('.feedback-operation-'+work.name+'.asar.pending')
        shutil.copy2(archive,local_archive)
        if digest(local_archive)!=digest(archive):raise ValueError('Staged ASAR checksum mismatch')
        local_archive.replace(resources/'app.asar')
        for name in HOST_FILES:shutil.copy2(source/'electron'/name,resources/'somnus'/name)
        profile=target/'feedback-mcp-test-profile'
        profile.mkdir(exist_ok=True)
        if linked(profile):raise ValueError('Test profile must not be linked')
        marker=profile/'local-source-profile.json'
        binding=dict(version=1,purpose='somnus-local-source-testing',sourceRoot=str(destination.resolve()),python=str(Path(python).resolve()))
        if marker.exists():
            if linked(marker) or json.loads(marker.read_text(encoding='utf-8'))!=binding:raise ValueError('Existing test profile has a different source binding')
        elif any(profile.iterdir()):raise ValueError('Existing unbound profile must be preserved')
        else:marker.write_text(json.dumps(binding),encoding='utf-8')
        launchers=list(target.glob('*.cmd'))
        if not launchers:raise ValueError('Missing test launcher')
        # Both existing test shortcuts now use the same isolated test source and profile.
        script='\r\n'.join(('@echo off','chcp 65001 >nul','setlocal','set "SOMNUS_BACKEND_PORT=8766"','set "SOMNUS_LOCAL_SOURCE_ROOT=%~dp0resources\\feedback-mcp-source"','set "SOMNUS_LOCAL_PYTHON='+str(Path(python).resolve())+'"','set "SOMNUS_LOCAL_PROFILE=%~dp0feedback-mcp-test-profile"','start "" "%~dp0Somnus.exe" --somnus-local-source --user-data-dir="%~dp0feedback-mcp-test-profile"','endlocal',''))
        for launcher in launchers:launcher.write_bytes(script.encode('utf-8'))
        receipt=dict(schema_version=1,updated_at=datetime.now(timezone.utc).isoformat(),mode='isolated-source-test',production_updated=False,source_root=str(destination),backup=str(backup),archive_before=original_archive,archive_after=digest(resources/'app.asar'),adapter_entry=adapter,files={name:digest(resources/'somnus'/name) for name in HOST_FILES},frozen_backend_rebuilt=False,test_profile=str(profile),requires_test_login=True,launch_via='app-test test .cmd shortcut')
        (resources/'feedback-operation-mcp-receipt.json').write_text(json.dumps(receipt,indent=2),encoding='utf-8')
        if moved:
            # Move the prior test source into the explicitly chosen external backup.
            if not source_previous.resolve().is_relative_to(resources.resolve()):raise ValueError('Unsafe source backup path')
            shutil.move(str(source_previous),str(backup/'feedback-mcp-source'))
        return receipt
    except BaseException:
        for path in tracked:shutil.copy2(backup/path.relative_to(target),path)
        if moved:
            # Preserve the failed source copy for inspection instead of deleting user files.
            if destination.exists():destination.rename(resources/('feedback-mcp-source-failed-'+work.name))
            source_previous.rename(destination)
        raise

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source',type=Path,required=True);parser.add_argument('--project',type=Path,required=True);parser.add_argument('--storage',type=Path,required=True);parser.add_argument('--python',type=Path,default=Path(sys.executable));parser.add_argument('--apply',action='store_true')
    args=parser.parse_args()
    if not args.apply:
        if not args.python.is_file():raise ValueError('Python is missing')
        validate(args.source,args.project,args.storage)
        print(json.dumps(dict(check=True,source=str(args.source),target=str(args.project/'app-test'),production_updated=False)))
    else:print(json.dumps(install(args.source,args.project,args.storage,args.python),indent=2))

if __name__=='__main__':main()
