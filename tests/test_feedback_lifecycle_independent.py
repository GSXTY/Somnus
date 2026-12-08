from contextlib import nullcontext
"""Independent lifecycle acceptance; real temporary stores and real Accounts.

No provider, source SQL network or user profile is accessed. Production startup
hooks are taken from the existing fixture, not a hand-built lifecycle DTO.
"""
from concurrent.futures import ThreadPoolExecutor
import json
import hashlib
from datetime import datetime
from zoneinfo import ZoneInfo
import unittest
import uuid
import zipfile
from pathlib import Path
from types import ModuleType
from types import SimpleNamespace
from unittest.mock import patch
from tests import test_direct_feedback_workflow_acceptance as fixture


class LifecycleIndependent(unittest.TestCase):
    setUpClass=classmethod(fixture.DirectWorkflowAcceptance.setUpClass.__func__)
    tearDownClass=classmethod(fixture.DirectWorkflowAcceptance.tearDownClass.__func__)
    setUp=fixture.DirectWorkflowAcceptance.setUp
    state=fixture.DirectWorkflowAcceptance.state
    body=fixture.DirectWorkflowAcceptance.body
    mutate=fixture.DirectWorkflowAcceptance.mutate
    history=fixture.DirectWorkflowAcceptance.history
    error=fixture.DirectWorkflowAcceptance.error

    def tearDown(self):
        self.assertEqual(self.model.calls,0)

    def assign(self,kind,user=None):
        return self.mutate(kind,self.alice,self.body(kind,'direct_assign',assignee_id=(user or self.alice_user)['id']))

    def progress(self,kind,text):
        self.mutate(kind,self.alice,self.body(kind,'follow_up',note=text))
        return next(event for event in self.history(kind)['items'] if event.get('is_progress') and event['note']==text)

    def test_resolve_requires_assignee_owner_and_result_then_audited_result_edit_preserves_time(self):
        for kind in ('app','manual'):
            with self.subTest(kind=kind):
                self.assertEqual(self.state(kind)['handling']['lifecycle_version'],1)
                self.assertIn(self.error(self.mutate,kind,self.alice,self.body(kind,'direct_status',status='resolved')).code,('assignee_required','resolution_required','forbidden'))
                self.assign(kind,self.bob_user)
                self.assertEqual(self.error(self.mutate,kind,self.alice,self.body(kind,'update',status='resolved',resolution='Not the assignee')).status,403)
                missing=self.error(self.mutate,kind,self.bob,self.body(kind,'update',self.bob,status='resolved',resolution='  '))
                self.assertEqual(missing.status,409);self.assertEqual(missing.code,'resolution_required')
                result=self.mutate(kind,self.bob,self.body(kind,'update',self.bob,status='resolved',resolution='Verified actual outcome'))
                before=result['handling'];self.clock[0]+=37
                self.assertEqual(self.error(self.mutate,kind,self.alice,self.body(kind,'edit_result',resolution='Unauthorized result')).status,403)
                body=self.body(kind,'edit_result',self.bob,resolution='Corrected actual outcome')
                saved=self.mutate(kind,self.bob,body)
                self.assertEqual(saved['handling']['resolved_at'],before['resolved_at'])
                self.assertEqual(saved['handling']['status'],'resolved')
                self.assertEqual(saved['handling']['resolution'],'Corrected actual outcome')
                replay=self.mutate(kind,self.bob,body);self.assertTrue(replay['duplicate']);self.assertEqual(replay['receipt'],saved['receipt'])
                self.assertTrue(any(event['action']=='edit_result' and event['actor']['id']==self.bob_user['id'] for event in self.history(kind)['items']))

    def test_progress_author_not_current_owner_controls_correction_and_retraction(self):
        for kind in ('app','manual'):
            with self.subTest(kind=kind):
                self.assign(kind)
                first=self.progress(kind,'Earlier actual progress')
                self.clock[0]+=10
                latest=self.progress(kind,'Later actual progress')
                self.assign(kind,self.bob_user)
                self.assertEqual(self.error(self.mutate,kind,self.bob,self.body(kind,'correct_progress',self.bob,target_event_id=latest['id'],note='Not my event')).status,403)
                self.mutate(kind,self.alice,self.body(kind,'correct_progress',target_event_id=latest['id'],note='Corrected later progress'))
                self.assertEqual(self.state(kind)['handling']['last_followup_preview'],'Corrected later progress')
                if kind=='app':
                    with self.app.handling_store.db() as db:
                        original=db.execute('SELECT note FROM handling_events WHERE id=?',(latest['id'],)).fetchone()[0]
                else:
                    with self.manual._db() as db:
                        original=json.loads(db.execute('SELECT new_json FROM feedback_detail_events WHERE id=?',(latest['id'],)).fetchone()[0])['manual_workflow_v1']['note']
                self.assertEqual(original,'Later actual progress','Correction must append audit, never rewrite original evidence')
                self.mutate(kind,self.alice,self.body(kind,'retract_progress',target_event_id=latest['id'],reason='Entered on the wrong record'))
                current=self.state(kind)['handling'];self.assertEqual(current['last_followup_preview'],'Earlier actual progress')
                event=next(event for event in self.history(kind)['items'] if event['id']==latest['id'])
                self.assertTrue(event['retracted']);self.assertEqual(event['note'],'')
                self.mutate(kind,self.admin,self.body(kind,'retract_progress',self.admin,target_event_id=first['id'],reason='Admin verified correction'))
                current=self.state(kind)['handling'];self.assertEqual(current['last_followup_preview'],'');self.assertIsNone(current['first_followed_at'])
                if kind=='app':
                    overview=self.app.overview(actor=self.accounts.me(self.alice))
                    filtered=self.app.overview({'followed':'yes'},self.accounts.me(self.alice))
                    listing=self.app.items({'followed':'yes'},self.accounts.me(self.alice))
                else:
                    overview=self.manual.overview(self.alice,{'source_group':'manual','range':'all'})
                    filtered=self.manual.overview(self.alice,{'source_group':'manual','range':'all','followed':'yes'})
                    listing=self.manual.issues(self.alice,{'source_group':'manual','range':'all','followed':'yes'})
                self.assertEqual(overview['handling']['counts']['followed'],0)
                self.assertEqual(sum(day['followed'] for day in overview['handling']['trend']),0)
                self.assertEqual(filtered['handling']['counts']['total'],listing['total'])
                self.assertEqual(listing['total'],0)

    def test_correction_cas_exact_receipt_and_stale_source_rejection(self):
        for kind in ('app','manual'):
            with self.subTest(kind=kind):
                self.assign(kind);event=self.progress(kind,'Original immutable audit')
                body=self.body(kind,'correct_progress',target_event_id=event['id'],note='Effective correction')
                saved=self.mutate(kind,self.alice,body)
                replay=self.mutate(kind,self.alice,body);self.assertTrue(replay['duplicate']);self.assertEqual(replay['receipt'],saved['receipt'])
                self.assertEqual(self.error(self.mutate,kind,self.alice,dict(body,note='Different body same receipt')).status,409)
                stale=dict(body,operation_id=uuid.uuid4().hex,note='New operation with stale version')
                self.assertEqual(self.error(self.mutate,kind,self.alice,stale).status,409)
                fresh=self.body(kind,'retract_progress',target_event_id=event['id'])
                if kind=='app':
                    with self.pipeline.db(write=True) as db:self.pipeline.ingest(db,fixture.original(content='Externally revised source'))
                else:self.manual.edit(self.alice,self.mid,dict(summary='Externally revised source'))
                self.assertEqual(self.error(self.mutate,kind,self.alice,fresh).status,409)
                self.assertEqual(self.state(kind)['handling']['last_followup_preview'],'Effective correction')

    def test_nonempty_status_and_reopen_reasons_and_owner_reopen_are_server_enforced(self):
        for kind in ('app','manual'):
            with self.subTest(kind=kind):
                self.assign(kind)
                for target in ('deferred','closed'):
                    self.assertIn(self.error(self.mutate,kind,self.alice,self.body(kind,'direct_status',status=target)).status,(400,409))
                self.mutate(kind,self.alice,self.body(kind,'direct_status',status='closed',reason='Actual closure reason'))
                self.assertEqual(self.error(self.mutate,kind,self.bob,self.body(kind,'direct_status',self.bob,status='in_progress',reason='Other member reopening')).status,403)
                self.assertIn(self.error(self.mutate,kind,self.alice,self.body(kind,'direct_status',status='in_progress')).status,(400,409))
                self.mutate(kind,self.alice,self.body(kind,'direct_status',status='in_progress',reason='Actual reopened evidence'))
                self.assertEqual(self.state(kind)['handling']['status'],'in_progress')

    def test_actual_manual_service_contract_survives_native_cleaners_for_result_and_progress_actions(self):
        from server import team_feedback as bridge
        self.assign('manual');event=self.progress('manual','Actual native progress')
        calls=[]
        def transport(suffix,*,method,body,query,**kwargs):
            calls.append((suffix,method))
            if suffix.endswith('/events'):return self.manual.handling_events(self.alice,self.mid,query)
            if '/operations/' in suffix:return self.manual.handling_operation(self.alice,self.mid,suffix.rsplit('/',1)[1])
            if method=='POST':return self.manual.handling_mutate(self.alice,self.mid,body)
            return self.manual.handling(self.alice,self.mid)
        client=SimpleNamespace(connection=object(),_transport=transport,_session=lambda:(dict(url='https://fixture.example',account_session=dict(user=dict(self.accounts.me(self.alice)))),None,None))
        with nullcontext():
            state=bridge.FeedbackClient.call(client,'handling',ident=self.mid)
            self.assertEqual(state['handling']['lifecycle_version'],1)
            self.assertTrue(state['handling']['permissions']['can_add_progress'])
            history=bridge.FeedbackClient.call(client,'handling_events',ident=self.mid,query={'limit':'10'})
            original=next(row for row in history['items'] if row['id']==event['id'])
            self.assertTrue(original['can_edit']);self.assertTrue(original['can_retract'])
            body=self.body('manual','correct_progress',target_event_id=event['id'],note='Native corrected progress')
            result=bridge.FeedbackClient.call(client,'handling_mutate',ident=self.mid,body=body)
            receipt=bridge.FeedbackClient.call(client,'handling_operation',ident=self.mid,attachment_ident=body['operation_id'])
            self.assertEqual(receipt['receipt'],result['receipt'])
            resolved=bridge.FeedbackClient.call(client,'handling_mutate',ident=self.mid,body=self.body('manual','update',status='resolved',resolution='Native verified result'))
            self.assertEqual(resolved['handling']['resolution'],'Native verified result')
            self.assertTrue(resolved['handling']['permissions']['can_edit_resolution'])
        self.assertTrue(all(path.startswith('issues/'+self.mid+'/handling') for path,_ in calls))

    def test_legacy_empty_resolved_result_is_not_fabricated_and_get_is_readonly(self):
        for kind in ('app','manual'):
            with self.subTest(kind=kind):
                self.assign(kind)
                original_time=self.clock[0]-86400
                if kind=='app':
                    database=self.app.handling_store.database
                    with self.app.handling_store.db(write=True) as db:
                        db.execute("UPDATE handling_current SET status='resolved',resolution='',resolved_at=? WHERE source_id='1'",(original_time,))
                else:
                    database=self.manual.database
                    with self.manual._db(write=True) as db:
                        db.execute("UPDATE feedback_issues SET status='resolved',resolution='',resolved_at=? WHERE id=?",(original_time,self.mid))
                before=hashlib.sha256(database.read_bytes()).hexdigest()
                value=self.state(kind)['handling']
                self.assertEqual(value['status'],'resolved');self.assertEqual(value['resolution'],'')
                self.assertEqual(value['resolved_at'],original_time)
                self.assertEqual(hashlib.sha256(database.read_bytes()).hexdigest(),before)
                self.mutate(kind,self.alice,self.body(kind,'edit_result',resolution='Explicitly supplied legacy result'))
                self.assertEqual(self.state(kind)['handling']['resolved_at'],original_time)

    def test_shipped_r6_direct_terminal_audits_remain_in_r9_metric_history(self):
        # Execute the exact previously shipped writer, not an idealized event.
        archive=Path(__file__).parent/'fixtures/feedback_r6_direct.py.txt'
        code=archive.read_bytes()
        historical=ModuleType('historical_r6_direct')
        historical.__file__=str(archive)+'!data_gateway/direct_feedback_workflow.py'
        exec(compile(code,historical.__file__,'exec'),historical.__dict__)
        for kind in ('app','manual'):
            with self.subTest(kind=kind):
                for target in ('resolved','closed'):
                    body=self.body(kind,'direct_status',status=target)
                    if kind=='app':
                        with self.pipeline.db() as source_db:
                            source=source_db.execute('SELECT id,source_id,current_hash FROM pipeline_sources WHERE id=?',(self.ident,)).fetchone()
                        with self.app.handling_store.db(write=True) as db:
                            historical.pipeline_apply(self.app.handling_store,db,source,self.accounts.me(self.alice),body,lambda ident:self.app.account_info(ident))
                    else:historical.manual_mutate(self.manual,self.alice,self.mid,body)
                overview=self.app.overview(actor=self.accounts.me(self.alice)) if kind=='app' else self.manual.overview(self.alice,{'source_group':'manual','range':'all'})
                h=overview['handling'];self.assertEqual(h['counts']['closed'],1);self.assertEqual(h['counts']['resolved'],0)
                self.assertEqual(sum(day['resolved'] for day in h['trend']),1)
                self.assertEqual(sum(day['closed'] for day in h['trend']),1)
                old=[event for event in self.history(kind)['items'] if event['action']=='direct_status']
                self.assertEqual(len(old),2);self.assertTrue(all(not event['meaningful'] for event in old))

    def test_progress_target_is_exact_same_subject_and_concurrent_corrections_do_not_overwrite(self):
        for kind in ('app','manual'):
            with self.subTest(kind=kind):
                self.assign(kind);event=self.progress(kind,'Concurrent original')
                if kind=='app':
                    with self.pipeline.db(write=True) as db:self.pipeline.ingest(db,fixture.original('2'))
                    before=self.ident;self.ident=uuid.uuid5(uuid.NAMESPACE_URL,'somnus:user_feedback:2').hex
                else:
                    before=self.mid
                    self.mid=self.manual.create(self.alice,dict(client_id=uuid.uuid4().hex,title='Other subject',summary='Other original',source='manual',product='Device A'))['issue']['id']
                try:
                    self.assign(kind);other=self.progress(kind,'Different subject progress')
                finally:
                    if kind=='app':self.ident=before
                    else:self.mid=before
                wrong=self.body(kind,'correct_progress',target_event_id=other['id'],note='Cross-subject edit')
                self.assertEqual(self.error(self.mutate,kind,self.alice,wrong).status,404)
                left=self.body(kind,'correct_progress',target_event_id=event['id'],note='Concurrent left')
                right=dict(left,operation_id=uuid.uuid4().hex,note='Concurrent right')
                def apply(body):
                    try:return self.mutate(kind,self.alice,body)
                    except (fixture.AccountError,fixture.PipelineError) as error:return error
                with ThreadPoolExecutor(2) as pool:results=list(pool.map(apply,(left,right)))
                self.assertEqual(sum(isinstance(result,dict) for result in results),1)
                self.assertEqual(sum(not isinstance(result,dict) and result.status==409 for result in results),1)
                correction=next(row for row in self.history(kind)['items'] if row['action']=='correct_progress')
                invalid=self.body(kind,'retract_progress',target_event_id=correction['id'])
                self.assertEqual(self.error(self.mutate,kind,self.alice,invalid).status,404)

    def test_terminal_to_terminal_transitions_keep_actual_daily_resolution_and_close_events(self):
        start=self.now
        for kind in ('app','manual'):
            with self.subTest(kind=kind):
                self.clock[0]=start;self.assign(kind)
                self.mutate(kind,self.alice,self.body(kind,'update',status='resolved',resolution='Initial verified result'))
                self.clock[0]=start+86400
                self.mutate(kind,self.alice,self.body(kind,'direct_status',status='closed',reason='Closed after verified review'))
                self.clock[0]=start+2*86400
                self.mutate(kind,self.alice,self.body(kind,'update',status='resolved',resolution='Verified after new evidence',reason='New evidence reopens closure'))
                overview=self.app.overview(actor=self.accounts.me(self.alice)) if kind=='app' else self.manual.overview(self.alice,{'source_group':'manual','range':'all'})
                days={day['date']:day for day in overview['handling']['trend']}
                close_day=datetime.fromtimestamp(start+86400,ZoneInfo('Asia/Shanghai')).date().isoformat()
                resolve_day=datetime.fromtimestamp(start+2*86400,ZoneInfo('Asia/Shanghai')).date().isoformat()
                self.assertEqual(days[close_day]['closed'],1)
                self.assertEqual(days[resolve_day]['resolved'],1)
                history=self.history(kind)['items']
                close=next(event for event in history if event['created_at']==start+86400)
                resolved=next(event for event in history if event['created_at']==start+2*86400)
                self.assertEqual((close['action'],close['old_status'],close['new_status']),('close','resolved','closed'))
                self.assertEqual(close['reason'],'Closed after verified review')
                self.assertEqual(close['changes']['resolution'],{'from':'Initial verified result','to':''})
                self.assertEqual((resolved['action'],resolved['old_status'],resolved['new_status']),('resolve','closed','resolved'))
                self.assertEqual(resolved['reason'],'New evidence reopens closure')
                self.assertEqual(resolved['changes']['resolution'],{'from':'','to':'Verified after new evidence'})
                value=self.state(kind)['handling']
                self.assertEqual(value['result_updated_at'],start+2*86400)
                self.assertEqual(value['result_updated_by']['id'],self.alice_user['id'])


if __name__=='__main__':unittest.main()
