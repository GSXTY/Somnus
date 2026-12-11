"""Synthetic sequential worker pacing and lease regression checks."""
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
ROOT=Path(__file__).resolve().parents[1]
BASE=ROOT if (ROOT/'data_gateway/app_feedback_pipeline/store.py').exists() else Path(os.getenv('SOMNUS_BATCH_TEST_SOURCE',str(Path.cwd())))
sys.path.insert(0,str(BASE))
import data_gateway.app_feedback_pipeline as package
package.__path__.insert(0,str(ROOT/'data_gateway/app_feedback_pipeline'))
from data_gateway.app_feedback_pipeline import translation
from data_gateway.app_feedback_pipeline.store import PipelineError
from data_gateway.app_feedback_pipeline.translation_store import TranslationStore
from tests.test_app_feedback_translation import TranslationTests,Translator

class BatchTests(TranslationTests):
    def queue(self,count=5,budget=30):
        for ident in range(1,count+1):self.analyze(str(ident))
        translation.enqueue(self.service,limit=min(count,20),budget=budget)
        self.elapsed=[0.0];self.waits=[]
    def sleep(self,seconds):
        self.waits.append(seconds);self.now[0]+=seconds;self.elapsed[0]+=seconds
    def batch(self,model=None,**kwargs):
        return translation.run_batch(self.service,model or Translator(),_sleep=self.sleep,_monotonic=lambda:self.elapsed[0],**kwargs)
    def meta(self,key):
        with self.store.db() as db:return self.store.meta(db,key,{})
    def assert_released(self):self.assertFalse(self.meta('worker').get('lease_id'));self.assertEqual(self.meta('worker').get('lease_until'),0)
    def test_five_sequential_calls_five_second_pacing_budget_unchanged(self):
        self.queue();model=Translator();out=self.batch(model)
        self.assertEqual(out['translated'],5);self.assertEqual(model.calls,5);self.assertEqual(self.waits,[5,5,5,5])
        self.assertEqual(translation.status(self.service)['budget'],dict(approved_total=30,attempts_total=5));self.assert_released()
    def test_single_call_cli_stays_at_sixty_seconds(self):
        self.queue(1);translation.run_once(self.service,Translator())
        self.assertEqual(self.meta('ai')['next_retry_at'],self.now[0]+60)
    def test_existing_error_and_success_cooldowns_are_not_cleared(self):
        self.queue(1)
        for seconds in (60,300):
            with self.subTest(seconds=seconds):
                with self.store.db(write=True) as db:self.store.set_meta(db,'ai',dict(next_retry_at=self.now[0]+seconds))
                model=Translator();out=self.batch(model)
                self.assertEqual(out['state'],'cooldown');self.assertEqual(model.calls,0)
                self.assertEqual(self.meta('ai')['next_retry_at'],self.now[0]+seconds);self.assert_released()
    def test_concurrently_recorded_error_cooldown_is_preserved(self):
        self.queue()
        def error_cooldown():
            with self.store.db(write=True) as db:self.store.set_meta(db,'ai',dict(next_retry_at=self.now[0]+300,error_code='rate_limited'))
        model=Translator(hook=error_cooldown);out=self.batch(model)
        self.assertEqual(model.calls,1);self.assertEqual(out['stop_reason'],'cooldown');self.assertEqual(self.meta('ai')['next_retry_at'],self.now[0]+300)
    def test_rate_limit_stops_after_one_call_and_keeps_error_cooldown(self):
        self.queue();model=Translator(error='rate_limited');out=self.batch(model)
        self.assertEqual(model.calls,1);self.assertEqual(out['error_code'],'rate_limited');self.assertEqual(out['stop_reason'],'failed')
        self.assertEqual(self.meta('ai')['next_retry_at'],self.now[0]+300);self.assert_released()
    def test_partial_success_then_provider_error_is_not_completed(self):
        for error,state in [('rate_limited','failed'),('ai_timeout','needs_review')]:
            with self.subTest(error=error):
                # Each error gets its own clean synthetic queue.
                child=BatchTests('test_single_call_cli_stays_at_sixty_seconds');child.setUp()
                try:
                    child.queue(3)
                    class Partial(Translator):
                        def translate(self,job,profile):
                            if self.calls==1:self.calls+=1;raise PipelineError(error,502)
                            return super().translate(job,profile)
                    out=child.batch(Partial());self.assertEqual(out['translated'],1);self.assertEqual(out['state'],state);self.assertEqual(out['error_code'],error)
                    child.assert_released()
                finally:child.doCleanups()
    def test_partial_success_then_budget_exhaustion_is_not_completed(self):
        self.queue(2,budget=1);out=self.batch(Translator())
        self.assertEqual(out['translated'],1);self.assertEqual(out['state'],'budget_exhausted');self.assert_released()
    def test_authentication_halt_stops_and_cannot_restart_same_profile(self):
        self.queue();model=Translator(error='ai_auth_failed');self.batch(model);self.now[0]+=1000
        second=Translator();out=self.batch(second)
        self.assertEqual(out['error_code'],'ai_auth_failed');self.assertEqual(second.calls,0);self.assert_released()
    def test_ambiguous_outcome_is_not_retried(self):
        self.queue(1);model=Translator(error='ai_timeout');out=self.batch(model)
        self.assertEqual(out['state'],'needs_review');self.now[0]+=1000
        self.batch(Translator());status=translation.status(self.service)
        self.assertEqual(status['counts']['needs_review'],1);self.assertEqual(status['budget']['attempts_total'],1)
    def test_validation_failure_halts_without_processing_next_item(self):
        self.queue();model=Translator(error='translation_response_invalid');self.batch(model);self.now[0]+=1000
        next_model=Translator();out=self.batch(next_model)
        self.assertEqual(next_model.calls,0);self.assertEqual(out['state'],'translation_validation_halted');self.assert_released()
    def test_budget_exhaustion_does_not_start_provider(self):
        self.queue()
        store=TranslationStore(self.store.database)
        with store.db(write=True) as db:store.set_meta(db,'budget',dict(approved_total=1,attempts_total=1))
        model=Translator();out=self.batch(model)
        self.assertEqual(out['state'],'budget_exhausted');self.assertEqual(model.calls,0);self.assert_released()
    def test_global_lease_blocks_translation_and_classifier_during_wait(self):
        self.queue(2);observed=[]
        def wait(seconds):
            observed.append(translation.run_once(self.service,Translator())['state'])
            observed.append(self.service.run_once()['state']);self.sleep(seconds)
        translation.run_batch(self.service,Translator(),_sleep=wait,_monotonic=lambda:self.elapsed[0])
        self.assertTrue(observed);self.assertEqual(set(observed),{'busy'});self.assert_released()
    def test_existing_busy_lease_is_untouched(self):
        self.queue(1);saved=dict(lease_id='already-running',lease_until=self.now[0]+500)
        with self.store.db(write=True) as db:self.store.set_meta(db,'worker',saved)
        self.assertEqual(self.batch()['state'],'busy');self.assertEqual(self.meta('worker'),saved)
    def test_interruption_releases_lease_without_replaying_paid_item(self):
        self.queue(2)
        def interrupt(seconds):raise KeyboardInterrupt()
        with self.assertRaises(KeyboardInterrupt):translation.run_batch(self.service,Translator(),_sleep=interrupt,_monotonic=lambda:0)
        self.assert_released();self.assertEqual(translation.status(self.service)['budget']['attempts_total'],1)
    def test_replaced_lease_is_not_restored_over_new_owner(self):
        self.queue(2)
        def replace():
            with self.store.db(write=True) as db:self.store.set_meta(db,'worker',dict(lease_id='replacement',lease_until=self.now[0]+500))
        out=self.batch(Translator(hook=replace));self.assertEqual(out['translated'],1);self.assertEqual(self.meta('worker')['lease_id'],'replacement')
    def test_time_budget_reserves_request_timeout_and_bounds_requests(self):
        self.queue()
        def slow():self.now[0]+=90;self.elapsed[0]+=90
        model=Translator(hook=slow);out=self.batch(model)
        self.assertEqual(out['translated'],2);self.assertEqual(out['stop_reason'],'time_budget');self.assertLessEqual(self.elapsed[0],240)
    def test_invalid_batch_bounds_rejected_before_provider(self):
        self.queue(1)
        for kwargs in (dict(limit=6),dict(interval=0),dict(max_seconds=500)):
            with self.assertRaises(PipelineError):self.batch(**kwargs)
    def test_scheduled_classification_is_called_once_and_total_window_is_bounded(self):
        self.queue(1)
        with patch.object(self.service,'run_once',return_value=dict(state='idle')) as classifier,patch.object(translation.time,'monotonic',side_effect=[100,390]),patch.object(translation,'run_batch') as batch:
            result=translation.scheduled_run_once(self.service)
        classifier.assert_called_once();batch.assert_not_called();self.assertEqual(result['translation']['state'],'time_budget')

if __name__=='__main__':unittest.main()
