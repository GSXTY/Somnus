from concurrent.futures import ThreadPoolExecutor
from contextlib import redirect_stdout
from io import StringIO
import json
from pathlib import Path
import sqlite3
import tempfile
import threading
import unittest
from unittest.mock import patch

from data_gateway.accounts import AccountError
from data_gateway.feedback import Feedback, previous_week, week_bounds
from data_gateway.feedback_ai import FeedbackAI
from tests.test_gateway_feedback import FeedbackTests

class FakeAI:
    calls=0
    def __init__(self): self.payloads=[]; self.error=False; self.callback=None
    def weekly_profile(self): return dict(id='synthetic',label='Synthetic',model='synthetic-model',vision=False)
    @staticmethod
    def public(profile): return profile
    def weekly_summary(self,payload,profile):
        self.calls+=1; self.payloads.append(payload)
        if self.callback: self.callback()
        if self.error: raise RuntimeError('PRIVATE_PROVIDER_ERROR')
        ident=payload['sources'][0]['id']
        return dict(overview='AI interpretation of public sample.',highlights=[dict(text='Public issue cluster.',source_issue_ids=[ident])],
                    recommendations=[dict(text='Consider reviewing the product.',source_issue_ids=[ident])])

class WeeklyAITests(unittest.TestCase):
    setUpClass=classmethod(FeedbackTests.setUpClass.__func__)
    tearDownClass=classmethod(FeedbackTests.tearDownClass.__func__)
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name);self.ai=FakeAI()
        self.store=Feedback(self.root/'feedback.sqlite3',self.accounts,clock=lambda:self.now,
                            weekly_ai=self.ai,ai_database=self.root/'weekly-ai.sqlite3')
        self.start=previous_week(self.now)
    def issue(self,number=0,summary='Reviewed public summary'):
        body=dict(client_id='synthetic-client-'+str(number),title='Public question '+str(number),summary=summary,
                  category='manual' if False else 'other',product='Product',source='chat_import',
                  raw_text='PRIVATE_RAW_MARKER owner@email.invalid',source_name='PRIVATE_FILENAME.txt')
        ident=self.store.create(self.alice,body)['issue']['id']
        with self.store._db(write=True) as db:
            db.execute('UPDATE feedback_issues SET created_at=? WHERE id=?',(week_bounds(self.start)[2]+number+1,ident))
        return ident
    def test_only_public_projection_and_exact_rules_immutable(self):
        ident=self.issue()
        def no_locked_database():
            with self.store._db(write=True) as db: db.execute('SELECT 1')
            with self.store._ai_db() as db: db.execute('BEGIN IMMEDIATE');db.rollback()
        self.ai.callback=no_locked_database
        rules=self.store.generate_week()
        with self.store._db() as db: original=db.execute('SELECT report_json FROM feedback_reports').fetchone()[0]
        report=self.store.report(self.bob,rules['id'])['report']
        self.assertEqual(report['counts']['total'],1)
        self.assertEqual(report['method'],'rules-v1')
        self.assertEqual(report['model_status'],'not_enabled')
        self.assertEqual(report['ai']['status'],'ready')
        payload=self.ai.payloads[0]
        self.assertEqual(set(payload['sources'][0]),{'id','title','summary','category','product'})
        self.assertEqual(payload['sources'][0]['id'],ident)
        self.assertNotIn('PRIVATE',json.dumps(payload))
        self.assertNotIn('username',json.dumps(payload))
        self.store.generate_week();self.store.enrich_week(self.start)
        self.assertEqual(self.ai.calls,1)
        with self.store._db() as db: self.assertEqual(db.execute('SELECT report_json FROM feedback_reports').fetchone()[0],original)
    def test_coverage_caps_sample_and_never_reads_raw_columns(self):
        for number in range(55):self.issue(number,'Public '+('x'*1190))
        report=self.store.generate_week()
        ai=self.store.report(self.admin,report['id'])['report']['ai']
        self.assertLessEqual(len(ai['source_issue_ids']),50)
        self.assertTrue(ai['coverage']['truncated'])
        self.assertEqual(ai['coverage']['total_issue_count'],55)
        self.assertEqual(ai['coverage']['included_issue_count'],len(ai['source_issue_ids']))
        self.assertLessEqual(len(json.dumps(self.ai.payloads[0],ensure_ascii=False).encode()),32768)
        self.assertTrue(set(ai['source_issue_ids'])<=set(report['source_issue_ids']))
    def test_failure_pending_and_concurrent_claim_never_retry(self):
        self.issue();self.ai.error=True
        rules=self.store.generate_week()
        self.assertEqual(self.store.report(self.admin,rules['id'])['report']['ai']['status'],'failed')
        self.store.enrich_week(self.start);self.assertEqual(self.ai.calls,1)
        with self.store._ai_db() as db:
            data=self.store._ai_empty('pending',1,self.now)
            db.execute('UPDATE weekly_ai SET value_json=?',(json.dumps(data),));db.commit()
        self.assertEqual(self.store.enrich_week(self.start)['status'],'pending')
        self.assertEqual(self.ai.calls,1)
    def test_two_enrichers_have_one_paid_claim_and_do_not_hold_db_locks(self):
        self.issue();self.store.weekly_ai=None;self.store.generate_week();self.store.weekly_ai=self.ai
        entered=threading.Event();release=threading.Event()
        self.ai.callback=lambda:(entered.set(),release.wait(3))
        with ThreadPoolExecutor(max_workers=2) as pool:
            first=pool.submit(self.store.enrich_week,self.start)
            self.assertTrue(entered.wait(3))
            second=pool.submit(self.store.enrich_week,self.start)
            self.assertEqual(second.result(3)['status'],'pending')
            release.set();self.assertEqual(first.result(3)['status'],'ready')
        self.assertEqual(self.ai.calls,1)
    def test_any_withdrawal_hides_entire_ai_even_outside_sample_and_post_provider_guard(self):
        ids=[self.issue(n) for n in range(51)]
        rules=self.store.generate_week()
        self.store.withdraw(self.alice,ids[-1],{'withdrawn':True})
        projected=self.store.report(self.bob,rules['id'])['report']
        self.assertEqual(projected['ai']['status'],'stale')
        self.assertIsNone(projected['ai']['summary'])
        self.assertEqual(projected['ai']['coverage']['total_issue_count'],50)
        self.assertNotIn('AI interpretation',json.dumps(projected))
        self.assertEqual(self.store.reports(self.bob,{})['items'][0]['ai_status'],'stale')
    def test_withdraw_during_provider_completion_is_not_stored_as_ready(self):
        ident=self.issue()
        self.ai.callback=lambda:self.store.withdraw(self.alice,ident,{'withdrawn':True})
        self.store.generate_week()
        self.assertEqual(self.store._ai_read('week_'+self.start)['status'],'stale')
    def test_get_no_generation_and_corrupt_optional_sidecar_degrades_rules(self):
        self.issue();self.store.weekly_ai=None
        rules=self.store.generate_week()
        for _ in range(3):self.assertNotIn('ai',self.store.report(self.bob,rules['id'])['report'])
        self.assertFalse(self.store.ai_database.exists());self.assertEqual(self.ai.calls,0)
        with self.store._ai_db() as db:
            db.execute('INSERT INTO weekly_ai VALUES (?,?)',(rules['id'],'{}'));db.commit()
        report=self.store.report(self.bob,rules['id'])['report']
        self.assertEqual(report['ai']['status'],'failed');self.assertEqual(report['counts']['total'],1)
        self.assertEqual(self.store.reports(self.bob,{})['items'][0]['ai_status'],'failed')
    def test_no_feedback_no_cost_and_disabled_can_be_explicitly_enriched_once(self):
        empty=self.store.generate_week()
        self.assertEqual(self.store.report(self.admin,empty['id'])['report']['ai']['status'],'empty')
        self.assertEqual(self.ai.calls,0)
        # A separate week with public sources was rules-only until an operator configured AI.
        with self.store._db(write=True) as db: db.execute('DELETE FROM feedback_reports')
        self.store.ai_database.unlink()
        self.issue();self.store.weekly_ai=None;self.store.generate_week()
        self.assertEqual(self.store.enrich_week(self.start)['status'],'not_enabled')
        self.store.weekly_ai=self.ai
        self.assertEqual(self.store.enrich_week(self.start)['status'],'ready')
        self.assertEqual(self.ai.calls,1)
    def test_old_catchup_weeks_remain_rules_only(self):
        ident=self.issue()
        with self.store._db(write=True) as db:db.execute('UPDATE feedback_issues SET created_at=created_at-14*86400 WHERE id=?',(ident,))
        result=self.store.generate_due_weeks()
        self.assertGreaterEqual(len(result['generated_ids']),3)
        self.assertEqual(self.ai.calls,0) # Latest completed week is empty.
        older=result['generated_ids'][0]
        self.assertEqual(self.store.report(self.admin,older)['report'].get('ai'),None)
    def test_latest_global_profile_and_strict_weekly_model_output(self):
        config=self.root/'config.json';state=self.root/'state.json'
        profiles=[dict(id=name,label=name,model='synthetic-model',api_key='SYNTHETIC',base_url='https://provider.invalid/v1',vision=False) for name in ('one','two')]
        config.write_text(json.dumps(dict(enabled=True,active_profile='one',profiles=profiles)));config.chmod(0o600)
        first=FeedbackAI(self.accounts,config,state);second=FeedbackAI(self.accounts,config,state)
        second.select(self.admin,{'profile_id':'two'})
        self.assertEqual(first.weekly_profile()['id'],'two')
        payload=dict(sources=[dict(id='a'*32,title='public')])
        good=dict(overview='Public sample interpretation',highlights=[],recommendations=[])
        with patch.object(first,'_request_json',return_value=good):
            self.assertEqual(first.weekly_summary(payload,first.weekly_profile()),good)
        bad=dict(good,highlights=[dict(text='Claim',source_issue_ids=['b'*32])])
        with patch.object(first,'_request_json',return_value=bad):
            with self.assertRaises(AccountError) as caught:first.weekly_summary(payload,first.weekly_profile())
        self.assertEqual(caught.exception.code,'invalid_ai_response')

    def test_real_cli_initializes_shared_ai_before_weekly_early_return(self):
        from data_gateway.__main__ import main
        ident=self.issue();self.store.weekly_ai=None;self.store.generate_week()
        config=self.root/'provider.json'
        config.write_text(json.dumps(dict(enabled=True,active_profile='provider',
            profiles=[dict(id='provider',label='Provider',model='synthetic-model',api_key='SYNTHETIC_PRIVATE',
                           base_url='https://provider.invalid/v1',vision=False)])))
        config.chmod(0o600)
        env=self.root/'gateway.env'
        env.write_text('\n'.join([
            'DATA_AGENT_GATEWAY_ACCOUNTS_DB='+str(self.accounts.database),
            'DATA_AGENT_GATEWAY_FEEDBACK_DB='+str(self.store.database),
            'DATA_AGENT_GATEWAY_FEEDBACK_AI_CONFIG='+str(config),
            'DATA_AGENT_GATEWAY_FEEDBACK_AI_STATE='+str(self.root/'profile-state.json'),
            'DATA_AGENT_GATEWAY_FEEDBACK_WEEKLY_AI_DB='+str(self.store.ai_database)]))
        output=StringIO()
        narrative=dict(overview='Public sample',highlights=[dict(text='Public cluster',source_issue_ids=[ident])],recommendations=[])
        with patch.dict('os.environ',{},clear=True), patch.object(FeedbackAI,'_request_json',return_value=narrative) as provider, redirect_stdout(output):
            main(['--config',str(env),'weekly-feedback','--ai-week',self.start])
            main(['--config',str(env),'weekly-feedback','--ai-week',self.start])
        self.assertEqual(provider.call_count,1)
        self.assertIn('ready',output.getvalue())
        self.assertNotIn('SYNTHETIC_PRIVATE',output.getvalue())
        self.assertEqual(self.store.report(self.bob,'week_'+self.start)['report']['ai']['status'],'ready')

if __name__=='__main__':unittest.main()
