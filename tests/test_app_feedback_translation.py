"""Synthetic Chinese display pipeline. No live provider, credentials or business writes."""
import io
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from data_gateway.app_feedback_pipeline import translation
from data_gateway.app_feedback_pipeline.classification import ServerClassifier, SYSTEM_PROMPT, DISPLAY_POLICY
from data_gateway.app_feedback_pipeline.service import PipelineService
from data_gateway.app_feedback_pipeline.store import PipelineStore, PipelineError
from data_gateway.app_feedback_pipeline.translation_store import TranslationStore, database_path, needs_chinese, POLICY


def original(ident='1', **extra):
    value=dict(id=ident,pid=None,userid='9007199254740993',information='NEVER_SENT_PRIVATE',img_names=None,
               content='App connection bug. PRIVATE_RAW_SOURCE',type=None,app_type=None,
               create_time='2026-11-03 12:34:56',update_time=None)
    value.update(extra)
    return value


class Classifier:
    def ready(self):
        return dict(id='managed-server-profile',model='synthetic',max_tokens=2200,
                    base_url='https://unused.invalid',api_key='SYNTHETIC_NOT_A_REAL_KEY')
    def public_profile(self,profile):
        return dict(id=profile['id'],model=profile['model'])


class Translator:
    def __init__(self,error=None,hook=None):self.calls=0;self.error=error;self.hook=hook;self.inputs=[]
    def translate(self,job,profile):
        self.calls+=1;self.inputs.append(json.loads(job['input_json']))
        if self.hook:self.hook()
        if self.error:raise PipelineError(self.error,502)
        value=json.loads(job['input_json'])
        return dict(id=job['id'],title='应用连接异常' if 'title' in value['translate_fields'] else value['title'],
                    summary='用户反馈应用连接后无法同步。' if 'summary' in value['translate_fields'] else value['summary'])


class TranslationTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name);self.now=[1796600000]
        self.store=PipelineStore(self.root/'pipeline.sqlite3',clock=lambda:self.now[0])
        self.service=PipelineService(self.store,None,classifier=Classifier())

    def analyze(self,ident='1',title='Connection issue',summary='The app cannot synchronize.'):
        with self.store.db(write=True) as db:self.store.ingest(db,original(ident))
        jobs=self.store.mark_provider_started(self.store.claim(1))
        self.assertEqual(len(jobs),1)
        result=dict(id=jobs[0]['id'],title=title,summary=summary,module='app',problem_type='bug',
                    evidence=[dict(quote='App connection bug.',start=0,end=19)])
        self.store.finish(jobs,[result],{'id':'managed-server-profile'})
        return self.service.items()['items'][0]

    def rows(self):
        return {item['source_id']:item for item in self.service.items()['items']}

    def test_reads_do_not_initialize_enqueue_translate_or_change_pipeline(self):
        item=self.analyze();before=self.store.database.read_bytes();sidecar=database_path(self.store.database)
        self.assertFalse(sidecar.exists())
        self.service.items();self.service.detail(item['id']);translation.status(self.service)
        self.assertFalse(sidecar.exists());self.assertEqual(before,self.store.database.read_bytes())

    def test_explicit_budget_translate_projection_preserves_original_evidence_and_statistics(self):
        item=self.analyze();before=self.service.overview()
        with self.store.db() as db:original_results=[tuple(row) for row in db.execute('SELECT * FROM pipeline_results')]
        out=translation.enqueue(self.service,limit=1,budget=1);self.assertEqual(out['enqueued'],1)
        model=Translator();self.assertEqual(translation.run_once(self.service,model),dict(state='completed',translated=1))
        view=self.service.detail(item['id']);self.assertEqual(view['analysis']['title'],'应用连接异常')
        self.assertEqual(view['analysis']['display_translation']['origin_result_id'],item['analysis']['result_id'])
        self.assertEqual(view['analysis']['display_translation']['policy_id'],POLICY)
        self.assertEqual(view['analysis']['evidence'][0]['text'],'App connection bug.')
        self.assertEqual(self.service.raw(item['id'])['raw'],original())
        self.assertEqual(set(model.inputs[0]),{'title','summary','translate_fields'})
        self.assertNotIn('PRIVATE',json.dumps(model.inputs))
        after=self.service.overview()
        for key in ['counts','coverage','module_counts','problem_type_counts','trend']:
            self.assertEqual(before[key],after[key])
        for key in before['handling']:
            if key!='top_pending':self.assertEqual(before['handling'][key],after['handling'][key])
        with self.store.db() as db:self.assertEqual(original_results,[tuple(row) for row in db.execute('SELECT * FROM pipeline_results')])
        self.assertEqual(translation.status(self.service)['budget'],dict(approved_total=1,attempts_total=1))

    def test_budget_is_absolute_and_repeated_enqueue_advances_without_rebuying(self):
        self.analyze('1');self.analyze('2')
        self.assertEqual(translation.enqueue(self.service,limit=1,budget=1)['enqueued'],1)
        self.assertEqual(translation.enqueue(self.service,limit=1,budget=1)['enqueued'],1)
        self.assertEqual(translation.enqueue(self.service,limit=1,budget=1)['enqueued'],0)
        model=Translator();translation.run_once(self.service,model);self.now[0]+=61
        self.assertEqual(translation.run_once(self.service,model)['state'],'budget_exhausted')
        self.assertEqual(model.calls,1)
        self.assertEqual(translation.status(self.service)['budget']['approved_total'],1)

    def test_chinese_and_product_tokens_are_preserved_other_scripts_are_candidates(self):
        self.assertFalse(needs_chinese('睡眠 App 与 YA70 数据未同步'))
        self.assertTrue(needs_chinese('接続できません'))
        self.assertTrue(needs_chinese('장치 연결 문제'))
        self.assertFalse(needs_chinese('接続失敗')) # Han-only language ambiguity is documented, never guessed.
        self.analyze(title='应用连接异常',summary='YA70 的 App 数据未同步')
        self.assertEqual(translation.enqueue(self.service,limit=1,budget=1)['enqueued'],0)
        model=Translator();self.assertEqual(translation.run_once(self.service,model)['state'],'idle');self.assertEqual(model.calls,0)

    def test_only_nonchinese_fields_are_translated(self):
        item=self.analyze(title='应用连接异常')
        translation.enqueue(self.service,limit=1,budget=1)
        model=Translator();translation.run_once(self.service,model)
        self.assertEqual(model.inputs[0]['translate_fields'],['summary'])
        self.assertEqual(self.service.detail(item['id'])['analysis']['title'],'应用连接异常')

    def test_human_review_before_and_during_call_always_takes_precedence(self):
        item=self.analyze();translation.enqueue(self.service,limit=1,budget=1)
        def review():
            self.store.review(item['id'],'admin',dict(expected_source_hash=item['source']['source_hash'],expected_review_version=0,
                title='Human reviewed title',summary='Human reviewed summary',module='device',problem_type='usage'))
        model=Translator(hook=review);translation.run_once(self.service,model)
        current=self.service.detail(item['id']);self.assertEqual(current['analysis']['method'],'human_review')
        self.assertEqual(current['analysis']['title'],'Human reviewed title')
        self.assertNotIn('display_translation',current['analysis'])
        with TranslationStore(self.store.database).db() as db:
            self.assertEqual(db.execute('SELECT COUNT(*) FROM translation_results').fetchone()[0],1)
        self.assertEqual(translation.enqueue(self.service,limit=1,budget=1)['enqueued'],0)

    def test_source_change_before_call_is_stale_without_provider_access(self):
        self.analyze();translation.enqueue(self.service,limit=1,budget=1)
        with self.store.db(write=True) as db:self.store.ingest(db,original(content='Changed source'))
        model=Translator();self.assertEqual(translation.run_once(self.service,model)['state'],'stale');self.assertEqual(model.calls,0)
        self.assertEqual(translation.status(self.service)['budget']['attempts_total'],0)

    def test_metadata_reuse_adopts_exact_prior_translation_without_new_paid_attempt(self):
        item=self.analyze();translation.enqueue(self.service,limit=1,budget=1);model=Translator();translation.run_once(self.service,model)
        with self.store.db(write=True) as db:self.store.ingest(db,original(update_time='2026-12-09 12:00:00'))
        changed=self.rows()['1'];self.assertNotEqual(changed['analysis']['result_id'],item['analysis']['result_id'])
        self.assertEqual(translation.enqueue(self.service,limit=1,budget=1)['enqueued'],1)
        current=self.rows()['1'];self.assertEqual(current['analysis']['title'],'应用连接异常')
        self.assertEqual(current['analysis']['display_translation']['origin_result_id'],changed['analysis']['result_id'])
        self.assertEqual(model.calls,1);self.assertEqual(translation.status(self.service)['budget']['attempts_total'],1)

    def test_timeout_and_expired_paid_claim_never_retry(self):
        self.analyze();translation.enqueue(self.service,limit=1,budget=2)
        model=Translator(error='ai_timeout');self.assertEqual(translation.run_once(self.service,model)['state'],'needs_review')
        self.now[0]+=301;self.assertEqual(translation.run_once(self.service,model)['state'],'idle');self.assertEqual(model.calls,1)
        self.analyze('2');translation.enqueue(self.service,limit=1,budget=2)
        queue=TranslationStore(self.store.database,clock=lambda:self.now[0]);job=queue.claim();self.assertTrue(queue.provider_started(job))
        self.now[0]+=301;self.assertEqual(translation.run_once(self.service,model)['state'],'idle');self.assertEqual(model.calls,1)
        self.assertEqual(translation.status(self.service)['counts']['needs_review'],2)

    def test_shared_worker_cooldown_auth_halt_and_classifier_state_are_preserved(self):
        self.analyze();translation.enqueue(self.service,limit=1,budget=1);model=Translator()
        with self.store.db(write=True) as db:self.store.set_meta(db,'worker',dict(state='failed',error_code='classifier_problem',lease_until=self.now[0]+100))
        self.assertEqual(translation.run_once(self.service,model)['state'],'busy');self.assertEqual(model.calls,0)
        self.now[0]+=101
        with self.store.db(write=True) as db:self.store.set_meta(db,'ai',dict(state='failed',error_code='classifier_problem',next_retry_at=self.now[0]+300))
        self.assertEqual(translation.run_once(self.service,model)['state'],'cooldown');self.assertEqual(model.calls,0)
        self.now[0]+=301;translation.run_once(self.service,model)
        with self.store.db() as db:
            self.assertEqual(self.store.meta(db,'worker')['error_code'],'classifier_problem')
            self.assertEqual(self.store.meta(db,'ai')['error_code'],'classifier_problem')

    def test_new_prompt_requests_chinese_but_retains_exact_foreign_evidence(self):
        self.assertIn('Simplified Chinese',SYSTEM_PROMPT);self.assertIn('MUST NOT be translated',SYSTEM_PROMPT)
        payload=dict(items=[dict(id='job',title='连接异常',summary='应用无法连接。',module='app',problem_type='bug',evidence=[dict(quote='Cannot connect')])])
        wire=json.dumps(dict(choices=[dict(finish_reason='stop',message=dict(content=json.dumps(payload,ensure_ascii=False)))])).encode()
        class Response(io.BytesIO):
            status=200
            def __enter__(self):return self
            def __exit__(self,*args):self.close()
        class Opener:
            def open(self,request,timeout):return Response(wire)
        ai=type('AI',(),{'_opener':Opener()})()
        result=ServerClassifier(ai).classify([dict(id='job',raw_json=json.dumps(dict(content='Cannot connect to App.')))],Classifier().ready())[0]
        self.assertEqual(result['evidence'][0]['quote'],'Cannot connect')
        self.assertEqual(result['_display_policy'],DISPLAY_POLICY)

    def test_explicit_scan_window_can_advance_past_first_thousand_without_paid_calls(self):
        # One transaction keeps this regression cheap while exercising the real >1000-row SQL window.
        with self.store.db(write=True) as db:
            for index in range(1002):
                ident=str(index+1);self.store.ingest(db,original(ident))
                job=db.execute('SELECT * FROM pipeline_jobs WHERE source_id=?',(ident,)).fetchone()
                result=dict(id=job['id'],title='English title',summary='English summary',module='app',problem_type='bug',evidence=[])
                db.execute('INSERT INTO pipeline_results VALUES (?,?,?,?,?,?,?,?,?)',(str(index).zfill(32),job['id'],ident,job['source_hash'],'1','app-feedback-1',json.dumps(result),'{}',index))
                db.execute("UPDATE pipeline_jobs SET state='ready' WHERE id=?",(job['id'],))
        first=translation.enqueue(self.service,limit=1,budget=1);self.assertEqual(first['scanned'],1000)
        second=translation.enqueue(self.service,limit=1,budget=1,scan_offset=first['next_scan_offset'])
        self.assertEqual(second['scanned'],2);self.assertEqual(second['enqueued'],1)
        self.assertEqual(translation.status(self.service)['budget']['attempts_total'],0)

    def test_existing_timer_never_initializes_or_buys_without_explicit_queue_budget(self):
        self.analyze()
        with patch.object(self.service,'run_once',return_value=dict(state='idle')),patch.object(translation,'run_once') as extra:
            self.assertEqual(translation.scheduled_run_once(self.service),dict(state='idle'))
            extra.assert_not_called()
        self.assertFalse(database_path(self.store.database).exists())
        # A queue with a durable zero budget cannot start a paid request.
        translation.enqueue(self.service,limit=1,budget=1)
        store=TranslationStore(self.store.database)
        with store.db(write=True) as db:store.set_meta(db,'budget',dict(approved_total=0,attempts_total=0))
        model=Translator()
        with patch.object(self.service,'run_once',return_value=dict(state='idle')),patch.object(translation,'SummaryTranslator',return_value=model):
            value=translation.scheduled_run_once(self.service)
        self.assertEqual(value['translation']['state'],'budget_exhausted');self.assertEqual(model.calls,0)

    def test_authentication_failure_halts_same_managed_profile_without_spending_again(self):
        self.analyze('1');self.analyze('2');translation.enqueue(self.service,limit=2,budget=2)
        model=Translator(error='ai_auth_failed')
        self.assertEqual(translation.run_once(self.service,model)['error_code'],'ai_auth_failed')
        self.now[0]+=10000
        self.assertEqual(translation.run_once(self.service,model)['state'],'not_enabled')
        self.assertEqual(model.calls,1);self.assertEqual(translation.status(self.service)['budget']['attempts_total'],1)

    def test_invalid_translation_halts_remaining_queue_without_changing_source_results(self):
        self.analyze('1');self.analyze('2');translation.enqueue(self.service,limit=2,budget=2)
        class Invalid(Translator):
            def translate(self,job,profile):
                self.calls+=1;return dict(id=job['id'],title='Still English',summary='Still English')
        model=Invalid();self.assertEqual(translation.run_once(self.service,model)['state'],'failed')
        self.now[0]+=301
        self.assertEqual(translation.run_once(self.service,model)['state'],'translation_validation_halted')
        self.assertEqual(model.calls,1)
        self.assertTrue(all('display_translation' not in item['analysis'] for item in self.service.items()['items']))
