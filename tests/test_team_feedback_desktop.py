import base64
from contextlib import closing, contextmanager
from datetime import datetime, timezone
import io
import json
from pathlib import Path
import ssl
import sqlite3
import tempfile
import threading
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from urllib.error import HTTPError, URLError

from starlette.requests import Request

from server.business_connection import BusinessConnection, NoRedirect
from server.team_feedback import BODY_LIMIT, RESPONSE_LIMIT, IMAGE_LIMIT, AI_BODY_LIMIT, AI_IMAGE_LIMIT, ImagePacket, FeedbackClient, FeedbackError, create_router
from tests.test_business_connection import Reply, TOKEN, protect

SESSION = 'acct_' + 's' * 64
USER = {'id':'a'*32, 'username':'member', 'display_name':'Member', 'role':'member', 'active':True}
ISSUE = {'id':'b'*32, 'title':'Bluetooth disconnect', 'summary':'Disconnect after setup',
         'category':'bug', 'product':'YA70', 'source':'chat_import', 'status':'new',
         'author':{k:USER[k] for k in ('id','username','display_name')},
         'created_at':int(time.time()), 'updated_at':int(time.time()),
         'can_view_raw':True, 'can_update_status':True, 'classification':'manual','can_manage':True,
         'priority':'P2','assignee':None,'archived':False,'resolved_at':None,'has_raw':True,'attachment_count':0}
CREATE = {'client_id':'client_request_0123456789', 'title':'Title', 'summary':'Reviewed public summary',
          'category':'auto', 'product':'YA70', 'source':'chat_import',
          'raw_text':'private transcript', 'source_name':'chat.txt'}
META = {'id':'week_2026-11-23', 'week_start':'2026-11-23', 'week_end':'2026-11-30',
        'generated_at':int(time.time()), 'issue_count':1, 'method':'rules-v1', 'model_status':'not_enabled'}
COUNTS = {'total':1, 'new':1, 'in_progress':0, 'resolved':0}
PNG=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aT1sAAAAASUVORK5CYII=')
ATTACHMENT={'id':'d'*32,'mime':'image/png','bytes':len(PNG),'width':1,'height':1,'created_at':int(time.time()),'position':1}
AI_PROFILE={'id':'vision-main','label':'Team model','model':'test-model','vision':True}
AI_STATUS={'enabled':True,'active_profile':AI_PROFILE,'profiles':[]}
AI_DRAFT={'draft':{'title':'Public title','summary':'Reviewed draft','product':'YA70','category':'bug'},
          'profile':AI_PROFILE,'warnings':[]}


class Gate:
    def __init__(self):
        self.lock = threading.RLock(); self.generation = 1; self.authenticated = True; self.reason = ''
    def status(self): return {'authenticated':self.authenticated}
    def invalidate(self, reason):
        with self.lock:
            self.generation += 1; self.authenticated = False; self.reason = reason


class FeedbackDesktopTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(); self.addCleanup(temporary.cleanup)
        self.store = BusinessConnection(temporary.name, protect=protect)
        self.store.save({'url':'https://gateway.example', 'token':TOKEN})
        value = self.store._read()
        value.update(auth_mode='account', account_session={'url':value['url'],
            'token_encrypted':base64.b64encode(protect(SESSION.encode())).decode(),
            'expires_at':int(time.time())+3600, 'user':USER})
        self.store._write(value)
        self.client = FeedbackClient(self.store); self.calls = []; self.error = None
        # This unit isolates transport from the separately tested PR12 bundled
        # certificate resolver supplied by the integrated BusinessConnection.
        self.tls_values=[]
        def tls_context(value):
            self.tls_values.append(value)
            return ssl.create_default_context()
        self.store.tls_context=tls_context
        self.payload = {'issue':dict(ISSUE)}; self.response_headers = {'Content-Type':'application/json'}
        self.during = None; self.response_body = None; self.gate = Gate(); self.last_stream = None
        case = self
        def opener(*handlers):
            self.assertEqual(handlers[0].proxies,{})
            self.assertEqual(handlers[1]._context.verify_mode, ssl.CERT_REQUIRED)
            self.assertTrue(handlers[1]._context.check_hostname)
            self.assertIsInstance(handlers[2],NoRedirect)
            class Open:
                def open(self, request, timeout):
                    case.assertEqual(request.get_header('X-somnus-feedback-version'),'3')
                    binary=(request.get_header('Content-type','') in ('image/png','image/jpeg','image/webp')
                            or '/attachments/' in request.full_url)
                    case.assertEqual(timeout,150 if request.full_url.endswith('/ai/draft') else 60 if binary else 10)
                    case.calls.append(request)
                    if case.during: case.during()
                    if case.error: raise case.error
                    payload=case.payload
                    if request.full_url.endswith('/overview') and 'issue' in payload:
                        payload={'version_conflicts_supported':True,'manual_workflow_supported':True}
                    response = Reply(case.response_body if case.response_body is not None else json.dumps(payload).encode())
                    response.headers = case.response_headers
                    return response
            return Open()
        self.store.opener = opener

    def upstream_error(self, code):
        stream = io.BytesIO(b'{"error":{"message":"PRIVATE_RAW_PASSWORD_TOKEN"}}')
        self.last_stream = stream
        self.error = HTTPError('https://gateway.example/api/feedback/issues', code, 'SECRET', {}, stream)

    def request(self, body=None, *, method='GET', query=b'', enabled=True, during_body=None,
                content_type='application/json',attachment_id=None):
        raw = body if isinstance(body,bytes) else json.dumps(body).encode() if body is not None else b''
        async def receive():
            if during_body: during_body()
            return {'type':'http.request','body':raw,'more_body':False}
        headers=[(b'content-type',content_type.encode())]
        if attachment_id is not None:headers.append((b'x-attachment-id',attachment_id.encode()))
        scope = {'type':'http','method':method,'scheme':'http','path':'/api/assistant/team-feedback/issues',
                 'query_string':query,'headers':headers,
                 'app':SimpleNamespace(state=SimpleNamespace(business_connection_enabled=enabled,
                     business_connection=self.store,desktop_login_gate=self.gate))}
        return Request(scope, receive=receive)

    def drive(self, endpoint, request, *args, allowed=True):
        calls = []
        router = create_router(lambda req, native=False: calls.append(native) or allowed)
        function = next(route.endpoint for route in router.routes if route.endpoint.__name__ == endpoint)
        async def direct(function,*values): return function(*values)
        with patch('server.team_feedback.anyio.to_thread.run_sync',direct):
            task = function(request,*args)
            try: task.send(None)
            except StopIteration as result: response = result.value
            else: self.fail('Unexpected managed event-loop dependency')
        self.assertTrue(all(calls))
        return response,json.loads(response.body) if response.headers.get('content-type','').startswith('application/json') else response.body

    def test_secure_personal_account_transport_and_public_projection(self):
        self.payload = {'issue':dict(ISSUE,raw_text='PRIVATE_RAW',source_name='private-file.txt',
                                      author=dict(ISSUE['author'],password='PRIVATE_PASSWORD'))}
        value = self.client.call('issue',ident=ISSUE['id'])
        request = self.calls[0]
        self.assertEqual(request.full_url,'https://gateway.example/api/feedback/issues/'+ISSUE['id'])
        self.assertEqual(request.get_header('Authorization'),'Bearer '+SESSION)
        self.assertEqual(request.get_header('X-somnus-feedback-version'),'3')
        self.assertNotIn('PRIVATE',json.dumps(value)); self.assertNotIn('source_name',value['issue'])
        self.assertNotIn(SESSION,json.dumps(value)); self.assertNotIn(SESSION,self.store.file.read_text())
        self.assertEqual(self.tls_values[-1]['url'],'https://gateway.example')

    def test_ai_fixed_routes_projection_and_explicit_draft_never_create_issue(self):
        self.payload=dict(AI_STATUS,api_key='PRIVATE',active_profile=dict(AI_PROFILE,base_url='PRIVATE'))
        response,value=self.drive('ai_status',self.request())
        self.assertEqual(response.status_code,200);self.assertEqual(value,AI_STATUS)
        self.assertNotIn('PRIVATE',json.dumps(value))
        self.assertTrue(self.calls[-1].full_url.endswith('/api/feedback/ai/status'))
        self.payload=dict(AI_DRAFT,raw_text='PRIVATE',draft=dict(AI_DRAFT['draft'],source_name='PRIVATE'))
        before=self.store.file.read_bytes()
        body={'raw_text':'Private transcript','title':'Suggested title','product':'YA70','images':[]}
        response,value=self.drive('ai_draft',self.request(body,method='POST'))
        self.assertEqual(response.status_code,200);self.assertEqual(value,AI_DRAFT)
        self.assertEqual(json.loads(self.calls[-1].data),body)
        self.assertEqual(self.store.file.read_bytes(),before)
        self.assertTrue(all('/ai/' in call.full_url for call in self.calls))
        self.assertEqual(response.headers['cache-control'],'no-store')
        self.payload=dict(AI_DRAFT,warnings=['Review the generated summary.'])
        self.assertEqual(self.client.call('ai_draft',body={'raw_text':'x'})['warnings'],self.payload['warnings'])
        self.payload=dict(AI_STATUS,profiles=[AI_PROFILE])
        self.assertEqual(self.client.call('ai_profile',body={'profile_id':AI_PROFILE['id']})['profiles'],[AI_PROFILE])
        self.assertTrue(self.calls[-1].full_url.endswith('/ai/profile'))
        self.payload=dict(AI_STATUS,enabled=False)
        self.assertFalse(self.client.call('ai_status')['enabled'])
        self.payload={'enabled':False,'active_profile':None,'profiles':[AI_PROFILE]}
        self.assertEqual(self.client.call('ai_status'),self.payload)

    def test_ai_request_allowlist_and_strict_input_limits(self):
        image={'mime':'image/png','data_base64':base64.b64encode(PNG).decode()}
        for operation,body in [('ai_profile',{'profile_id':'../secret'}),('ai_profile',{'profile_id':'x','url':'PRIVATE'}),
                ('ai_draft',{'raw_text':'x','api_key':'PRIVATE'}),('ai_draft',{'raw_text':''}),
                ('ai_draft',{'raw_text':'x'*100001}),('ai_draft',{'raw_text':4}),
                ('ai_draft',{'raw_text':'x','images':[image]*5}),
                ('ai_draft',{'raw_text':'x','images':[dict(image,filename='PRIVATE')]}),
                ('ai_draft',{'raw_text':'x','title':'x'*121})]:
            with self.subTest(operation=operation,bodykeys=list(body)):
                with self.assertRaisesRegex(FeedbackError,'invalid_request'):
                    self.client.call(operation,body=body)
        for item,code in [(dict(image,data_base64='not base64!'),'invalid_attachment'),
                          (dict(image,mime='text/html'),'invalid_attachment'),
                          (dict(image,data_base64=base64.b64encode(PNG+b'x'*AI_IMAGE_LIMIT).decode()),'image_too_large')]:
            with self.assertRaisesRegex(FeedbackError,code):
                self.client.call('ai_draft',body={'raw_text':'x','images':[item]})
        with self.assertRaisesRegex(FeedbackError,'invalid_request'):
            self.client.call('ai_status',query={'url':'https://evil.example'})
        self.assertEqual(self.calls,[])

    def test_ai_payload_budget_is_separate_from_existing_feedback(self):
        self.payload=AI_DRAFT
        image={'mime':'image/png','data_base64':base64.b64encode(PNG+b'x'*(600*1024)).decode()}
        response,value=self.drive('ai_draft',self.request({'raw_text':'x','images':[image]},method='POST'))
        self.assertEqual(response.status_code,200);self.assertGreater(len(self.calls[-1].data),BODY_LIMIT)
        before=len(self.calls)
        response,value=self.drive('ai_draft',self.request(b' '* (AI_BODY_LIMIT+1),method='POST'))
        self.assertEqual(response.status_code,413);self.assertEqual(len(self.calls),before)
        response,value=self.drive('create_issue',self.request(b' '*(BODY_LIMIT+1),method='POST'))
        self.assertEqual(response.status_code,413);self.assertEqual(len(self.calls),before)

    def test_ai_output_is_strict_and_old_server_is_never_fake_success(self):
        for payload in [dict(AI_DRAFT,draft=dict(AI_DRAFT['draft'],category='arbitrary')),
                        dict(AI_DRAFT,draft=dict(AI_DRAFT['draft'],summary='')),
                        dict(AI_DRAFT,profile=dict(AI_PROFILE,vision=1)),dict(AI_DRAFT,warnings=['x']*9),
                        dict(AI_DRAFT,warnings=['x'*301])]:
            self.payload=payload
            with self.assertRaisesRegex(FeedbackError,'invalid_feedback_response'):
                self.client.call('ai_draft',body={'raw_text':'x'})
        self.upstream_error(404)
        response,value=self.drive('ai_status',self.request())
        self.assertEqual(response.status_code,503);self.assertEqual(value['error']['code'],'feature_upgrade_required')
        self.assertNotIn('PRIVATE',json.dumps(value))

    def test_ai_member_profile_denial_and_provider_errors_are_sanitized(self):
        for status,code in [(403,'forbidden'),(503,'ai_unavailable'),(429,'ai_busy'),
                            (400,'vision_not_supported'),(504,'ai_timeout'),(502,'ai_provider_failed'),
                            (502,'invalid_ai_response')]:
            stream=io.BytesIO(json.dumps({'error':{'code':code,'message':'PRIVATE_KEY_RAW'}}).encode())
            self.error=HTTPError('https://gateway.example',status,'PRIVATE',{},stream)
            operation='ai_profile' if status==403 else 'ai_draft'
            body={'profile_id':'vision-main'} if status==403 else {'raw_text':'x'}
            response,value=self.drive(operation,self.request(body,method='POST'))
            self.assertEqual(response.status_code,status);self.assertEqual(value['error']['code'],code)
            self.assertNotIn('PRIVATE',json.dumps(value));self.assertTrue(stream.closed)

    def test_ai_native_gate_and_before_after_identity_guards(self):
        self.payload=AI_DRAFT
        response,value=self.drive('ai_draft',self.request({'raw_text':'x'},method='POST'),allowed=False)
        self.assertEqual(response.status_code,403);self.assertEqual(self.calls,[])
        response,value=self.drive('ai_draft',self.request({'raw_text':'x'},method='POST',during_body=self.change_account))
        self.assertEqual(response.status_code,409);self.assertEqual(self.calls,[])
        self.during=lambda:self.gate.invalidate('logout')
        response,value=self.drive('ai_draft',self.request({'raw_text':'x'},method='POST'))
        self.assertEqual(response.status_code,401);self.assertNotIn('draft',value)
        self.gate.authenticated=True
        def third_account():
            self.change_account()
            current=self.store._read()
            current['account_session']['user']=dict(USER,id='d'*32,username='third')
            self.store._write(current)
        self.during=third_account
        response,value=self.drive('ai_draft',self.request({'raw_text':'x'},method='POST'))
        self.assertEqual(response.status_code,409);self.assertNotIn('draft',value)

    def test_withdraw_route_strict_payload_and_public_dto(self):
        self.payload={'issue':dict(ISSUE,withdrawn=True,withdrawn_at=123,can_withdraw=True,
                                   raw_text='PRIVATE',source_name='PRIVATE')}
        response,value=self.drive('withdraw',self.request({'withdrawn':True,'expected_version':1},method='POST'),ISSUE['id'])
        self.assertEqual(response.status_code,200)
        self.assertTrue(value['issue']['withdrawn']);self.assertEqual(value['issue']['withdrawn_at'],123)
        self.assertTrue(value['issue']['can_withdraw']);self.assertNotIn('PRIVATE',json.dumps(value))
        self.assertEqual(self.calls[-1].full_url,'https://gateway.example/api/feedback/issues/'+ISSUE['id']+'/withdraw')
        self.assertEqual(self.calls[-1].get_method(),'POST')
        self.assertEqual(json.loads(self.calls[-1].data),{'withdrawn':True,'expected_version':1})
        for body in ({},None,{'withdrawn':1},{'withdrawn':'false'},{'withdrawn':False,'owner_id':USER['id']}):
            with self.assertRaisesRegex(FeedbackError,'invalid_request'):
                self.client.call('withdraw',ident=ISSUE['id'],body=body)
        self.assertEqual(len(self.calls),2)
        self.payload={'issue':ISSUE}
        with self.assertRaisesRegex(FeedbackError,'invalid_feedback_response'):
            self.client.call('withdraw',ident=ISSUE['id'],body={'withdrawn':True,'expected_version':1})
        self.payload={'items':[],'total':0,'offset':0,'limit':10}
        self.client.call('issues',query={'view':'withdrawn'})
        self.assertIn('view=withdrawn',self.calls[-1].full_url)

    def test_v2_does_not_invent_withdrawal_capability_and_v3_is_strict(self):
        self.assertFalse(self.client.call('issue',ident=ISSUE['id'])['issue']['can_withdraw'])
        for fields in ({'withdrawn':True}, {'withdrawn':True,'withdrawn_at':None,'can_withdraw':True},
                       {'withdrawn':False,'withdrawn_at':123,'can_withdraw':False},
                       {'withdrawn':False,'withdrawn_at':None,'can_withdraw':1}):
            self.payload={'issue':dict(ISSUE,**fields)}
            with self.assertRaisesRegex(FeedbackError,'invalid_feedback_response'):
                self.client.call('issue',ident=ISSUE['id'])

    def test_withdraw_requires_native_gate_and_retains_identity_race_guards(self):
        request=self.request({'withdrawn':True,'expected_version':1},method='POST')
        response,value=self.drive('withdraw',request,ISSUE['id'],allowed=False)
        self.assertEqual(response.status_code,403);self.assertEqual(self.calls,[])
        self.gate.authenticated=False
        response,value=self.drive('withdraw',self.request({'withdrawn':True,'expected_version':1},method='POST'),ISSUE['id'])
        self.assertEqual(response.status_code,401);self.assertEqual(self.calls,[])
        self.gate.authenticated=True
        response,value=self.drive('withdraw',self.request({'withdrawn':True,'expected_version':1},method='POST',during_body=self.change_account),ISSUE['id'])
        self.assertEqual(response.status_code,409);self.assertEqual(self.calls,[])

    def test_withdraw_discards_response_after_logout_or_account_switch(self):
        self.payload={'issue':dict(ISSUE,withdrawn=True,withdrawn_at=123,can_withdraw=True)}
        self.during=lambda:self.gate.invalidate('logout')
        response,value=self.drive('withdraw',self.request({'withdrawn':True,'expected_version':1},method='POST'),ISSUE['id'])
        self.assertEqual(response.status_code,401);self.assertNotIn('issue',value)
        self.gate.authenticated=True;self.during=self.change_account
        response,value=self.drive('withdraw',self.request({'withdrawn':True,'expected_version':1},method='POST'),ISSUE['id'])
        self.assertEqual(response.status_code,409);self.assertNotIn('issue',value)

    def test_withdrawn_error_is_explanatory_and_does_not_leak_remote_text(self):
        stream=io.BytesIO(b'{"error":{"code":"issue_withdrawn","message":"PRIVATE"}}')
        self.error=HTTPError('https://gateway.example',409,'SECRET',{},stream)
        response,value=self.drive('status',self.request({'status':'resolved','expected_version':1},method='POST'),ISSUE['id'])
        self.assertEqual(response.status_code,409);self.assertEqual(value['error']['code'],'issue_withdrawn')
        self.assertIn('Restore',value['error']['message']);self.assertNotIn('PRIVATE',json.dumps(value))
        self.assertTrue(stream.closed)

    def test_tls_failure_invalidates_only_the_request_login_generation(self):
        self.error=ssl.SSLError('PRIVATE certificate details')
        response,value=self.drive('issue',self.request(),ISSUE['id'])
        self.assertEqual(response.status_code,502);self.assertEqual(value['error']['code'],'tls_error')
        self.assertFalse(self.gate.authenticated);self.assertEqual(self.gate.reason,'tls_error')
        self.assertNotIn('PRIVATE',json.dumps(value))
        self.gate.authenticated=True;self.gate.reason=''
        def newer_login():
            with self.gate.lock:self.gate.generation+=1
        self.during=newer_login
        response,value=self.drive('issue',self.request(),ISSUE['id'])
        self.assertEqual(response.status_code,502);self.assertEqual(value['error']['code'],'tls_error')
        self.assertTrue(self.gate.authenticated);self.assertEqual(self.gate.reason,'')

    def test_legacy_or_expired_account_never_sends_master_token(self):
        for change in ('legacy','expired'):
            value = self.store._read()
            if change == 'legacy': value['auth_mode'] = 'legacy'
            else: value['auth_mode']='account'; value['account_session']['expires_at']=0
            self.store._write(value)
            with self.assertRaisesRegex(FeedbackError,'session_expired'): self.client.call('overview')
        self.assertEqual(self.calls,[])

    def test_creation_is_explicit_idempotent_shape_and_rejects_owner_injection(self):
        self.payload={'issue':ISSUE,'created':True}
        result=self.client.call('create',body=CREATE)
        self.assertTrue(result['created']); self.assertEqual(self.calls[-1].get_method(),'POST')
        self.assertEqual(json.loads(self.calls[-1].data),CREATE)
        for body in (dict(CREATE,owner_id='c'*32),dict(CREATE,summary=''),dict(CREATE,source_name='../secret.txt'),
                     dict(CREATE,raw_text='界'*90000),dict(CREATE,category='arbitrary')):
            with self.assertRaisesRegex(FeedbackError,'invalid_request'): self.client.call('create',body=body)
        self.assertEqual(len(self.calls),1)

    def test_operation_paths_queries_and_week_filter_are_closed(self):
        self.payload={'items':[ISSUE],'total':1,'offset':0,'limit':10}
        self.client.call('issues',query={'q':'Bluetooth & YA70','week':'2026-11-23','limit':'10'})
        self.assertIn('q=Bluetooth+%26+YA70',self.calls[0].full_url)
        for operation,options in [('https://evil.example',{}),('raw',{'ident':'../accounts'}),
              ('issues',{'query':{'owner_id':'x'}}),('issues',{'query':{'limit':'11'}}),
              ('issues',{'query':{'week':'2026-11-24'}}),('weekly_report',{'ident':'week_2026-11-24'})]:
            with self.assertRaisesRegex(FeedbackError,'invalid_request'): self.client.call(operation,**options)
        self.assertEqual(len(self.calls),1)

    def test_raw_is_a_separate_uncached_request_and_remote_denial_is_sanitized(self):
        self.payload={'id':ISSUE['id'],'raw_text':'Private 内容','raw_bytes':len('Private 内容'.encode()),
                      'source_name':'chat.txt','source':'chat_import','token':SESSION}
        before=self.store.file.read_bytes()
        result=self.client.call('raw',ident=ISSUE['id'])
        self.assertEqual(result['raw_text'],'Private 内容'); self.assertNotIn('token',result)
        self.assertEqual(self.store.file.read_bytes(),before)
        self.upstream_error(403)
        response,value=self.drive('raw',self.request(),ISSUE['id'])
        self.assertEqual(response.status_code,403); self.assertEqual(value['error']['code'],'forbidden')
        self.assertNotIn('PRIVATE',json.dumps(value)); self.assertTrue(self.last_stream.closed)
        self.assertEqual(response.headers['cache-control'],'no-store')

    def test_private_transcript_budget_is_separate_from_public_json_and_image_limits(self):
        raw='x'*(200*1024)
        self.payload={'id':ISSUE['id'],'raw_text':raw,'raw_bytes':len(raw),'source_name':'chat.txt','source':'chat_import'}
        self.assertEqual(self.client.call('raw',ident=ISSUE['id'])['raw_bytes'],len(raw))
        self.payload={'items':[dict(ISSUE,summary='x'*1200)]*10,'total':10,'offset':0,'limit':10,
                      'PRIVATE_EXTRA':'x'*(RESPONSE_LIMIT+1)}
        with self.assertRaisesRegex(FeedbackError,'invalid_feedback_response'):self.client.call('issues')

    def test_weekly_projection_contains_only_public_evidence(self):
        report=dict(META,counts=COUNTS,categories=[{'category':'bug','count':1}],products=[],
            questions=[{'title':'Title','summary':'Public summary','category':'bug','product':'YA70',
                'count':1,'source_issue_ids':[ISSUE['id']],'raw_text':'PRIVATE'}],summary_text='Public weekly summary',
            source_issue_ids=[ISSUE['id']],source_issue_count=1,source_ids_truncated=False,
            questions_truncated=False,question_group_count=1,
            raw_text='PRIVATE',source_name='PRIVATE_FILE')
        self.payload={'report':report}
        result=self.client.call('weekly_report',ident=META['id'])
        self.assertNotIn('PRIVATE',json.dumps(result)); self.assertEqual(result['report']['method'],'rules-v1')
        self.assertEqual(result['report']['source_issue_ids'],[ISSUE['id']])
        self.assertFalse(result['report']['questions_truncated']);self.assertEqual(result['report']['question_group_count'],1)
        self.payload={'report':dict(report,filtered_withdrawn=True,projection='current_visible')}
        result=self.client.call('weekly_report',ident=META['id'])['report']
        self.assertTrue(result['filtered_withdrawn']);self.assertEqual(result['projection'],'current_visible')
        self.assertEqual(result['generated_at'],report['generated_at']);self.assertNotIn('PRIVATE',json.dumps(result))
        for fields in ({'projection':'current_visible'}, {'projection':'current_visible','filtered_withdrawn':False},
                       {'projection':'snapshot','filtered_withdrawn':True},{'projection':'private','filtered_withdrawn':True}):
            self.payload={'report':dict(report,**fields)}
            with self.assertRaisesRegex(FeedbackError,'invalid_feedback_response'):
                self.client.call('weekly_report',ident=META['id'])

    def weekly_ai_fixture(self):
        report=dict(META,counts=COUNTS,categories=[],products=[],questions=[],summary_text='Rules summary',
            source_issue_ids=[ISSUE['id']],source_issue_count=1,source_ids_truncated=False,
            questions_truncated=False,question_group_count=0)
        ai={'status':'ready','method':'model-v1','generated_at':123,'profile':dict(AI_PROFILE),
            'source_issue_ids':[ISSUE['id']],
            'coverage':{'total_issue_count':1,'included_issue_count':1,'truncated':False},
            'summary':{'overview':'Public overview',
                'highlights':[{'text':'Public pattern','source_issue_ids':[ISSUE['id']]}],
                'recommendations':[{'text':'Review this pattern','source_issue_ids':[ISSUE['id']]}]}}
        return report,ai

    def test_weekly_ai_optional_projection_retains_rules_and_strips_unknown_fields(self):
        report,ai=self.weekly_ai_fixture()
        self.payload={'report':report}
        old=self.client.call('weekly_report',ident=META['id'])['report']
        self.assertNotIn('ai',old)
        ai['raw_text']='PRIVATE';ai['profile']['api_key']='PRIVATE'
        ai['summary']['source_name']='PRIVATE'
        ai['summary']['highlights'][0]['image']='PRIVATE'
        self.payload={'report':dict(report,ai=ai)}
        value=self.client.call('weekly_report',ident=META['id'])['report']
        self.assertEqual({key:item for key,item in value.items() if key!='ai'},old)
        self.assertEqual(value['ai']['status'],'ready');self.assertNotIn('PRIVATE',json.dumps(value))
        self.assertEqual(value['ai']['source_issue_ids'],[ISSUE['id']])
        self.payload={'items':[dict(META,ai=ai)],'total':1,'offset':0,'limit':10}
        listing=self.client.call('weekly_reports')['items'][0]
        self.assertNotIn('ai',listing);self.assertNotIn('Public overview',json.dumps(listing))

    def test_invalid_weekly_ai_fails_closed_without_hiding_rules_report(self):
        report,ai=self.weekly_ai_fixture()
        variants=[None,{'status':'unknown'},dict(ai,profile=None),dict(ai,method='PRIVATE'),
            dict(ai,generated_at='PRIVATE'),dict(ai,source_issue_ids=['c'*32]),
            dict(ai,coverage={'total_issue_count':1,'included_issue_count':0,'truncated':False}),
            dict(ai,summary=dict(ai['summary'],overview='x'*1201)),
            dict(ai,summary=dict(ai['summary'],highlights=[{'text':'PRIVATE','source_issue_ids':['c'*32]}])),
            dict(ai,summary=dict(ai['summary'],recommendations=[{'text':'PRIVATE','source_issue_ids':[]}]))]
        for invalid in variants:
            with self.subTest(kind=type(invalid).__name__):
                self.payload={'report':dict(report,ai=invalid)}
                value=self.client.call('weekly_report',ident=META['id'])['report']
                self.assertEqual(value['summary_text'],'Rules summary')
                self.assertEqual(value['ai']['status'],'failed');self.assertIsNone(value['ai']['summary'])
                self.assertIsNone(value['ai']['profile']);self.assertEqual(value['ai']['source_issue_ids'],[])
                self.assertNotIn('PRIVATE',json.dumps(value))

    def test_weekly_ai_nonready_statuses_and_withdrawn_projection_hide_old_narrative(self):
        report,ai=self.weekly_ai_fixture()
        for status in ('pending','not_enabled','empty','failed','stale'):
            self.payload={'report':dict(report,ai=dict(ai,status=status,summary=None))}
            value=self.client.call('weekly_report',ident=META['id'])['report']
            self.assertEqual(value['ai']['status'],status);self.assertIsNone(value['ai']['summary'])
            self.assertEqual(value['method'],'rules-v1');self.assertEqual(value['model_status'],'not_enabled')
        ai['summary']['overview']='WITHDRAWN_NARRATIVE'
        self.payload={'report':dict(report,ai=ai,filtered_withdrawn=True,projection='current_visible')}
        value=self.client.call('weekly_report',ident=META['id'])['report']
        self.assertEqual(value['ai']['status'],'stale');self.assertIsNone(value['ai']['profile'])
        self.assertEqual(value['ai']['source_issue_ids'],[]);self.assertNotIn('WITHDRAWN_NARRATIVE',json.dumps(value))
        self.assertEqual(value['generated_at'],report['generated_at'])

    def test_actual_gateway_sqlite_dtos_match_all_desktop_bridge_operations(self):
        from data_gateway.feedback import Feedback
        class Accounts:
            database=self.store.folder/'separate-accounts.sqlite3'
            @contextmanager
            def _db(self):
                with closing(sqlite3.connect(self.database)) as db:
                    db.row_factory=sqlite3.Row
                    yield db
            def _session(self, db, token):
                if token != SESSION: raise AssertionError('Only a personal token may be used')
                return USER
        with closing(sqlite3.connect(Accounts.database)) as db,db:
            db.execute('CREATE TABLE account_users(id TEXT,username TEXT,display_name TEXT,active INTEGER)')
            db.execute('INSERT INTO account_users VALUES(?,?,?,1)',(USER['id'],USER['username'],USER['display_name']))
        now=[int(datetime(2026,11,24,12,tzinfo=timezone.utc).timestamp())]
        remote=Feedback(self.store.folder/'feedback.sqlite3',Accounts(),clock=lambda:now[0])
        create_body={**CREATE,'product':''} # No administrator-maintained model options yet.
        self.payload=remote.create(SESSION,create_body)
        created=self.client.call('create',body=create_body);ident=created['issue']['id']
        self.payload=remote.overview(SESSION);self.assertTrue(self.client.call('overview')['enabled'])
        self.payload=remote.issues(SESSION,{})
        self.assertEqual(self.client.call('issues')['items'][0]['id'],ident)
        self.payload=remote.issue(SESSION,ident)
        self.assertEqual(self.client.call('issue',ident=ident)['issue']['id'],ident)
        self.payload=remote.issue(SESSION,ident,raw=True)
        self.assertEqual(self.client.call('raw',ident=ident)['raw_text'],CREATE['raw_text'])
        self.payload=remote.assignees(SESSION)
        self.assertEqual(self.client.call('assignees'),{'items':[ISSUE['author']]})
        expected=remote.issue(SESSION,ident)['issue']['version']
        self.payload=remote.manage(SESSION,ident,{'priority':'P0','assignee_id':USER['id']})
        managed=self.client.call('manage',ident=ident,body={'priority':'P0','assignee_id':USER['id'],'expected_version':expected})['issue']
        self.assertEqual(managed['priority'],'P0');self.assertEqual(managed['assignee']['id'],USER['id'])
        from PIL import Image
        image_buffer=io.BytesIO();Image.new('RGB',(2,2),color=(1,2,3)).save(image_buffer,format='PNG');image=image_buffer.getvalue()
        client_id='attachment_request_actual_0123456789'
        self.payload=remote.upload_attachment(SESSION,ident,client_id,image,'image/png')
        attached=self.client.call('upload_attachment',ident=ident,body=image,content_type='image/png',attachment_id=client_id)
        self.assertTrue(attached['created']);aid=attached['attachment']['id']
        self.payload=remote.upload_attachment(SESSION,ident,client_id,image,'image/png')
        repeated=self.client.call('upload_attachment',ident=ident,body=image,content_type='image/png',attachment_id=client_id)
        self.assertFalse(repeated['created']);self.assertEqual(repeated['attachment']['id'],aid)
        self.payload=remote.attachments(SESSION,ident)
        self.assertEqual(len(self.client.call('attachments',ident=ident)['items']),1)
        downloaded=remote.attachment(SESSION,ident,aid)
        self.response_body=downloaded['data'];self.response_headers={'Content-Type':downloaded['mime']}
        blob=self.client.call('image',ident=ident,attachment_ident=aid)
        self.assertEqual(blob.data,image);self.assertEqual(blob.content_type,'image/png')
        self.response_body=None;self.response_headers={'Content-Type':'application/json'}
        expected=remote.issue(SESSION,ident)['issue']['version']
        self.payload=remote.set_status(SESSION,ident,'resolved')
        self.assertEqual(self.client.call('status',ident=ident,body={'status':'resolved','expected_version':expected})['issue']['status'],'resolved')
        now[0]=int(datetime(2026,12,2,12,tzinfo=timezone.utc).timestamp())
        report=remote.generate_week('2026-11-23')
        self.payload=remote.reports(SESSION,{})
        self.assertEqual(self.client.call('weekly_reports')['items'][0]['id'],report['id'])
        self.payload=remote.report(SESSION,report['id'])
        result=self.client.call('weekly_report',ident=report['id'])['report']
        self.assertEqual(result['source_issue_ids'],[ident]);self.assertEqual(result['question_group_count'],1)
        self.assertNotIn(CREATE['raw_text'],json.dumps(result));self.assertNotIn(CREATE['source_name'],json.dumps(result))
        expected=remote.issue(SESSION,ident)['issue']['version']
        self.payload=remote.withdraw(SESSION,ident,{'withdrawn':True})
        self.assertTrue(self.client.call('withdraw',ident=ident,body={'withdrawn':True,'expected_version':expected})['issue']['withdrawn'])
        self.payload=remote.issues(SESSION,{})
        self.assertEqual(self.client.call('issues')['total'],0)
        self.payload=remote.issues(SESSION,{'view':'withdrawn'})
        self.assertEqual(self.client.call('issues',query={'view':'withdrawn'})['items'][0]['id'],ident)
        self.payload=remote.report(SESSION,report['id'])
        projected=self.client.call('weekly_report',ident=report['id'])['report']
        self.assertTrue(projected['filtered_withdrawn']);self.assertEqual(projected['projection'],'current_visible')
        self.assertEqual(projected['generated_at'],result['generated_at'])
        self.assertEqual(projected['source_issue_ids'],[]);self.assertNotIn(CREATE['title'],json.dumps(projected))
        expected=remote.issue(SESSION,ident)['issue']['version']
        self.payload=remote.withdraw(SESSION,ident,{'withdrawn':False})
        self.assertFalse(self.client.call('withdraw',ident=ident,body={'withdrawn':False,'expected_version':expected})['issue']['withdrawn'])
        expected=remote.issue(SESSION,ident)['issue']['version']
        self.payload=remote.manage(SESSION,ident,{'archived':True})
        self.assertTrue(self.client.call('manage',ident=ident,body={'archived':True,'expected_version':expected})['issue']['archived'])
        self.payload=remote.overview(SESSION)
        self.assertEqual(self.client.call('overview')['counts']['total'],0)

    def test_old_server_overview_and_missing_issue_are_distinct(self):
        self.upstream_error(404)
        with self.assertRaisesRegex(FeedbackError,'feature_upgrade_required'): self.client.call('overview')
        self.upstream_error(404)
        with self.assertRaisesRegex(FeedbackError,'not_found'): self.client.call('issue',ident=ISSUE['id'])

    def test_tls_redirect_invalid_or_oversized_response_never_leaks_credentials(self):
        for error,code in [(ssl.SSLError('PRIVATE'),'tls_error'),(URLError(TimeoutError()),'timeout')]:
            self.error=error
            with self.assertRaisesRegex(FeedbackError,code):self.client.call('overview')
        self.upstream_error(302)
        with self.assertRaisesRegex(FeedbackError,'connection_failed'):self.client.call('overview')
        self.error=None; self.response_body=b'X'*(RESPONSE_LIMIT+1)
        with self.assertRaisesRegex(FeedbackError,'invalid_feedback_response'):self.client.call('overview')
        self.response_body=b'[]'
        with self.assertRaisesRegex(FeedbackError,'invalid_feedback_response'):self.client.call('overview')

    def test_true_401_revokes_only_matching_account_and_invalidates_gate(self):
        self.upstream_error(401)
        response,value=self.drive('issue',self.request(),ISSUE['id'])
        self.assertEqual(response.status_code,401); self.assertEqual(value['error']['code'],'session_expired')
        self.assertFalse(self.store.status()['account']['authenticated']); self.assertTrue(self.store.status()['token_saved'])
        self.assertEqual(self.gate.reason,'session_expired'); self.assertTrue(self.last_stream.closed)

    def test_inflight_account_switch_cannot_return_prior_private_record(self):
        self.payload={'id':ISSUE['id'],'raw_text':'PRIVATE','raw_bytes':7,'source_name':'x.txt','source':'chat_import'}
        self.during=lambda:self.store.save({'url':'https://other.example','auth_mode':'account','token':''})
        with self.assertRaisesRegex(FeedbackError,'settings_changed'): self.client.call('raw',ident=ISSUE['id'])

    def change_account(self):
        value=self.store._read();value['account_session']['token_encrypted']=base64.b64encode(protect(('acct_'+'n'*64).encode())).decode()
        value['account_session']['user']=dict(USER,id='c'*32,username='other')
        self.store._write(value);self.gate.generation+=1

    def test_stale_old_account_401_never_revokes_new_account_or_gate(self):
        self.upstream_error(401);self.during=self.change_account
        response,value=self.drive('issue',self.request(),ISSUE['id'])
        self.assertEqual(response.status_code,409);self.assertEqual(value['error']['code'],'settings_changed')
        self.assertTrue(self.gate.authenticated);self.assertTrue(self.store.status()['account']['authenticated'])
        self.assertEqual(self.store.status()['account']['user']['username'],'other')

    def test_late_session_error_delivery_cannot_invalidate_fresh_login(self):
        def late_error(*args,**kwargs):
            self.change_account()
            raise FeedbackError('session_expired',401)
        with patch.object(FeedbackClient,'call',late_error):
            response,_=self.drive('issue',self.request(),ISSUE['id'])
        self.assertEqual(response.status_code,401)
        self.assertTrue(self.gate.authenticated);self.assertTrue(self.store.status()['account']['authenticated'])

    def test_upload_body_cannot_transfer_old_members_submission_to_new_login(self):
        self.payload={'issue':ISSUE,'created':True}
        response,value=self.drive('create_issue',self.request(CREATE,method='POST',during_body=self.change_account))
        self.assertEqual(response.status_code,409);self.assertEqual(value['error']['code'],'settings_changed')
        self.assertEqual(self.calls,[]);self.assertTrue(self.gate.authenticated)

    def test_upload_body_gate_change_with_same_credential_still_stops_before_network(self):
        def revoke(): self.gate.generation+=1
        response,value=self.drive('create_issue',self.request(CREATE,method='POST',during_body=revoke))
        self.assertEqual(response.status_code,401);self.assertEqual(value['error']['code'],'desktop_login_required')
        self.assertEqual(self.calls,[])

    def test_me_revision_refresh_without_credential_change_does_not_spuriously_cancel(self):
        self.during=lambda:self.store._write(self.store._read())
        self.assertEqual(self.client.call('issue',ident=ISSUE['id'])['issue']['id'],ISSUE['id'])

    def test_native_gate_and_logout_generation_are_checked_before_and_after_io(self):
        response,_=self.drive('issue',self.request(),ISSUE['id'],allowed=False)
        self.assertEqual(response.status_code,403);self.assertEqual(self.calls,[])
        self.gate.authenticated=False
        response,_=self.drive('issue',self.request(),ISSUE['id'])
        self.assertEqual(response.status_code,401);self.assertEqual(self.calls,[])
        self.gate.authenticated=True
        def changed_generation():self.gate.generation+=1
        self.during=changed_generation
        response,value=self.drive('issue',self.request(),ISSUE['id'])
        self.assertEqual(response.status_code,401);self.assertNotIn('issue',value)

    def test_oversized_body_duplicate_query_and_wrong_shape_stop_before_network(self):
        response,_=self.drive('create_issue',self.request({'raw_text':'x'*(BODY_LIMIT+1)},method='POST'))
        self.assertEqual(response.status_code,413)
        response,_=self.drive('issues',self.request(query=b'limit=1&limit=2'))
        self.assertEqual(response.status_code,400)
        response,_=self.drive('create_issue',self.request(dict(CREATE,owner_id=USER['id']),method='POST'))
        self.assertEqual(response.status_code,400);self.assertEqual(self.calls,[])

    def test_v2_issue_preserves_missing_raw_vs_restricted_raw_and_private_attachment_count_only(self):
        self.payload={'issue':dict(ISSUE,has_raw=True,can_view_raw=False,can_manage=False,attachment_count=2,
            assignee=ISSUE['author'],priority='P0',attachment_names=['PRIVATE.png'],raw_text='PRIVATE')}
        result=self.client.call('issue',ident=ISSUE['id'])['issue']
        self.assertTrue(result['has_raw']);self.assertFalse(result['can_view_raw']);self.assertEqual(result['attachment_count'],2)
        self.assertEqual(result['priority'],'P0');self.assertEqual(result['assignee'],ISSUE['author'])
        self.assertNotIn('PRIVATE',json.dumps(result))
        self.payload={'issue':dict(ISSUE,has_raw=False,can_view_raw=False)}
        self.assertFalse(self.client.call('issue',ident=ISSUE['id'])['issue']['has_raw'])

    def test_schema1_overview_never_fabricates_v2_statistics_or_authority(self):
        self.payload={'enabled':True,'counts':COUNTS,'categories':[],'products':[],'latest_weekly_report_id':None}
        with self.assertRaisesRegex(FeedbackError,'feature_upgrade_required'):self.client.call('overview')
        self.payload.update(schema_version=2,current_user=USER,counts=dict(COUNTS,unassigned=1,high_priority_open=0),priorities=[{'priority':'P2','count':1}],
                            assignees=[{'assignee':None,'count':1}],trend=[{'date':'2026-12-02','count':1,'resolved':0}],trend_bucket='day')
        result=self.client.call('overview',query={'range':'7d'})
        self.assertEqual(result['schema_version'],2);self.assertEqual(result['current_user'],USER)
        self.payload['schema_version']=3
        self.assertEqual(self.client.call('overview')['schema_version'],3)
        self.assertEqual(result['counts']['unassigned'],1);self.assertEqual(result['trend'][0]['count'],1)
        self.assertNotIn('resolution_unknown_count',result)
        self.payload.update(trend_bucket='year',resolution_unknown_count=2)
        result=self.client.call('overview',query={'range':'all'})
        self.assertEqual(result['trend_bucket'],'year');self.assertEqual(result['resolution_unknown_count'],2)

    def test_custom_range_priority_assignment_and_view_queries_are_validated(self):
        self.payload={'items':[ISSUE],'total':1,'offset':0,'limit':8}
        self.client.call('issues',query={'range':'custom','date_from':'2026-11-01','date_to':'2026-12-02','product':'YA70',
            'priority':'P0','assignee_id':USER['id'],'view':'assigned'})
        self.assertIn('date_from=2026-11-01',self.calls[-1].full_url)
        for query in ({'range':'custom','date_from':'2026-12-02','date_to':'2026-11-01'},
                      {'date_from':'2026-11-01'},{'range':'custom','date_from':'2026-02-30','date_to':'2026-12-01'},
                      {'priority':'urgent'},{'view':'private'},{'assignee_id':'../admin'}):
            with self.assertRaisesRegex(FeedbackError,'invalid_request'):self.client.call('issues',query=query)
        self.assertEqual(len(self.calls),1)
        self.client.call('issues',query={'priority':'high','assignee_id':'unassigned'})
        self.assertIn('priority=high',self.calls[-1].full_url)

    def test_manage_and_assignees_use_distinct_closed_routes_and_no_account_management_fields(self):
        self.payload={'issue':dict(ISSUE,priority='P0',assignee=ISSUE['author'],archived=True)}
        result=self.client.call('manage',ident=ISSUE['id'],body={'priority':'P0','assignee_id':USER['id'],'archived':True,'expected_version':1})
        self.assertTrue(result['issue']['archived']);self.assertTrue(self.calls[-1].full_url.endswith('/manage'))
        for body in ({},{'archived':1},{'owner_id':USER['id']},{'assignee_id':'../accounts'}):
            with self.assertRaisesRegex(FeedbackError,'invalid_request'):self.client.call('manage',ident=ISSUE['id'],body=body)
        self.payload={'items':[dict(USER,password='PRIVATE')]}
        self.assertEqual(self.client.call('assignees'),{'items':[ISSUE['author']]})
        self.assertTrue(self.calls[-1].full_url.endswith('/api/feedback/assignees'))

    def test_binary_image_upload_keeps_idempotency_and_does_not_use_json_or_global_body_limit(self):
        image=PNG+b'X'*(BODY_LIMIT+1)
        self.payload={'attachment':dict(ATTACHMENT,bytes=len(image),filename='PRIVATE.png'),'created':False}
        result=self.client.call('upload_attachment',ident=ISSUE['id'],body=image,content_type='image/png',attachment_id=CREATE['client_id'])
        request=self.calls[-1]
        self.assertEqual(request.data,image);self.assertEqual(request.get_header('Content-type'),'image/png')
        self.assertEqual(request.get_header('X-attachment-id'),CREATE['client_id'])
        self.assertTrue(request.full_url.endswith('/issues/'+ISSUE['id']+'/attachments'))
        self.assertFalse(result['created']);self.assertNotIn('filename',result['attachment'])
        self.client.call('upload_attachment',ident=ISSUE['id'],body=image,content_type='image/png',attachment_id=CREATE['client_id'])
        self.assertEqual(self.calls[-1].get_header('X-attachment-id'),self.calls[-2].get_header('X-attachment-id'))

    def test_invalid_image_magic_svg_or_excess_size_is_rejected_before_network(self):
        for image,mime in [(b'<svg onload="alert(1)"/>','image/svg+xml'),(b'<html>PRIVATE</html>','image/png'),(PNG,'image/webp')]:
            with self.assertRaises(FeedbackError) as error:
                self.client.call('upload_attachment',ident=ISSUE['id'],body=image,content_type=mime,attachment_id=CREATE['client_id'])
            self.assertEqual(error.exception.code,'invalid_attachment')
        with self.assertRaisesRegex(FeedbackError,'image_too_large'):
            self.client.call('upload_attachment',ident=ISSUE['id'],body=PNG+b'X'*IMAGE_LIMIT,content_type='image/png',attachment_id=CREATE['client_id'])
        self.assertEqual(self.calls,[])

    def test_image_metadata_and_binary_download_are_private_and_never_return_paths(self):
        self.payload={'items':[dict(ATTACHMENT,url='file:///PRIVATE.png',path='PRIVATE')]}
        self.assertEqual(self.client.call('attachments',ident=ISSUE['id']),{'items':[ATTACHMENT]})
        self.response_body=PNG;self.response_headers={'Content-Type':'image/png'}
        response,value=self.drive('image',self.request(),ISSUE['id'],ATTACHMENT['id'])
        self.assertEqual(value,PNG);self.assertEqual(response.headers['content-type'],'image/png')
        self.assertEqual(response.headers['cache-control'],'no-store');self.assertEqual(response.headers['x-content-type-options'],'nosniff')
        self.assertNotIn('content-disposition',response.headers)
        self.assertIn('sandbox',response.headers['content-security-policy'])
        self.during=self.change_account
        response,value=self.drive('image',self.request(),ISSUE['id'],ATTACHMENT['id'])
        self.assertEqual(response.status_code,409);self.assertNotIsInstance(value,bytes)

    def test_image_upload_body_account_switch_and_metadata_denial_do_not_expose_data(self):
        self.payload={'attachment':ATTACHMENT,'created':True}
        response,value=self.drive('upload_attachment',self.request(PNG,method='POST',content_type='image/png',
            attachment_id=CREATE['client_id'],during_body=self.change_account),ISSUE['id'])
        self.assertEqual(response.status_code,409);self.assertEqual(self.calls,[])
        self.upstream_error(403)
        response,value=self.drive('attachments',self.request(),ISSUE['id'])
        self.assertEqual(response.status_code,403);self.assertNotIn('PRIVATE',json.dumps(value))

    def test_binary_response_type_and_length_are_bounded_and_error_text_is_sanitized(self):
        self.response_body=b'<html>PRIVATE</html>';self.response_headers={'Content-Type':'text/html'}
        with self.assertRaisesRegex(FeedbackError,'invalid_feedback_response'):
            self.client.call('image',ident=ISSUE['id'],attachment_ident=ATTACHMENT['id'])
        self.response_headers={'Content-Type':'image/png'};self.response_body=PNG+b'X'*IMAGE_LIMIT
        with self.assertRaisesRegex(FeedbackError,'invalid_feedback_response'):
            self.client.call('image',ident=ISSUE['id'],attachment_ident=ATTACHMENT['id'])
        self.upstream_error(415)
        response,value=self.drive('upload_attachment',self.request(PNG,method='POST',content_type='image/png',attachment_id=CREATE['client_id']),ISSUE['id'])
        self.assertEqual(response.status_code,415);self.assertEqual(value['error']['code'],'invalid_attachment')
        self.assertNotIn('PRIVATE',json.dumps(value))

    def test_binary_transfer_timeout_does_not_expire_session_or_clear_draft_identity(self):
        self.error=URLError(TimeoutError('private transport detail'))
        before=self.store.file.read_bytes()
        for operation,options in [('upload_attachment',{'body':PNG,'content_type':'image/png','attachment_id':CREATE['client_id']}),
                                  ('image',{'attachment_ident':ATTACHMENT['id']})]:
            with self.assertRaises(FeedbackError) as caught:self.client.call(operation,ident=ISSUE['id'],**options)
            self.assertEqual(caught.exception.code,'timeout');self.assertEqual(caught.exception.status,504)
        self.assertEqual(self.store.file.read_bytes(),before)
        self.assertTrue(self.store.status()['account']['authenticated'])


if __name__=='__main__':unittest.main()
