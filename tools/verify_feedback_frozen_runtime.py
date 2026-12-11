"""Offline runtime registration check using code extracted from a frozen backend.

Runs in a dedicated process with synthetic state; no real profile or socket.
"""
import argparse
import importlib.abc
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import threading
from types import SimpleNamespace

ROOT=Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:sys.path.insert(0,str(ROOT))
from tools.update_feedback_mcp_formal import frozen_archive

class FrozenProject(importlib.abc.MetaPathFinder,importlib.abc.Loader):
    prefixes=('ai_assistant','server','agent_core','data_gateway','deep_analysis','mcp_connectors','plugins','app_version','storage_paths')
    def __init__(self,archive):self.archive=archive
    def find_spec(self,fullname,path=None,target=None):
        if fullname.split('.')[0] not in self.prefixes or fullname not in self.archive.toc:return None
        return importlib.util.spec_from_loader(fullname,self,is_package=self.archive.toc[fullname][0] in (1,3))
    def create_module(self,spec):return None
    def exec_module(self,module):
        name=module.__name__;kind=self.archive.toc[name][0]
        module.__file__=str(ROOT/((name.replace('.','/')+'/__init__.py') if kind==1 else name.replace('.','/')+'.py'))
        if kind==3:return
        exec(self.archive.extract(name),module.__dict__)

def verify(backend):
    archive=frozen_archive(Path(backend)/'SomnusBackend.exe');finder=FrozenProject(archive);sys.meta_path.insert(0,finder)
    from ai_assistant.dsh_next_runtime import DshNextRuntime
    from ai_assistant.feedback_mcp import SERVER_ID as DRAFT
    from ai_assistant.feedback_operation_mcp import SERVER_ID as OPERATIONS, QUERY, MINE
    from data_gateway.app_feedback_pipeline.operation_queries import filters
    from server.app_feedback_proxy import allowed_route
    assert DRAFT=='team-feedback' and OPERATIONS=='feedback-records'
    actor=dict(id='a'*32,username='synthetic',display_name='Synthetic',role='member',active=True)
    parsed=filters(dict(mine='true',handled_only='true'),actor)
    assert 'e.actor_id=?' in parsed[3] and actor['id'] in parsed[4]
    with tempfile.TemporaryDirectory() as temporary:
        service=SimpleNamespace(path=Path(temporary)/'assistant.sqlite3',lock=threading.RLock(),delegation_settings=lambda:dict(enabled=False,dsh_max_depth=0,dsh_max_active=1))
        runtime=DshNextRuntime(service);runtime._refresh_model=lambda host:None
        lease=runtime.open(None,(None,'synthetic',lambda:None,None))
        assert {row['id'] for row in lease['data_servers']}=={'database','text-to-sql',DRAFT,OPERATIONS}
        draft=runtime.host.servers[DRAFT]
        names={row['name'] for row in draft.dispatch(dict(jsonrpc='2.0',id=1,method='tools/list'))['result']['tools']}
        assert names=={'get_feedback_options','prepare_feedback_draft'}
        operations=runtime.host.servers[OPERATIONS]
        operations.feedback=SimpleNamespace(available=lambda:True,call=lambda name,args:dict(synthetic=True))
        assert {row['name'] for row in operations.tools()}=={QUERY,MINE}
        assert not operations.call(MINE,{})['isError']
        assert allowed_route('operation-records','GET') and not allowed_route('operation-records','POST')
        runtime.close(lease['id'])
    return dict(nativeServers=4,legacyDraftTools=2,operationTools=2,proxyReadOnly=True,operationDependencyClosureImported=True,sourceOfExecutedCode='frozen PYZ',networkUsed=False,userProfileUsed=False)

def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--backend',type=Path,required=True);args=parser.parse_args();print(json.dumps(verify(args.backend)))

if __name__=='__main__':main()
