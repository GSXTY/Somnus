"""Account and server App operation query acceptance with synthetic databases."""
import asyncio
import inspect
import io
import json
import threading
import unittest
from unittest.mock import patch
from urllib.parse import urlencode, urlsplit, parse_qs
from starlette.requests import Request
from starlette.routing import Match
from tests import test_direct_feedback_workflow_acceptance as fixture
from tests import test_account_sql_routing as desktop_fixture
from data_gateway.app_feedback_pipeline.routes import create_router, method_allowed
from data_gateway.app_feedback_pipeline.store import PipelineError
from ai_assistant.feedback_operation_mcp import FeedbackReadClient, QUERY, MINE
from ai_assistant.web_data_mcp import WebDataMcp, available_data_mcp_names
from server.app_feedback_proxy import allowed_route
from server.team_feedback import FeedbackError

class OperationQueryTests(unittest.TestCase):
    setUpClass=classmethod(fixture.DirectWorkflowAcceptance.setUpClass.__func__)
    tearDownClass=classmethod(fixture.DirectWorkflowAcceptance.tearDownClass.__func__)
    setUp=fixture.DirectWorkflowAcceptance.setUp
    state=fixture.DirectWorkflowAcceptance.state
    body=fixture.DirectWorkflowAcceptance.body
    mutate=fixture.DirectWorkflowAcceptance.mutate
    history=fixture.DirectWorkflowAcceptance.history
    def record(self,action,token=None,**fields):
        token=token or self.alice
        return self.mutate('app',token,self.body('app',action,token,**fields))
    def query(self,params=None,token=None):
        return self.app.operation_records(params,self.accounts.me(token or self.alice))
    def test_assignment_is_not_handled_operator_and_changes_preserve_audit(self):
        self.record('direct_assign',assignee_id=self.bob_user['id'])
        self.assertEqual(self.query({'mine':'true','handled_only':'true'},self.bob)['total'],0)
        self.clock[0]+=12
        self.record('follow_up',self.bob,note='Actual Bob troubleshooting')
        page=self.query({'mine':'true','handled_only':'true'},self.bob)
        self.assertEqual(page['distinct_feedback_count'],1)
        self.assertEqual(page['total'],1)
        event=page['items'][0]
        self.assertEqual(event['actor']['id'],self.bob_user['id'])
        self.assertEqual(event['created_at'],self.clock[0])
        self.assertEqual(event['source_id'],'1')
        self.assertEqual(event['item_id'],self.ident)
        self.assertNotIn('raw_json',json.dumps(page))
        all_events=self.query({'actor_id':self.alice_user['id']})
        self.assertEqual(all_events['items'][0]['changes']['assignee_id']['to'],self.bob_user['id'])
        with self.pipeline.db() as db:self.assertEqual(db.execute('SELECT COUNT(*) FROM pipeline_source_revisions').fetchone()[0],1)
    def test_retraction_excluded_but_still_audited_and_corrections_projected(self):
        self.record('direct_assign',assignee_id=self.alice_user['id'])
        self.record('follow_up',note='Original progress')
        first=next(e for e in self.history('app')['items'] if e['action']=='follow_up')
        self.record('correct_progress',target_event_id=first['id'],note='Corrected progress')
        query=self.query({'mine':'true','handled_only':'true'})
        self.assertEqual(query['items'][0]['note'],'Corrected progress')
        self.record('retract_progress',target_event_id=first['id'],reason='Wrong record')
        self.assertEqual(self.query({'mine':'true','handled_only':'true'})['total'],0)
        self.assertEqual(self.query()['total'],4)
        self.assertTrue(next(e for e in self.query()['items'] if e['id']==first['id'])['retracted'])
    def test_time_filters_pagination_and_no_write(self):
        self.record('direct_assign',assignee_id=self.alice_user['id'])
        for index in range(3):
            self.clock[0]+=1;self.record('follow_up',note='Actual step '+str(index))
        before=self.app.handling_store.database.read_bytes()
        first=self.query({'mine':'true','handled_only':'true','limit':'2'})
        second=self.query({'mine':'true','handled_only':'true','limit':'2','offset':str(first['next_offset'])})
        self.assertEqual((first['total'],len(first['items']),len(second['items'])),(3,2,1))
        self.assertEqual(len({e['id'] for e in first['items']+second['items']}),3)
        self.assertIsNone(second['next_offset'])
        self.assertEqual(self.query({'start_date':'2026-12-02','end_date':'2026-12-02'})['total'],4)
        self.assertEqual(self.query({'start_date':'2026-12-03','end_date':'2026-12-03'})['total'],0)
        self.assertEqual(before,self.app.handling_store.database.read_bytes())
        for params in ({'mine':'true','actor_id':self.bob_user['id']},{'limit':'0'},{'offset':'-1'},{'mine':'yes'},{'sql':'SELECT 1'},{'start_date':'2026-12-02'},{'start_date':'2026-12-03','end_date':'2026-12-02'}):
            with self.subTest(params=params),self.assertRaises(PipelineError):self.query(params)
        with self.assertRaises(PipelineError):self.app.operation_records({},None)
    def test_legacy_empty_claim_retraction_is_not_counted_as_handled(self):
        self.record('claim')
        claim=next(e for e in self.history('app')['items'] if e['action']=='claim')
        self.assertEqual(self.query({'mine':'true','handled_only':'true'})['total'],1)
        self.record('return_to_queue',reason='Wrong claim')
        self.record('retract_effective',target_event_id=claim['id'],reason='Do not count accidental claim')
        self.assertEqual(self.query({'mine':'true','handled_only':'true'})['total'],0)
        event=next(e for e in self.query()['items'] if e['id']==claim['id'])
        self.assertTrue(event['effective_retracted'])
        self.assertFalse(event['meaningful'])
    def test_large_notes_yield_complete_json_and_no_missing_pagination_rows(self):
        self.record('direct_assign',assignee_id=self.alice_user['id'])
        for index in range(12):self.record('follow_up',note=('Actual '+str(index)+' ')*240)
        offset=0;found=[]
        while offset is not None:
            page=self.query({'mine':'true','handled_only':'true','limit':'50','offset':str(offset)})
            encoded=json.dumps(page,ensure_ascii=False).encode('utf-8')
            self.assertLess(len(encoded),128*1024)
            self.assertEqual(json.loads(encoded)['next_offset'],page['next_offset'])
            found.extend(e['id'] for e in page['items']);offset=page['next_offset']
        self.assertEqual(len(found),12);self.assertEqual(len(set(found)),12)
    def test_http_auth_no_legacy_token_and_get_only(self):
        router=create_router(self.app)
        async def direct(fn,*args):return fn(*args)
        def request(token=None,query=''):
            headers=[] if token is None else [(b'authorization',('Bearer '+token).encode())]
            scope=dict(type='http',scheme='https',method='GET',path='/api/app-feedback/v1/operation-records',root_path='',query_string=query.encode(),headers=headers)
            req=Request(scope)
            route=next(r for r in router.routes if r.matches(scope)[0] is Match.FULL)
            with patch('data_gateway.app_feedback_pipeline.routes.run_in_threadpool',direct):
                co=route.endpoint(request=req)
                try:co.send(None)
                except StopIteration as done:return done.value
                raise AssertionError('Unexpected asynchronous IO')
        self.assertEqual(request(self.alice).status_code,200)
        self.assertEqual(request().status_code,401)
        self.assertEqual(request('a'*40).status_code,401)
        self.assertEqual(request(self.alice,'mine=true&mine=false').status_code,400)
        self.assertTrue(method_allowed('/api/app-feedback/v1/operation-records','GET'))
        self.assertFalse(method_allowed('/api/app-feedback/v1/operation-records','POST'))
        self.assertTrue(allowed_route('operation-records','GET'))
        self.assertFalse(allowed_route('operation-records','POST'))

class FeedbackMcpTests(unittest.TestCase):
    setUp=desktop_fixture.AccountSqlRoutingTests.setUp
    def response(self,after=None):
        case=self
        def opener(*handlers):
            class Open:
                def open(self,request,timeout):
                    case.calls.append(request)
                    if after:after()
                    value=dict(schema_version=1,source='mobile_app',basis='actual_workflow_events',items=[],current_actor={'id':desktop_fixture.USER['id']},total=0)
                    return desktop_fixture.Reply(json.dumps(value).encode())
            return Open()
        self.store.opener=opener
    def test_mine_derived_from_session_sql_disabled_and_runtime_exposes_tools(self):
        self.store.data_routing({'enabled':False})
        self.response()
        mcp=WebDataMcp(self.remote,threading.Event(),'feedback-records')
        self.assertEqual({t['name'] for t in mcp.tools()},{QUERY,MINE})
        result=mcp.call(MINE,{})
        self.assertFalse(result['isError'])
        query=parse_qs(urlsplit(self.calls[-1].full_url).query)
        self.assertEqual(query,{'mine':['true'],'handled_only':['true']})
        self.assertEqual(self.calls[-1].get_method(),'GET')
        self.assertEqual(self.calls[-1].get_header('Authorization'),'Bearer '+desktop_fixture.SESSION)
        self.assertIn('feedback-records',available_data_mcp_names(self.remote))
        self.assertTrue(mcp.call(MINE,{'actor_id':'a'*32})['isError'])
        self.assertTrue(mcp.call(QUERY,{'limit':True})['isError'])
    def test_account_switch_logout_or_generation_change_discard_response(self):
        self.response()
        client=FeedbackReadClient(self.store,self.gate)
        with self.gate.lock:self.gate.generation+=1
        with self.assertRaises(FeedbackError):client.call(MINE,{})
        client=FeedbackReadClient(self.store,self.gate)
        def change():
            with self.gate.lock:self.gate.generation+=1
        self.response(change)
        with self.assertRaises(FeedbackError):client.call(QUERY,{})
    def test_both_native_and_company_runtime_register_feedback_without_sql(self):
        from ai_assistant.service import AssistantService, Config
        from pathlib import Path
        import tempfile
        self.store.data_routing({'enabled':False});self.response()
        with tempfile.TemporaryDirectory() as folder:
            service=AssistantService(Path(folder)/'assistant.sqlite3',Config('', '', ''))
            with patch.object(service.dsh_next_runtime,'_refresh_model',return_value=None):
                native=service.dsh_next_runtime.open(self.remote)
            self.assertIn('feedback-records',{s['id'] for s in native['data_servers']})
            self.assertEqual({t['name'] for t in service.dsh_next_runtime.host.servers['feedback-records'].tools()},{QUERY,MINE})
            with patch('ai_assistant.company_runtime.configured_providers_only',return_value=False),patch.object(service,'company_provider',return_value=(Config('', '', ''),'a'*32)),patch('ai_assistant.company_runtime.info',return_value={'model':'test','vision':False}),patch('ai_assistant.company_runtime.catalog',return_value=[]):
                company=service.start_company_web_runtime(self.remote)
            self.assertIn('feedback-records',{s['id'] for s in company['data_servers']})
            self.assertEqual({t['name'] for t in service.company_web_runtime[3]['feedback-records'].tools()},{QUERY,MINE})
            service.dsh_next_runtime.close(native['id']);service.stop_company_web_runtime(company['id'])
    def test_cancellation_closes_capability(self):
        self.response();cancel=threading.Event();mcp=WebDataMcp(self.remote,cancel,'feedback-records');cancel.set()
        self.assertTrue(mcp.call(MINE,{})['isError']);self.assertFalse(mcp.allows(mcp.token))

if __name__=='__main__':unittest.main()
