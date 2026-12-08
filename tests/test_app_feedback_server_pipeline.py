"""Synthetic server pipeline: no live database/provider or client timer."""
import asyncio
from contextlib import closing
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import tempfile
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from agent_core.sql_access import SqlSettings
from data_gateway.accounts import AccountError
from data_gateway.app_feedback_pipeline.store import PipelineStore,PipelineError,FIELDS
from data_gateway.app_feedback_pipeline.sync import SourceReader,sync
from data_gateway.app_feedback_pipeline.service import PipelineService
from data_gateway.app_feedback_pipeline.classification import ServerClassifier


def original(ident='1',content='App connection bug',**changes):
    row=dict(id=ident,pid='9',userid='9007199254740993',information='PRIVATE_CONTACT',img_names='one.jpg;two.jpg',content=content,type='1',app_type='2',create_time='2026-11-01 00:00:00',update_time=None);row.update(changes);return row

class Classifier:
    def __init__(self,error=None):self.calls=0;self.error=error
    def ready(self):
        if self.error=='disabled':raise PipelineError('ai_not_configured',503)
        return {'id':'shared','model':'test'}
    def public_profile(self,p):return {'id':'shared','label':'Shared','model':'test','vision':False}
    def classify(self,jobs,profile):
        self.calls+=1
        if self.error:raise PipelineError(self.error,502)
        return [dict(id=j['id'],title='AI title',summary='AI summary',module='app',problem_type='bug',evidence=[dict(quote='App',start=0,end=3)]) for j in jobs]

class Accounts:
    def __init__(self,path):self.database=path
    def me(self,token):
        if token not in ('member','admin'):raise AccountError('unauthorized','safe',401)
        return dict(id='a'*32 if token=='admin' else 'b'*32,username=token,display_name=token,role=token,active=True)

class PipelineTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup);self.root=Path(self.temp.name);self.clock=[1796600000]
        self.store=PipelineStore(self.root/'pipeline.sqlite3',clock=lambda:self.clock[0]);self.accounts=Accounts(self.root/'accounts.sqlite3')
        self.source=self.root/'source.sqlite3'
        with closing(sqlite3.connect(self.source)) as db,db:db.execute('CREATE TABLE user_feedback('+','.join(k+' TEXT' for k in FIELDS)+')')
        self.settings=SqlSettings('sqlite:///'+self.source.as_posix(),allowed_tables=('user_feedback',),max_rows=100,audit_path=None)
        self.reader=SourceReader(self.settings);self.model=Classifier();self.service=PipelineService(self.store,self.accounts,self.reader,self.model)
    def insert(self,*rows):
        with closing(sqlite3.connect(self.source)) as db,db:
            for row in rows:db.execute('INSERT INTO user_feedback VALUES ('+','.join('?' for _ in FIELDS)+')',[row[k] for k in FIELDS])
    def ingest(self,row):
        with self.store.db(write=True) as db:self.store.ingest(db,row)
    def skip_sync(self):
        with self.store.db(write=True) as db:self.store.set_meta(db,'sync',{'state':'success','last_attempt_at':self.clock[0],'last_success_at':self.clock[0],'backfill_pending':False})

    def test_scope_sync_raw_immutable_and_no_get_side_effect(self):
        self.insert(original('1',create_time='2026-10-31 23:59:59',update_time='2026-12-07 00:00:00'),original('2'))
        first=sync(self.store,self.reader,page_size=2,pages_per_phase=1)
        for _ in range(3):sync(self.store,self.reader,page_size=2,pages_per_phase=1)
        page=self.service.items();self.assertEqual(page['total'],1);item=page['items'][0]
        self.assertEqual(item['source']['userid'],'9007199254740993');self.assertEqual(item['analysis']['state'],'queued')
        self.assertEqual(self.service.raw(item['id'])['raw'],original('2'))
        before=self.store.database.read_bytes();self.service.overview();self.service.detail(item['id']);self.service.status();self.assertEqual(before,self.store.database.read_bytes());self.assertEqual(self.model.calls,0)
        self.assertEqual(len(self.service.attachments(item['id'])['items']),2)
        self.assertTrue(all(x['state']=='unavailable' for x in self.service.attachments(item['id'])['items']))

    def test_worker_results_separate_source_and_metadata_reuse(self):
        row=original();self.insert(row);result=self.service.run_once();self.assertEqual(result['analyzed'],1)
        item=self.service.items()['items'][0];self.assertEqual(item['analysis']['module'],'app');self.assertEqual(self.service.raw(item['id'])['raw'],row)
        self.ingest(original(update_time='2026-12-07 12:00:00',img_names='three.jpg'))
        current=self.service.items()['items'][0];self.assertEqual(current['analysis']['method'],'reused');self.assertTrue(current['analysis']['origin_result_id']);self.assertEqual(self.model.calls,1)
        with self.store.db() as db:self.assertEqual(db.execute('SELECT COUNT(*) FROM pipeline_source_revisions').fetchone()[0],2)
        self.assertEqual(self.service.overview()['coverage'],{'classified':1,'total':1})

    def test_expired_sync_cannot_overwrite_successor_lease(self):
        def replaced(phase,**options):
            with self.store.db(write=True) as db:
                state=self.store.meta(db,'sync')
                state.update(lease_id='replacement',lease_until=self.clock[0]+300)
                self.store.set_meta(db,'sync',state)
            return []
        with patch.object(self.reader,'fetch',side_effect=replaced),self.assertRaises(PipelineError) as error:
            sync(self.store,self.reader)
        self.assertEqual((error.exception.code,error.exception.status),('sync_claim_lost',409))
        with self.store.db() as db:
            state=self.store.meta(db,'sync')
            self.assertEqual((state['state'],state['lease_id']),('running','replacement'))

    def test_review_after_claim_excludes_item_from_provider_and_respects_admin_visibility(self):
        self.ingest(original());self.ingest(original('2'))
        claimed=self.store.claim(2)
        ident=next(i['id'] for i in self.service.items()['items'] if i['source_id']==claimed[0]['source_id'])
        for actor,allowed in ((None,False),({'role':'admin','active':False},False),
                              (self.accounts.me('member'),False),(self.accounts.me('admin'),True)):
            self.assertIs(self.service.detail(ident,actor)['can_manage_classification'],allowed)
        self.store.review(ident,'admin',dict(expected_review_version=0,expected_source_hash=claimed[0]['source_hash'],
            title='Confirmed',summary='Follow up',module='app',problem_type='bug'))
        self.assertEqual(self.store.mark_provider_started(claimed),claimed[1:])
        item=self.service.detail(ident)
        self.assertEqual((item['analysis']['method'],item['analysis']['attempts']),('human_review',0))

    def test_expired_paid_recovered_even_if_model_disabled(self):
        self.ingest(original());jobs=self.store.claim();self.store.mark_provider_started(jobs);self.clock[0]+=301;self.skip_sync();self.service.classifier=Classifier('disabled')
        self.service.run_once();item=self.service.items()['items'][0]
        self.assertEqual(item['analysis']['state'],'needs_review');self.assertEqual(self.service.classifier.calls,0)

    def test_timeout_needs_review_and_bounded_429(self):
        self.ingest(original());self.skip_sync();self.service.classifier=Classifier('ai_timeout');self.service.run_once();self.assertEqual(self.service.items()['items'][0]['analysis']['state'],'needs_review')
        self.ingest(original('2'));self.service.classifier=Classifier('rate_limited');self.clock[0]+=301;self.skip_sync();self.service.run_once()
        rate=[x for x in self.service.items()['items'] if x['source_id']=='2'][0];self.assertEqual(rate['analysis']['state'],'queued');self.assertEqual(rate['analysis']['attempts'],1)
        self.service.run_once();self.assertEqual(self.service.classifier.calls,1)
        self.clock[0]+=301;self.skip_sync();self.service.run_once();rate=[x for x in self.service.items()['items'] if x['source_id']=='2'][0];self.assertEqual(rate['analysis']['state'],'failed');self.assertEqual(rate['analysis']['attempts'],2)

    def test_review_hash_conflict_and_human_priority(self):
        self.ingest(original());item=self.service.items()['items'][0]
        body=dict(expected_review_version=0,expected_source_hash=item['analysis']['source_hash'],module='device',problem_type='usage',title='Human title',summary='Human source review')
        self.ingest(original(content='Changed original'))
        with self.assertRaises(PipelineError) as conflict:self.store.review(item['id'],'admin',body)
        self.assertEqual(conflict.exception.code,'version_conflict')
        current=self.service.items()['items'][0];body['expected_source_hash']=current['analysis']['source_hash'];self.store.review(item['id'],'admin',body)
        self.assertEqual(self.service.items()['items'][0]['analysis']['method'],'human_review');self.assertEqual(self.store.claim(),[])
        self.assertEqual(self.service.status()['worker']['queue_depth'],0)
        view=self.service.overview();self.assertEqual(view['counts']['ready'],1);self.assertEqual(view['module_counts'],[{'module':'device','count':1}])

    def test_two_workers_do_not_duplicate_paid_batch(self):
        self.ingest(original());self.skip_sync();started=threading.Event();release=threading.Event();model=self.model
        original_call=model.classify
        def waiting(*args):started.set();release.wait(5);return original_call(*args)
        model.classify=waiting
        with ThreadPoolExecutor(2) as pool:
            first=pool.submit(self.service.run_once);self.assertTrue(started.wait(3));second=self.service.run_once();release.set();first.result(5)
        self.assertEqual(second['state'],'busy');self.assertEqual(model.calls,1)

    def test_http_member_readonly_and_get_counts(self):
        from data_gateway.app_feedback_pipeline.routes import create_router
        from starlette.requests import Request
        router=create_router(self.service);self.ingest(original());before=self.store.database.read_bytes()
        def request(method,path,token=None):
            headers=[] if token is None else [(b'authorization',('Bearer '+token).encode())]
            return Request({'type':'http','scheme':'https','method':method,'path':path,'headers':headers,'query_string':b''})
        async def immediate(func,*args,**kwargs):return func(*args,**kwargs)
        def drive(coro):
            try:coro.send(None)
            except StopIteration as done:return done.value
            raise AssertionError('Unexpected asynchronous IO')
        endpoints={route.endpoint.__name__:route.endpoint for route in router.routes}
        with patch('data_gateway.app_feedback_pipeline.routes.run_in_threadpool',immediate):
            ok=drive(endpoints['overview'](request('GET','/api/app-feedback/v1/overview','member')))
            denied=drive(endpoints['retry']('a'*32,request('POST','/api/app-feedback/v1/items/'+'a'*32+'/retry','member')))
            anonymous=drive(endpoints['items'](request('GET','/api/app-feedback/v1/items')))
        self.assertEqual(ok.status_code,200);self.assertEqual(denied.status_code,403);self.assertEqual(anonymous.status_code,401);self.assertEqual(before,self.store.database.read_bytes())
        self.assertEqual(json.loads(ok.body)['module_counts'],[{'module':'unclassified','count':1}])

    def test_null_id_rejected_and_input_too_large_retains_raw(self):
        with self.assertRaises(PipelineError):self.ingest(original(ident=None))
        row=original(content='x'*30000);self.ingest(row);self.skip_sync();self.service.run_once();item=self.service.items()['items'][0]
        self.assertEqual(item['analysis']['error_code'],'analysis_input_too_large');self.assertEqual(self.model.calls,0);self.assertEqual(len(self.service.raw(item['id'])['raw']['content']),30000)

    def test_atomic_first_initialization_in_two_processes(self):
        import subprocess,sys
        target=self.root/'concurrent.sqlite3'
        script='from data_gateway.app_feedback_pipeline.store import PipelineStore; import sys; PipelineStore(sys.argv[1]); print("ok")'
        first=subprocess.Popen([sys.executable,'-B','-c',script,str(target)],stdout=subprocess.PIPE,stderr=subprocess.PIPE)
        second=subprocess.Popen([sys.executable,'-B','-c',script,str(target)],stdout=subprocess.PIPE,stderr=subprocess.PIPE)
        for process in (first,second):
            try:stdout,stderr=process.communicate(timeout=15)
            except subprocess.TimeoutExpired:process.kill();process.communicate();raise
            self.assertEqual(process.returncode,0,stderr.decode(errors='replace'));self.assertEqual(stdout.strip(),b'ok')
        with closing(sqlite3.connect(target)) as db:self.assertEqual(db.execute('PRAGMA user_version').fetchone()[0],1)

    def test_low_output_budget_does_not_claim_or_pay(self):
        self.ingest(original());self.skip_sync();self.model.ready=lambda:{'id':'shared','max_tokens':100}
        result=self.service.run_once();self.assertEqual(result['error_code'],'ai_output_budget_too_small');self.assertEqual(self.model.calls,0)
        item=self.service.items()['items'][0];self.assertEqual(item['analysis']['state'],'queued');self.assertEqual(item['analysis']['attempts'],0)


    def test_legacy_unrestricted_allowlist_is_locally_narrowed(self):
        from dataclasses import replace
        settings=replace(self.settings,allowed_tables=())
        reader=SourceReader(settings)
        self.assertEqual(reader.settings.allowed_tables,('user_feedback',));self.assertEqual(settings.allowed_tables,())
        self.insert(original());rows=reader.fetch('latest');self.assertEqual(len(rows),1)
        with self.assertRaises(PipelineError):SourceReader(replace(self.settings,allowed_tables=('unrelated_table',)))


    def test_auth_failure_halts_until_private_profile_changes(self):
        for number in range(4):self.ingest(original(str(number+1)))
        self.skip_sync();self.model.error='ai_auth_failed';profile={'id':'shared','model':'test','base_url':'https://example.invalid','api_key':'private-test-secret-a'}
        self.model.ready=lambda:dict(profile)
        self.service.run_once();self.assertEqual(self.model.calls,1)
        self.clock[0]+=3600;self.skip_sync();self.service.run_once();self.assertEqual(self.model.calls,1)
        status=json.dumps(self.service.status());self.assertNotIn('halted_profile',status);self.assertNotIn('private-test-secret',status);self.assertNotIn('example.invalid',status)
        profile['api_key']='private-test-secret-b';self.model.error=None;result=self.service.run_once();self.assertEqual(result['analyzed'],1);self.assertEqual(self.model.calls,2)
        self.assertEqual(self.service.overview()['counts']['failed'],3)


class ClassificationTests(unittest.TestCase):
    def model(self,result=None,error=None):
        class Response:
            status=200
            def __enter__(self):return self
            def __exit__(self,*args):pass
            def read(self,limit):return json.dumps({'choices':[{'finish_reason':'stop','message':{'content':json.dumps(result,ensure_ascii=False)}}]},ensure_ascii=False).encode()
        class Opener:
            def open(self,*args,**kwargs):
                if error:raise error
                return Response()
        model=SimpleNamespace(_opener=Opener());return ServerClassifier(model)
    def test_chinese_emoji_quote_offsets_corrected(self):
        content='\u8fde\u63a5\U0001f600\u5931\u8d25\uff0c\u8fde\u63a5\U0001f600\u5931\u8d25'
        result={'items':[dict(id='j',title='Title',summary='Summary',module='connectivity',problem_type='bug',evidence=[dict(quote='\u8fde\u63a5\U0001f600\u5931\u8d25',start=100,end=101)])]}
        model=self.model(result);profile={'model':'test','base_url':'https://example.invalid/v1','api_key':'synthetic'}
        output=model.classify([{'id':'j','raw_json':json.dumps(original(content=content))}],profile)
        self.assertEqual(output[0]['evidence'][0]['start'],0);self.assertEqual(output[0]['evidence'][0]['end'],5)
    def test_http429_and_auth_are_not_ambiguous_transport(self):
        from urllib.error import HTTPError
        for status,code in [(429,'rate_limited'),(401,'ai_auth_failed')]:
            model=self.model(error=HTTPError('https://example.invalid',status,'synthetic',{},None))
            with self.assertRaises(PipelineError) as error:model.classify([{'id':'j','raw_json':json.dumps(original())}],{'model':'test','base_url':'https://example.invalid','api_key':'synthetic'})
            self.assertEqual(error.exception.code,code)

if __name__=='__main__':unittest.main()
