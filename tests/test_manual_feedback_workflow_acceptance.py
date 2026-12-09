from contextlib import nullcontext
"""Independent R5 acceptance; synthetic accounts/data only, no AI requests."""
from concurrent.futures import ThreadPoolExecutor
import json
import sqlite3
import hashlib
import shutil
from pathlib import Path
from types import SimpleNamespace
import uuid
import unittest
from unittest.mock import patch
from starlette.requests import Request
from starlette.routing import Match
from data_gateway.app import create_gateway
from agent_core.sql_access import SqlSettings
from tests.test_gateway_feedback import FeedbackTests
from data_gateway.accounts import AccountError


class ManualWorkflowAcceptance(unittest.TestCase):
    setUpClass=classmethod(FeedbackTests.setUpClass.__func__)
    tearDownClass=classmethod(FeedbackTests.tearDownClass.__func__)
    setUp=FeedbackTests.setUp
    body=FeedbackTests.body
    def create_issue(self):
        return self.store.create(self.alice, self.body())['issue']['id']

    def request(self, ident, action, token=None, **extra):
        current = self.store.handling(token or self.alice, ident)
        return dict(action=action, expected_version=current['handling']['version'],
                    expected_source_hash=current['source']['source_hash'],
                    operation_id=uuid.uuid4().hex, **extra)

    def rejection(self, callback, *args):
        with self.assertRaises(AccountError) as caught: callback(*args)
        return caught.exception

    def test_old_record_and_nonworkflow_history_are_not_rewritten_or_counted(self):
        ident = self.create_issue()
        with self.store._db(write=True) as db:
            db.execute("UPDATE feedback_issues SET status='resolved',resolution='Legacy resolution',status_reason='Legacy reason',resolved_at=123456 WHERE id=?", (ident,))
            db.execute("UPDATE feedback_issues SET assignee_id=?,assignee_username='legacy-label',assignee_display_name='Legacy label' WHERE id=?",(uuid.uuid4().hex,ident))
            db.execute("INSERT INTO feedback_detail_events(issue_id,actor_id,old_json,new_json,created_at) VALUES (?,?,?,?,?)", (ident,self.alice_user['id'],'{}',json.dumps({'notes':'Legacy note'}),123457))
        with self.store._db() as db:
            before = dict(db.execute('SELECT * FROM feedback_issues WHERE id=?',(ident,)).fetchone())
            tables = [r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")]
            history = [tuple(r) for r in db.execute('SELECT * FROM feedback_detail_events')]
        value = self.store.handling(self.alice,ident)
        self.assertEqual(value['handling']['status'],'resolved')
        self.assertEqual(value['handling']['resolution'],'Legacy resolution')
        self.assertFalse(value['handling']['recorded'])
        self.assertFalse(value['handling']['assignee']['active'])
        self.assertEqual(value['handling']['assignee']['display_name'],'Legacy label')
        self.assertIsNone(value['handling']['first_followed_at'])
        self.store.handling_events(self.alice,ident,{})
        with self.store._db() as db:
            self.assertEqual(before,dict(db.execute('SELECT * FROM feedback_issues WHERE id=?',(ident,)).fetchone()))
            self.assertEqual(history,[tuple(r) for r in db.execute('SELECT * FROM feedback_detail_events')])
            self.assertEqual(tables,[r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")])

    def test_concurrent_claim_exact_replay_and_source_revision(self):
        ident=self.create_issue()
        def claim(token):
            try:return self.store.handling_mutate(token,ident,self.request(ident,'claim',token))
            except AccountError as error:return error
        with ThreadPoolExecutor(2) as pool: results=list(pool.map(claim,[self.alice,self.bob]))
        self.assertEqual(sum(isinstance(v,dict) for v in results),1)
        self.assertEqual(sum(isinstance(v,AccountError) and v.status==409 for v in results),1)
        second=self.create_issue();body=self.request(second,'claim')
        result=self.store.handling_mutate(self.alice,second,body)
        self.assertFalse(result['handling']['priority_explicit'])
        self.store.edit(self.alice,second,{'title':'Revised original title'})
        replay=self.store.handling_mutate(self.alice,second,body)
        self.assertTrue(replay['duplicate']);self.assertEqual(replay['receipt'],result['receipt'])
        self.assertTrue(replay['handling']['source_updated'])
        self.assertEqual(replay['handling']['status'],'in_progress')
        stale=dict(body,operation_id=uuid.uuid4().hex,action='follow_up',note='A real followup')
        self.assertEqual(self.rejection(self.store.handling_mutate,self.alice,second,stale).status,409)
        changed=dict(body,note='Changed request')
        self.assertEqual(self.rejection(self.store.handling_mutate,self.alice,second,changed).status,409)

    def test_author_source_edit_does_not_grant_processing_other_assignees_work(self):
        ident=self.create_issue()
        self.store.handling_mutate(self.admin,ident,self.request(ident,'assign',self.admin,assignee_id=self.bob_user['id']))
        self.store.edit(self.alice,ident,{'title':'Author may edit original'})
        error=self.rejection(self.store.handling_mutate,self.alice,ident,self.request(ident,'follow_up',note='Author is not assignee'))
        self.assertEqual(error.status,403)
        current=self.store.handling(self.bob,ident)
        self.assertFalse(current['handling']['first_followed_at'])
        self.store.handling_mutate(self.bob,ident,self.request(ident,'follow_up',self.bob,note='Owner follows up'))
        self.assertIsNotNone(self.store.handling(self.bob,ident)['handling']['first_followed_at'])

    def test_old_processing_paths_cannot_bypass_workflow(self):
        ident=self.create_issue()
        calls=[(self.store.set_status,(self.alice,ident,'resolved')),
               (self.store.manage,(self.admin,ident,{'priority':'P0'})),
               (self.store.edit,(self.alice,ident,{'resolution':'Bypass resolution'})),
               (self.store.edit,(self.alice,ident,{'notes':'Bypass followup'})),
               (self.store.bulk,(self.admin,{'client_id':uuid.uuid4().hex,'ids':[ident],'action':'status','changes':{'status':'resolved'}}))]
        for callback,args in calls:
            with self.subTest(path=callback.__name__):
                error=self.rejection(callback,*args)
                self.assertEqual(error.code,'workflow_upgrade_required')
        self.assertEqual(self.store.handling(self.alice,ident)['handling']['status'],'new')

    def test_resolution_required_reopen_and_priority_explanation_nonmeaningful(self):
        ident=self.create_issue()
        self.store.handling_mutate(self.admin,ident,self.request(ident,'update',self.admin,priority='P1',note='Priority explanation'))
        self.assertIsNone(self.store.handling(self.admin,ident)['handling']['first_followed_at'])
        self.rejection(self.store.handling_mutate,self.admin,ident,self.request(ident,'update',self.admin,status='resolved'))
        self.store.handling_mutate(self.admin,ident,self.request(ident,'assign',self.admin,assignee_id=self.alice_user['id']))
        self.store.handling_mutate(self.admin,ident,self.request(ident,'update',self.admin,status='resolved',resolution='Actual result'))
        followed=self.store.handling(self.admin,ident)['handling']['first_followed_at']
        self.store.handling_mutate(self.admin,ident,self.request(ident,'reopen',self.admin,reason='New evidence'))
        current=self.store.handling(self.admin,ident)['handling']
        self.assertEqual(current['status'],'in_progress');self.assertEqual(current['first_followed_at'],followed)

    def test_failed_audit_insert_rolls_back_current_state_and_operation_receipt(self):
        ident=self.create_issue();body=self.request(ident,'claim')
        before=self.store.handling(self.alice,ident)
        with self.store._db(write=True) as db:
            db.execute("CREATE TRIGGER acceptance_fail_audit BEFORE INSERT ON feedback_detail_events BEGIN SELECT RAISE(ABORT,'synthetic audit failure'); END")
        with self.assertRaises(sqlite3.DatabaseError):self.store.handling_mutate(self.alice,ident,body)
        self.assertEqual(before,self.store.handling(self.alice,ident))
        self.assertEqual(self.rejection(self.store.handling_operation,self.alice,ident,body['operation_id']).status,404)
        with self.store._db(write=True) as db:db.execute('DROP TRIGGER acceptance_fail_audit')
        applied=self.store.handling_mutate(self.alice,ident,body)
        self.assertFalse(applied['duplicate'])
        self.assertEqual(self.rejection(self.store.handling_operation,self.bob,ident,body['operation_id']).status,404)

    def test_ordinary_creation_cannot_manufacture_terminal_handling(self):
        with self.store._db() as db:before=db.execute('SELECT COUNT(*) FROM feedback_issues').fetchone()[0]
        for status in ('resolved','closed'):
            with self.subTest(status=status):
                self.rejection(self.store.create,self.alice,self.body(status=status))
        with self.store._db() as db:self.assertEqual(before,db.execute('SELECT COUNT(*) FROM feedback_issues').fetchone()[0])

    def test_metrics_distinct_source_daily_and_same_filter_denominator(self):
        ident=self.create_issue();self.create_issue()
        self.store.handling_mutate(self.alice,ident,self.request(ident,'claim'))
        self.store.handling_mutate(self.alice,ident,self.request(ident,'follow_up',note='First followup'))
        self.store.handling_mutate(self.alice,ident,self.request(ident,'update',status='resolved',resolution='Verified resolution'))
        value=self.store.overview(self.alice,{'source_group':'manual'})
        self.assertEqual(value['handling']['counts']['followed'],1)
        self.assertEqual(value['handling']['ratios']['followed']['denominator'],2)
        today=value['handling']['trend'][-1]
        self.assertEqual(today['followed'],1);self.assertEqual(today['resolved'],1)
        filtered=self.store.overview(self.alice,{'source_group':'manual','followed':'yes'})
        self.assertEqual(filtered['handling']['counts']['total'],1)
        self.assertEqual(filtered['handling']['ratios']['resolved']['value'],1)
        listing=self.store.issues(self.alice,{'source_group':'manual','followed':'yes'})
        self.assertEqual(listing['total'],filtered['handling']['counts']['total'])
        from server import team_feedback as bridge
        for group in ('active','finished','open'):
            query={'source_group':'manual','status_group':group}
            overview=self.store.overview(self.alice,query);listing=self.store.issues(self.alice,query)
            self.assertEqual(overview['handling']['counts']['total'],listing['total'])
            self.assertEqual(overview['handling']['counts']['total'],1)
            suffix,method,body,clean=bridge.prepare('overview',query=query)
            self.assertEqual(clean['status_group'],group)

    def test_closed_reason_survives_later_comment_and_changes_only_on_reclose(self):
        ident=self.create_issue()
        self.store.handling_mutate(self.admin,ident,self.request(ident,'update',self.admin,status='closed',reason='Duplicate report',closed_reason='duplicate'))
        self.store.handling_mutate(self.admin,ident,self.request(ident,'assign',self.admin,assignee_id=self.alice_user['id']))
        result=self.store.handling_mutate(self.admin,ident,self.request(ident,'follow_up',self.admin,note='Closing communication'))
        self.assertEqual(result['handling']['closed_reason'],'duplicate')
        self.assertEqual(self.store.handling(self.admin,ident)['handling']['closed_reason'],'duplicate')
        self.store.handling_mutate(self.admin,ident,self.request(ident,'reopen',self.admin,reason='Investigate again'))
        self.store.handling_mutate(self.admin,ident,self.request(ident,'update',self.admin,status='closed',reason='Cannot reproduce now',closed_reason='cannot_reproduce'))
        self.assertEqual(self.store.handling(self.admin,ident)['handling']['closed_reason'],'cannot_reproduce')


    def test_reads_do_not_write_or_create_storage(self):
        ident=self.create_issue();root=Path(self.temp.name)
        before=hashlib.sha256(self.store.database.read_bytes()).hexdigest();files=set(root.iterdir())
        self.store.handling(self.alice,ident);self.store.handling_events(self.alice,ident,{})
        self.store.issues(self.alice,{'source_group':'manual'});self.store.issue(self.alice,ident)
        self.store.overview(self.alice,{'source_group':'manual'})
        self.assertEqual(before,hashlib.sha256(self.store.database.read_bytes()).hexdigest())
        self.assertEqual(files,set(root.iterdir()))

    def test_registered_gateway_methods_auth_and_http_receipt_chain(self):
        from data_gateway.feedback_routes import feedback_method as method_allowed
        async def immediate(function,*args,**kwargs):return function(*args,**kwargs)
        settings=SqlSettings('sqlite:///'+(Path(self.temp.name)/'unused.sqlite3').as_posix(),allowed_tables=('user_feedback',),max_rows=100,audit_path=None)
        with patch('starlette.concurrency.run_in_threadpool',immediate),patch('data_gateway.app_feedback_pipeline.__main__.enabled',return_value=False):
            app=create_gateway(['a'*40],settings,accounts=self.accounts,feedback=self.store)
        middleware=app.user_middleware[0].kwargs['dispatch']
        def find(routes,scope):
            for route in routes:
                if hasattr(route,'original_router'):
                    found=find(route.original_router.routes,scope)
                    if found:return found
                else:
                    match,child=route.matches(scope)
                    if match==Match.FULL:return route,child
        async def next_call(request):
            route,child=find(app.router.routes,request.scope);request.scope.update(child)
            return await route.endpoint(request=request,**request.path_params)
        def call(path,method='GET',token=None,body=None):
            headers=[(b'content-type',b'application/json')]
            if token!='anonymous':headers.append((b'authorization',('Bearer '+(token or self.alice)).encode()))
            async def receive():return dict(type='http.request',body=json.dumps(body,ensure_ascii=False).encode() if body is not None else b'',more_body=False)
            route_path,_,query_string=path.partition('?')
            request=Request(dict(type='http',scheme='https',server=('fixture.example',443),method=method,path=route_path,headers=headers,query_string=query_string.encode(),app=app),receive)
            coroutine=middleware(request,next_call)
            try:coroutine.send(None)
            except StopIteration as result:return result.value
            raise AssertionError('Unexpected socket IO in synthetic registered-route driver')
        ident=self.create_issue();path='/api/feedback/issues/'+ident+'/handling';body=self.request(ident,'claim')
        for suffix,method in [('', 'GET'),('', 'POST'),('/events','GET'),('/operations/'+body['operation_id'],'GET')]:self.assertTrue(method_allowed(path+suffix,method))
        self.assertFalse(method_allowed(path+'/events','POST'))
        self.assertEqual(call(path,token='anonymous').status_code,401)
        self.assertEqual(call(path).status_code,200)
        first=call(path,'POST',body=body);self.assertEqual(first.status_code,200)
        replay=call(path,'POST',body=body);self.assertTrue(json.loads(replay.body)['duplicate'])
        self.assertEqual(json.loads(first.body)['receipt'],json.loads(replay.body)['receipt'])
        self.assertEqual(json.loads(call(path+'/events').body)['total'],1)
        self.assertEqual(call(path+'/operations/'+body['operation_id']).status_code,200)
        self.assertEqual(call(path+'/operations/'+body['operation_id'],token=self.bob).status_code,404)
        # Actual registered route, UTF-8 bodies and adaptive full-text pagination.
        note='𠮷'*2000;resolution='𠮶'*2000;reason='𡃁'*1000
        for _ in range(6):
            result=call(path,'POST',body=self.request(ident,'update',status='resolved',resolution=resolution,note=note,reason=reason))
            self.assertEqual(result.status_code,200)
            result=call(path,'POST',body=self.request(ident,'reopen',reason=reason,note=note))
            self.assertEqual(result.status_code,200)
        all_events=[];offset=0
        while True:
            response=call(path+'/events?offset='+str(offset)+'&limit=10')
            self.assertEqual(response.status_code,200);self.assertLessEqual(len(response.body),128*1024)
            page=json.loads(response.body);self.assertTrue(page['items'])
            all_events.extend(page['items']);offset+=len(page['items'])
            if offset>=page['total']:break
        self.assertEqual(len(all_events),13)
        self.assertEqual(len({event['id'] for event in all_events}),13)
        for event in all_events:
            if event['action']=='resolve':self.assertEqual(event['resolution'],resolution)
            if event['action']!='claim':self.assertEqual(event['note'],note)

    def test_native_bridge_cleaners_accept_actual_service_contract_and_closed_paths(self):
        from server import team_feedback as bridge
        ident=self.create_issue();calls=[]
        def transport(suffix,*,method,body,query,**kwargs):
            calls.append((suffix,method,body,query))
            if suffix=='assignees':return self.store.assignees(self.alice)
            if suffix.endswith('/events'):return self.store.handling_events(self.alice,ident,query)
            if '/operations/' in suffix:return self.store.handling_operation(self.alice,ident,suffix.rsplit('/',1)[1])
            if method=='POST':return self.store.handling_mutate(self.alice,ident,body)
            return self.store.handling(self.alice,ident)
        client=SimpleNamespace(connection=object(),_transport=transport,_session=lambda:(dict(url='https://fixture.example',account_session=dict(user=dict(self.accounts.me(self.alice)))),None,None))
        with nullcontext():
            state=bridge.FeedbackClient.call(client,'handling',ident=ident)
            self.assertEqual(state['source']['source_hash'],self.request(ident,'claim')['expected_source_hash'])
            result=bridge.FeedbackClient.call(client,'handling_mutate',ident=ident,body=self.request(ident,'claim'))
            self.assertEqual(result['handling']['status'],'in_progress');self.assertEqual(len(result['viewer_scope']),64)
            history=bridge.FeedbackClient.call(client,'handling_events',ident=ident,query={'limit':'10','offset':'0'})
            self.assertEqual(history['total'],1)
            receipt=bridge.FeedbackClient.call(client,'handling_operation',ident=ident,attachment_ident=result['receipt']['operation_id'])
            self.assertEqual(receipt['receipt'],result['receipt'])
            roster=bridge.FeedbackClient.call(client,'assignees')
            self.assertTrue(roster['items']);self.assertTrue(all(item.get('active') is True for item in roster['items']))
        self.assertTrue(all(c[0]=='assignees' or c[0].startswith('issues/'+ident+'/handling') for c in calls))
        overview=bridge._overview(self.store.overview(self.alice,{'source_group':'manual'}))
        self.assertEqual(overview['handling']['counts']['followed'],1)
        issue=bridge._issue(self.store.issue(self.alice,ident)['issue'])
        self.assertEqual(issue['handling']['status'],'in_progress')

    def test_restored_legacy_routes_keep_complete_method_registration_matrix(self):
        from data_gateway.feedback_routes import create_router,feedback_method
        router=create_router(self.store);ident='a'*32;image='b'*32
        cases=[('overview','GET'),('issues','GET'),('issues','POST'),('assignees','GET'),('options','GET'),('options','POST'),('issues/bulk','POST'),('issues/export.csv','GET'),('weekly-reports','GET'),('weekly-reports/week_2026-11-23','GET'),('app-sync/status','GET'),('app-sync','POST'),('app-analysis','POST')]
        cases += [('issues/'+ident,'GET')]
        cases += [('issues/'+ident+'/'+name,'POST') for name in ('status','manage','edit','organize','withdraw')]
        cases += [('issues/'+ident+'/'+name,'GET') for name in ('raw','attachments')]
        cases += [('issues/'+ident+'/attachments','POST'),('issues/'+ident+'/attachments/'+image,'GET')]
        for suffix,method in cases:
            path='/api/feedback/'+suffix
            with self.subTest(path=path,method=method):
                self.assertTrue(feedback_method(path,method))
                scope=dict(type='http',method=method,path=path)
                self.assertTrue(any(route.matches(scope)[0]==Match.FULL for route in router.routes))
        for suffix,method in [('ai/status','GET'),('ai/profile','POST'),('ai/draft','POST')]:self.assertTrue(feedback_method('/api/feedback/'+suffix,method))


del FeedbackTests
