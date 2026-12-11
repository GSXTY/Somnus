"""Closed parsers for systemctl show values; no shell evaluation or secret output."""
import re
from pathlib import PurePosixPath

from deployment_support import DeploymentError


class ContractError(DeploymentError):
    def __init__(self,message,diagnostics):
        super().__init__(message);self.diagnostics=dict(diagnostics)


def words(text):
    """A bounded subset of systemd quoting/C escapes, rejecting ambiguity."""
    if not isinstance(text,str) or len(text)>32768 or any(ord(char)<32 and char not in ' ' for char in text):
        raise DeploymentError('Unsupported service argument serialization')
    output=[];token=[];quote=None;active=False;index=0
    while index<len(text):
        char=text[index]
        if char=='\\':
            index+=1
            if index>=len(text):raise DeploymentError('Incomplete service argument escape')
            escape=text[index]
            if escape in ('\\','"',"'"):
                token.append(escape)
            elif escape=='s':token.append(' ')
            elif escape in ('x','u','U'):
                length={'x':2,'u':4,'U':8}[escape];digits=text[index+1:index+1+length]
                if len(digits)!=length or not re.fullmatch(r'[0-9a-fA-F]+',digits):
                    raise DeploymentError('Unknown service argument escape')
                point=int(digits,16)
                if point<32 or point==127 or point>0x10ffff or 0xd800<=point<=0xdfff or escape=='x' and point>=128:
                    raise DeploymentError('Unsupported service argument escape')
                token.append(chr(point));index+=length
            else:raise DeploymentError('Unknown service argument escape')
            active=True
        elif quote:
            if char==quote:quote=None
            else:token.append(char)
            active=True
        elif char in ('"',"'"):
            quote=char;active=True
        elif char==' ':
            if active:output.append(''.join(token));token=[];active=False
        else:
            token.append(char);active=True
        index+=1
    if quote:raise DeploymentError('Unterminated service argument quote')
    if active:output.append(''.join(token))
    return output


def one_word(text):
    value=words(text.strip())
    if len(value)!=1 or not value[0] or any(char in value[0] for char in ('\x00','\n','\r','$','%')):
        raise DeploymentError('Ambiguous service path or argument')
    return value[0]


def structured_command(text):
    if not isinstance(text,str) or len(text)>65536:
        raise DeploymentError('Unsupported installed service command')
    text=text.strip()
    if not text.startswith('{') or not text.endswith('}'):
        raise DeploymentError('Expected one structured installed service command')
    parts=[];start=1;quote=None;escape=False
    for index,char in enumerate(text[1:-1],1):
        if escape:escape=False;continue
        if char=='\\':escape=True;continue
        if quote:
            if char==quote:quote=None
        elif char in ('"',"'"):quote=char
        elif char in ('{','}'):
            raise DeploymentError('Multiple or ambiguous installed service commands')
        elif char==';':parts.append(text[start:index].strip());start=index+1
    if quote or escape:raise DeploymentError('Malformed installed service command')
    parts.append(text[start:-1].strip())
    if parts and not parts[-1]:parts.pop()
    values={};allowed={'path','argv[]','ignore_errors','start_time','stop_time','pid','code','status'}
    for part in parts:
        if not part or '=' not in part:raise DeploymentError('Malformed installed service command')
        name,value=part.split('=',1);name=name.strip();value=value.strip()
        if name not in allowed or name in values:raise DeploymentError('Unknown installed service command field')
        values[name]=value
    if not {'path','argv[]'}<=set(values) or values.get('ignore_errors','no') not in ('yes','no'):
        raise DeploymentError('Incomplete installed service command')
    executable=one_word(values['path']);argv=words(values['argv[]'])
    if not argv or argv[0]!=executable or not PurePosixPath(executable).is_absolute():
        raise DeploymentError('Installed executable and argv do not agree')
    return executable,argv


def environment_files(text):
    """Parse exact `(ignore_errors=yes/no)` entries, never substring membership."""
    if not isinstance(text,str) or len(text)>32768 or any(ord(char)<32 for char in text):
        raise DeploymentError('Unsupported EnvironmentFiles serialization')
    rest=text.strip();output=[]
    while rest:
        quote=None;escape=False;found=None
        for index,char in enumerate(rest):
            if escape:escape=False;continue
            if char=='\\':escape=True;continue
            if quote:
                if char==quote:quote=None
            elif char in ('"',"'"):quote=char
            elif rest.startswith('(ignore_errors=',index) and index>0 and rest[index-1]==' ':
                found=index;break
        if found is None:raise DeploymentError('Unknown EnvironmentFiles entry')
        match=re.match(r'\(ignore_errors=(yes|no)\)(?: |$)',rest[found:])
        if not match:raise DeploymentError('Unknown EnvironmentFiles optional flag')
        path=one_word(rest[:found].strip())
        if not PurePosixPath(path).is_absolute() or path in [entry[0] for entry in output]:
            raise DeploymentError('Unknown or duplicate EnvironmentFiles path')
        output.append((path,match.group(1)=='yes'))
        rest=rest[found+match.end():].strip()
    return output


def python_config_command(text,python,config,module,action=None):
    diagnostics=dict(single_command=False,expected_python=False,expected_module=False,single_config=False,expected_config=False)
    try:executable,argv=structured_command(text)
    except DeploymentError as error:raise ContractError(str(error),diagnostics) from None
    diagnostics['single_command']=True
    allowed={python,str(PurePosixPath(python).with_name('python3'))}
    if executable not in allowed:raise ContractError('Service does not use the confirmed interpreter',diagnostics)
    diagnostics['expected_python']=True
    offset=1
    if argv[offset:offset+1]==['-B']:offset+=1
    if argv[offset:offset+2]!=['-m',module]:
        raise ContractError('Installed service module or Python arguments differ',diagnostics)
    diagnostics['expected_module']=True
    tail=argv[offset+2:];configs=[];actions=[];index=0
    while index<len(tail):
        token=tail[index]
        if token=='--config':
            index+=1
            if index>=len(tail) or not tail[index] or tail[index].startswith('-'):
                raise ContractError('Installed service config argument is missing',diagnostics)
            configs.append(tail[index])
        elif token.startswith('--config='):
            value=token.partition('=')[2]
            if not value:raise ContractError('Installed service config argument is empty',diagnostics)
            configs.append(value)
        elif token in ('serve','run-once'):actions.append(token)
        else:raise ContractError('Unknown installed service arguments',diagnostics)
        index+=1
    diagnostics['single_config']=len(configs)==1
    if configs!=[config] or not PurePosixPath(config).is_absolute():
        raise ContractError('Installed service config does not match the confirmed private file',diagnostics)
    diagnostics['expected_config']=True
    expected=['run-once'] if action=='run-once' else ['serve']
    if actions!=expected and not (action is None and actions==[]):
        raise ContractError('Installed service action is not the confirmed serving action',diagnostics)
    return diagnostics


def gateway_config_source(command,environment,python,config):
    # The supported gateway CLI requires --config, even when systemd also loads it.
    # Always validate it first: an EnvironmentFiles entry cannot hide a conflict.
    diagnostics=python_config_command(command,python,config,'data_gateway')
    try:entries=environment_files(environment)
    except DeploymentError as error:
        raise ContractError(str(error),dict(diagnostics,environment_files_parsed=False)) from None
    return 'environment_file' if any(path==config for path,_optional in entries) else 'cli_config'
