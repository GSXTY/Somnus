import base64
import io
import json
import ssl
import tempfile
import threading
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from urllib.error import HTTPError,URLError

from starlette.requests import Request

from ai_assistant import external_tools
from ai_assistant.web_data_mcp import WebDataMcp,available_data_mcp_names,EXECUTE_SQL,DATABASE_MCP
from server.business_connection import AccountError,BusinessConnection,NoRedirect,create_router
from server.desktop_login import DesktopLogin
from server.remote_data import AccountSqlError,AccountSqlRemoteData,RemoteData,SqlRoutedRemoteData
from tests.test_business_connection import protect,Reply,TOKEN

SESSION='acct_'+'s'*64
USER=dict(id='a'*32,username='member',display_name='Member',role='member',active=True)
SCHEMA={'database':'PRIVATE_DB_HOST/private_database','driver':'mysql','max_rows':2000,
        'tables':[{'table':'orders','columns':[{'name':'id','type':'int'}]}],'password':'PRIVATE_PASSWORD'}
QUERY={'sql':'SELECT id FROM orders LIMIT 1','columns':['id'],'rows':[[1]],'truncated':False,'elapsed_ms':2,
       'token':'PRIVATE_TOKEN'}
HEALTH={'service':'data-agent-gateway','version':'0.3.0-beta.9','sql_enabled':True,
        'sql_proposal_enabled':False,'deep_analysis_enabled':False}


class AccountSqlRoutingTests(unittest.TestCase):
    def setUp(self):
        temporary=tempfile.TemporaryDirectory();self.addCleanup(temporary.cleanup)
        self.store=BusinessConnection(temporary.name,protect=protect)
        self.store.save({'url':'https://gateway.example','token':TOKEN})
        self.calls=[];self.fail=None;self.after_send=None;self.health=dict(HEALTH)
        value=self.store._read();value.update(auth_mode='account',account_session={'url':value['url'],
            'token_encrypted':base64.b64encode(protect(SESSION.encode())).decode(),
            'expires_at':int(time.time())+3600,'user':dict(USER)})
        self.store._write(value)
        self.store._remote_account=lambda value,path,**kwargs:{'user':value['account_session']['user']}
        self.gate=DesktopLogin(self.store);self.assertTrue(self.gate.verify()['authenticated'])
        self.sql=AccountSqlRemoteData(self.store,self.gate)
        self.base=RemoteData()
        self.remote=SqlRoutedRemoteData(self.base,self.sql)
        case=self
        def opener(*handlers):
            self.assertEqual(handlers[0].proxies,{})
            self.assertTrue(handlers[1]._context.check_hostname)
            self.assertEqual(handlers[1]._context.verify_mode,ssl.CERT_REQUIRED)
            self.assertIsInstance(handlers[2],NoRedirect)
            class Open:
                def open(self,request,timeout):
                    case.calls.append(request)
                    case.assertEqual(request.get_header('Authorization'),'Bearer '+SESSION)
                    if case.after_send:case.after_send()
                    if case.fail:raise case.fail
                    path=request.full_url.partition('gateway.example')[2]
                    if path=='/api/data-gateway/health':
                        case.assertEqual(timeout,5);packet=case.health
                    else:
                        case.assertEqual(timeout,90)
                        if path=='/api/sql/schema':packet=SCHEMA
                        elif path=='/api/sql/propose':packet={'sql':QUERY['sql'],'password':'PRIVATE'}
                        elif path=='/api/sql/ask':packet=dict(QUERY,question='Find orders',database='PRIVATE_DB',tables=['orders'],cached=False)
                        else:packet=QUERY
                    return Reply(json.dumps(packet).encode())
            return Open()
        self.store.opener=opener

    def test_account_default_is_server_and_legacy_default_preserves_original_source(self):
        self.assertTrue(self.store.status()['data_routing_enabled'])
        self.assertIs(external_tools.sql_source(self.remote),self.sql)
        self.assertEqual(self.remote.mode,'local');self.assertEqual(self.remote.status(),self.base.status())
        value=self.store._read();value['auth_mode']='legacy';self.store._write(value)
        self.assertFalse(self.store.status()['data_routing_enabled']);self.assertIs(self.remote.sql_remote_data,self.base)

    def test_active_member_can_enable_and_toggle_without_auth_revision_or_logout(self):
        revision=self.store.revision
        off=self.store.data_routing({'enabled':False});self.assertFalse(off['data_routing_enabled'])
        on=self.store.data_routing({'enabled':True});self.assertTrue(on['data_routing_enabled'])
        self.assertEqual(on['data_routing']['sql_enabled'],True)
        self.assertEqual(on['data_routing']['sql_proposal_enabled'],False)
        self.assertEqual(self.store.revision,revision);self.assertTrue(self.gate.status()['authenticated'])
        self.assertNotIn(SESSION,self.store.routing_file.read_text())
        reopened=BusinessConnection(self.store.folder.parent,protect=protect)
        self.assertTrue(reopened.routing_enabled())

    def test_enabling_requires_real_me_and_server_capability_failure_does_not_flip_preference(self):
        self.store.data_routing({'enabled':False})
        self.store._remote_account=lambda *args,**kwargs:(_ for _ in ()).throw(AccountError('connection_failed',502,transient=True))
        with self.assertRaises(AccountError):self.store.data_routing({'enabled':True})
        self.assertFalse(self.store.routing_enabled())
        self.store._remote_account=lambda value,*args,**kwargs:{'user':value['account_session']['user']}
        self.health['sql_enabled']=False
        with self.assertRaisesRegex(AccountError,'sql_not_available'):self.store.data_routing({'enabled':True})
        self.assertFalse(self.store.routing_enabled());self.assertTrue(self.gate.status()['authenticated'])

    def test_disable_is_offline_and_strict_boolean(self):
        self.store._remote_account=lambda *args,**kwargs:(_ for _ in ()).throw(AssertionError('No network when disabling'))
        self.store.data_routing({'enabled':False});self.assertEqual(self.calls,[])
        for body in ({'enabled':1},{'enabled':'true'},{'enabled':True,'admin':True},{}):
            with self.assertRaises(AccountError):self.store.data_routing(body)

    def test_all_four_sql_operations_use_personal_token_and_project_no_connection_secrets(self):
        for path,method,fields in [('/api/sql/schema','GET',None),('/api/sql/query','POST',{'sql':'SELECT id FROM orders'}),
            ('/api/sql/ask','POST',{'question':'Find orders'}),('/api/sql/propose','POST',{'question':'Find orders'})]:
            result=self.sql.request_tool_data(path,method,fields=fields)
            self.assertNotIn('PRIVATE',json.dumps(result));self.assertNotIn(SESSION,json.dumps(result))
            self.assertEqual(self.calls[-1].full_url,'https://gateway.example'+path)
        self.assertEqual(len(self.calls),4)

    def test_closed_route_and_body_allowlist_never_relays_deep_dashboard_or_urls(self):
        for path,method,fields in [('/api/deep-analysis/status','GET',None),('/api/workbench','GET',None),
             ('https://evil.example','POST',{}),('/api/sql/query','GET',None),('/api/sql/query/../schema','GET',None),
             ('/api/sql/query','POST',{'sql':'SELECT 1','owner_id':USER['id']})]:
            with self.assertRaises(AccountSqlError):self.sql.request_tool_data(path,method,fields=fields)
        self.assertEqual(self.calls,[])

    def test_enabled_network_or_sql_errors_never_fall_back_to_local_database(self):
        self.fail=URLError('PRIVATE_NETWORK_DETAIL')
        with patch('ai_assistant.external_tools.run',side_effect=AssertionError('Local SQL fallback forbidden')):
            with self.assertRaises(AccountSqlError):external_tools._query(self.remote,{'sql':'SELECT id FROM orders'})
        self.assertIs(self.remote.sql_remote_data,self.sql);self.assertTrue(self.gate.status()['authenticated'])
        self.assertTrue(self.store.routing_enabled())

    def test_sql_mcp_inventory_and_actual_builtin_calls_share_dynamic_adapter(self):
        self.assertEqual(available_data_mcp_names(self.remote),('database','feedback-records'))
        mcp=WebDataMcp(self.remote,threading.Event(),DATABASE_MCP)
        with patch('ai_assistant.external_tools.run',side_effect=AssertionError('MCP must not use local SQL')):
            result=mcp.call(EXECUTE_SQL,{'sql':'SELECT id FROM orders'})
        self.assertFalse(result['isError']);self.assertNotIn(SESSION,json.dumps(result))
        self.assertTrue(any(request.full_url.endswith('/api/sql/query') for request in self.calls))
        self.store.data_routing({'enabled':False})
        with patch('ai_assistant.external_tools.SqlSettings.from_env',return_value=SimpleNamespace(allowed_tables=())):
            self.assertEqual(available_data_mcp_names(self.remote),('feedback-records',))

    def test_account_sql_does_not_enable_or_route_deep_tools(self):
        names={item['name'] for item in external_tools.configured_data_tools(self.remote,None,attached=True)}
        self.assertEqual(names,{external_tools.SCHEMA,external_tools.QUERY})
        calls=[]
        deep=SimpleNamespace(upload=lambda *args:calls.append('local-upload') or {'id':'file'},
                             create_task=lambda *args:calls.append('local-task') or {'id':'task'})
        result=external_tools._create_analysis(self.remote,deep,'data.csv',b'a\n1','Analyze')
        self.assertEqual(result,{'id':'task'});self.assertEqual(calls,['local-upload','local-task'])
        self.assertEqual(self.calls,[])

    def change_account(self):
        self.gate.begin_mutation()
        value=self.store._read();value['account_session']['user']=dict(USER,id='b'*32,username='other')
        value['account_session']['token_encrypted']=base64.b64encode(protect(('acct_'+'n'*64).encode())).decode()
        self.store._write(value);self.gate.end_mutation();self.assertTrue(self.gate.verify()['authenticated'])

    def test_late_result_and_stale_401_never_return_old_account_data_or_log_out_new_member(self):
        self.after_send=self.change_account
        self.fail=HTTPError('https://gateway.example/api/sql/query',401,'PRIVATE',{},io.BytesIO(b'PRIVATE_PASSWORD'))
        with self.assertRaisesRegex(AccountSqlError,'账号或查询设置'):self.sql.request_tool_data('/api/sql/query','POST',fields={'sql':'SELECT 1'})
        self.assertTrue(self.gate.status()['authenticated']);self.assertEqual(self.store.status()['account']['user']['username'],'other')

    def test_known_current_401_revokes_login_but_403_does_not_log_out_feedback_access(self):
        self.fail=HTTPError('https://gateway.example/api/sql/query',403,'PRIVATE',{},io.BytesIO(b'PRIVATE_PASSWORD'))
        with self.assertRaises(AccountSqlError) as caught:self.sql.request_tool_data('/api/sql/query','POST',fields={'sql':'SELECT 1'})
        self.assertEqual(caught.exception.code,'sql_forbidden');self.assertTrue(self.gate.status()['authenticated'])
        self.fail=HTTPError('https://gateway.example/api/sql/query',401,'PRIVATE',{},io.BytesIO(b'PRIVATE_PASSWORD'))
        with self.assertRaises(AccountSqlError):self.sql.request_tool_data('/api/sql/query','POST',fields={'sql':'SELECT 1'})
        self.assertFalse(self.gate.status()['authenticated']);self.assertFalse(self.store.status()['account']['authenticated'])

    def test_capability_probe_hard_auth_and_tls_failure_revoke_current_gate(self):
        for code in ('unauthorized','tls_error'):
            if not self.gate.status()['authenticated']:
                value=self.store._read();value['account_session']={'url':value['url'],'token_encrypted':base64.b64encode(protect(SESSION.encode())).decode(),
                    'expires_at':int(time.time())+3600,'user':USER};self.store._write(value);self.gate.verify()
            self.sql._health={}
            with patch.object(self.store,'_probe',return_value={'online':False,'code':code}):
                self.assertEqual(self.sql.sql_mcp_capabilities(),(False,False))
            self.assertFalse(self.gate.status()['authenticated'])

    def test_preference_race_does_not_revoke_authentication(self):
        original=self.store._probe
        def changed(value):self.store._write_routing(False);return original(value)
        self.store._probe=changed
        with self.assertRaisesRegex(AccountError,'routing_changed'):self.store.data_routing({'enabled':True})
        self.assertTrue(self.gate.status()['authenticated']);self.assertFalse(self.store.routing_enabled())

    def request(self,path,method='GET',body=None,*,during_body=None,query=b''):
        data=json.dumps(body).encode() if body is not None else b''
        async def receive():
            if during_body:during_body()
            return {'type':'http.request','body':data,'more_body':False}
        app=SimpleNamespace(state=SimpleNamespace(business_connection_enabled=True,business_connection=self.store,desktop_login_gate=self.gate))
        return Request({'type':'http','method':method,'scheme':'http','server':('127.0.0.1',8080),'path':path,
            'query_string':query,'headers':[(b'content-type',b'application/json')],'app':app},receive=receive)

    def drive(self,task,module,attribute):
        async def direct(function,*args,**kwargs):return function(*args,**kwargs)
        with patch(module+'.'+attribute,direct):
            try:task.send(None)
            except StopIteration as result:return result.value
        self.fail('Managed event loop dependency in direct HTTP contract')

    def test_http_routes_use_same_adapter_and_unknown_paths_cannot_expand_scope(self):
        for path,method,body in [('/api/sql/schema','GET',None),('/api/sql/query','POST',{'sql':'SELECT id FROM orders'}),
            ('/api/sql/ask','POST',{'question':'Find orders'}),('/api/sql/propose','POST',{'question':'Find orders'})]:
            response=self.drive(self.sql.relay(self.request(path,method,body)),'server.remote_data','run_in_threadpool')
            self.assertEqual(response.status_code,200);self.assertNotIn('PRIVATE',response.body.decode())
            self.assertEqual(response.headers['cache-control'],'no-store')
        previous=len(self.calls)
        response=self.drive(self.sql.relay(self.request('/api/workbench')),'server.remote_data','run_in_threadpool')
        self.assertEqual(response.status_code,400);self.assertEqual(len(self.calls),previous)

    def test_http_body_account_switch_does_not_submit_as_new_member(self):
        response=self.drive(self.sql.relay(self.request('/api/sql/query','POST',{'sql':'SELECT id FROM orders'},
            during_body=self.change_account)),'server.remote_data','run_in_threadpool')
        self.assertEqual(response.status_code,409);self.assertEqual(self.calls,[])
        self.assertTrue(self.gate.status()['authenticated'])

    def test_native_routing_endpoint_requires_authentication_and_rejects_late_members_body(self):
        def endpoint(allowed):
            return next(route.endpoint for route in create_router(lambda request,native=False:allowed and native).routes
                        if route.endpoint.__name__=='data_routing')
        path='/api/assistant/business-server/data-routing'
        response=self.drive(endpoint(False)(self.request(path,'POST',{'enabled':False})),
                            'server.business_connection','anyio.to_thread.run_sync')
        self.assertEqual(response.status_code,403)
        response=self.drive(endpoint(True)(self.request(path,'POST',{'enabled':False},during_body=self.change_account)),
                            'server.business_connection','anyio.to_thread.run_sync')
        self.assertEqual(response.status_code,409);self.assertTrue(self.gate.status()['authenticated'])
        self.assertTrue(self.store.routing_enabled());self.assertEqual(self.calls,[])


if __name__=='__main__':unittest.main()
