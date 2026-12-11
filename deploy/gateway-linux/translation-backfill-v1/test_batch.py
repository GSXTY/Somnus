"""Synthetic current-inventory batch checks. No production/model/systemd access."""
from contextlib import closing
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import patch
ROOT=Path(os.getenv('SOMNUS_BACKFILL_TEST_SOURCE',str(Path(__file__).resolve().parents[3])))
if not (ROOT/'data_gateway').is_dir():ROOT=Path.cwd()
sys.path.insert(0,str(ROOT))
import batch as b
from data_gateway.app_feedback_pipeline.store import PipelineStore,canonical
from data_gateway.app_feedback_pipeline.service import PipelineService
from data_gateway.app_feedback_pipeline.translation_store import TranslationStore,database_path,POLICY

class BackfillTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name);self.pipeline=self.root/'pipeline.sqlite3';self.snapshot=self.root/'batch.json'
        self.store=PipelineStore(self.pipeline);self.side=TranslationStore(self.pipeline)
        self.side.enqueue([],1)
        with self.side.db(write=True) as db:self.side.set_meta(db,'budget',dict(approved_total=1,attempts_total=1))
    def analyzed(self,ident,title='Connection issue',summary='App will not connect.',state='ready',review=False,return_candidate=True):
        raw=dict(id=str(ident),pid=None,userid='999999',information='PRIVATE_RAW',img_names=None,content='PRIVATE_RAW_SOURCE App error',type=None,app_type=None,create_time='2026-11-03 12:00:00',update_time=None)
        with self.store.db(write=True) as db:
            self.store.ingest(db,raw)
            row=db.execute('SELECT * FROM pipeline_jobs WHERE source_id=?',(str(ident),)).fetchone()
            db.execute('UPDATE pipeline_jobs SET state=? WHERE id=?',(state,row['id']))
            if state=='ready':
                result=dict(title=title,summary=summary,module='app',problem_type='bug',evidence=[])
                db.execute('INSERT INTO pipeline_results VALUES (?,?,?,?,?,?,?,?,?)',('result-'+str(ident),row['id'],str(ident),row['source_hash'],'1','app-feedback-1',canonical(result),'{}',int(ident)))
                if review:db.execute('INSERT INTO pipeline_reviews VALUES (?,?,?,?,?,?,?)',('review-'+str(ident),str(ident),row['source_hash'],1,canonical(result),'synthetic',int(ident)))
        return self.candidate(str(ident)) if return_candidate else None
    def candidate(self,ident):
        with b.database(self.pipeline) as db:
            return next((c for c in b.scan(db)[1] if c['source_id']==ident),None)
    def finish(self,candidate,state='ready'):
        self.side.enqueue([candidate],100)
        with self.side.db(write=True) as db:
            job=db.execute('SELECT * FROM translation_jobs WHERE origin_result_id=?',(candidate['origin_result_id'],)).fetchone()
            db.execute('UPDATE translation_jobs SET state=?,attempts=1,provider_started=1 WHERE id=?',(state,job['id']))
            if state=='ready':db.execute('INSERT INTO translation_results VALUES (?,?,?,?,?)',('tr-'+candidate['source_id'],job['id'],canonical(dict(title='应用异常',summary='用户反馈应用连接异常。')),'{}',1))
        return job['id']
    def test_plan_and_status_are_readonly_and_safe_counts(self):
        self.analyzed(1);self.analyzed(2,title='中文标题',summary='中文摘要 App 70');self.analyzed(3,state='failed');self.analyzed(4,review=True)
        before=(self.pipeline.read_bytes(),self.side.database.read_bytes())
        with patch('socket.create_connection',side_effect=AssertionError('network forbidden')):
            plan=b.plan(self.pipeline);status=b.status(self.pipeline,self.snapshot)
        self.assertEqual(before,(self.pipeline.read_bytes(),self.side.database.read_bytes()))
        self.assertFalse(self.snapshot.exists());self.assertEqual(plan['inventory']['already_chinese'],1)
        self.assertEqual(plan['inventory']['human_review'],1);self.assertEqual(plan['inventory']['analysis_failed'],1)
        self.assertEqual(plan['additional_paid_attempts_selected'],1)
        self.assertNotIn('PRIVATE',json.dumps(plan));self.assertFalse(status['all_feedback_complete'])
    def test_apply_freezes_and_repeated_apply_excludes_new_feedback(self):
        self.analyzed(1);before=self.pipeline.read_bytes();out=b.apply(self.pipeline,self.snapshot)
        self.assertEqual(out['new_jobs_enqueued'],1);self.assertEqual(before,self.pipeline.read_bytes())
        self.assertEqual(out['budget'],dict(approved_total=2,attempts_total=1))
        self.analyzed(2)
        second=b.apply(self.pipeline,self.snapshot)
        self.assertEqual(second['new_jobs_enqueued'],0);self.assertEqual(second['budget']['approved_total'],2)
        self.assertEqual(second['frozen_batch']['new_candidates_outside_snapshot'],1)
        with self.side.db() as db:self.assertEqual(db.execute('SELECT COUNT(*) FROM translation_jobs').fetchone()[0],1)
        snapshot=self.snapshot.read_text();self.assertNotIn('Connection issue',snapshot);self.assertNotIn('PRIVATE',snapshot)
    def test_scans_beyond_1000_and_caps_lifetime_without_reset(self):
        for i in range(1,1003):self.analyzed(i,return_candidate=False)
        plan=b.plan(self.pipeline);self.assertEqual(plan['inventory']['total_current'],1002)
        self.assertEqual(plan['proposed_absolute_budget'],100);self.assertEqual(plan['remaining_blocked_by_lifetime_cap'],903)
        original=TranslationStore.enqueue;chunks=[]
        def enqueue(instance,candidates,budget,**kwargs):chunks.append(len(candidates));return original(instance,candidates,budget,**kwargs)
        with patch.object(TranslationStore,'enqueue',enqueue):out=b.apply(self.pipeline,self.snapshot)
        self.assertEqual(out['new_jobs_enqueued'],99);self.assertTrue(chunks);self.assertTrue(all(n<=20 for n in chunks))
        self.assertFalse(out['frozen_batch']['complete']);self.assertEqual(out['budget']['approved_total'],100)
    def test_existing_global_queue_reserves_capacity_and_no_budget_shrink(self):
        first=self.analyzed(1);self.side.enqueue([first],60)
        self.analyzed(2);out=b.apply(self.pipeline,self.snapshot)
        self.assertEqual(out['budget']['approved_total'],60);self.assertEqual(out['existing_reserved_attempts'],2)
        self.assertEqual(out['new_jobs_enqueued'],1)
    def test_failed_and_needs_review_do_not_retry_or_count_complete(self):
        first=self.analyzed(1);second=self.analyzed(2)
        self.finish(first,'failed');self.finish(second,'needs_review')
        with self.side.db(write=True) as db:self.side.set_meta(db,'budget',dict(approved_total=2,attempts_total=2))
        out=b.apply(self.pipeline,self.snapshot)
        self.assertEqual(out['new_jobs_enqueued'],0);self.assertEqual(out['budget']['approved_total'],2)
        self.assertEqual(out['translation']['translation_failed'],1);self.assertEqual(out['translation']['translation_needs_review'],1)
        self.assertFalse(out['frozen_batch']['complete']);self.assertFalse(out['current_ready_ai_complete'])
    def test_metadata_reuse_needs_no_second_paid_allowance(self):
        first=self.analyzed(1);self.finish(first)
        with self.side.db(write=True) as db:self.side.set_meta(db,'budget',dict(approved_total=1,attempts_total=1))
        with self.store.db(write=True) as db:db.execute("UPDATE pipeline_results SET id='new-result-1' WHERE source_id='1'")
        plan=b.plan(self.pipeline);self.assertEqual(plan['additional_paid_attempts_selected'],0);self.assertEqual(plan['translation']['reusable_translation'],1)
        out=b.apply(self.pipeline,self.snapshot)
        self.assertEqual(out['budget'],dict(approved_total=1,attempts_total=1));self.assertEqual(out['translation']['translation_ready'],1)
        self.assertTrue(out['frozen_batch']['complete'])
    def test_snapshot_changed_source_skipped_not_reclassified(self):
        self.analyzed(1);b.apply(self.pipeline,self.snapshot)
        with self.store.db(write=True) as db:db.execute("UPDATE pipeline_results SET result_json=? WHERE source_id='1'",(canonical(dict(title='Different issue',summary='Different summary',module='other',problem_type='other',evidence=[])),))
        out=b.apply(self.pipeline,self.snapshot)
        self.assertEqual(out['new_jobs_enqueued'],0);self.assertEqual(out['excluded_changed_since_snapshot'],1)
        self.assertEqual(out['frozen_batch']['changed_since_snapshot'],1)
    def test_failed_transaction_keeps_freeze_and_can_resume_exactly(self):
        self.analyzed(1);before=self.side.database.read_bytes()
        with patch.object(TranslationStore,'enqueue',side_effect=RuntimeError('synthetic stop')):
            with self.assertRaises(RuntimeError):b.apply(self.pipeline,self.snapshot)
        self.assertTrue(self.snapshot.exists());self.assertEqual(before,self.side.database.read_bytes())
        self.analyzed(2);out=b.apply(self.pipeline,self.snapshot)
        self.assertEqual(out['new_jobs_enqueued'],1);self.assertEqual(out['frozen_batch']['new_candidates_outside_snapshot'],1)
    def test_corrupt_or_other_database_snapshot_rejected(self):
        self.analyzed(1);b.apply(self.pipeline,self.snapshot)
        raw=json.loads(self.snapshot.read_text());raw['budget_target']=99;self.snapshot.write_text(json.dumps(raw))
        with self.assertRaises(b.BatchError):b.apply(self.pipeline,self.snapshot)
    def test_missing_sidecar_not_created_by_plan(self):
        self.side.database.unlink()
        with self.assertRaises(b.BatchError):b.plan(self.pipeline)
        self.assertFalse(self.side.database.exists())
    def test_unknown_global_queue_after_freeze_rejected(self):
        self.analyzed(1);b.apply(self.pipeline,self.snapshot)
        extra=self.analyzed(2);self.side.enqueue([extra],2)
        with self.assertRaisesRegex(b.BatchError,'outside_batch'):b.apply(self.pipeline,self.snapshot)
    def test_budget_accounts_for_pending_jobs_outside_current_scope(self):
        c=self.analyzed(1);self.side.enqueue([c],1)
        with self.store.db(write=True) as db:db.execute("UPDATE pipeline_results SET result_json=? WHERE source_id='1'",(canonical(dict(title='中文',summary='中文摘要',module='app',problem_type='bug',evidence=[])),))
        self.analyzed(2);plan=b.plan(self.pipeline)
        self.assertEqual(plan['existing_reserved_attempts'],1);self.assertEqual(plan['proposed_absolute_budget'],3)
    def test_global_ready_cannot_complete_unready_frozen_batch(self):
        c=self.analyzed(1);self.finish(c);self.analyzed(2)
        out=b.apply(self.pipeline,self.snapshot)
        self.assertEqual(out['translation']['translation_ready'],1);self.assertFalse(out['frozen_batch']['complete'])
        self.assertEqual(out['frozen_batch']['candidates'],2)

if __name__=='__main__':unittest.main()
