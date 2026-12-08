"""Independent manual-only deletion acceptance on real isolated Accounts/SQLite."""
from concurrent.futures import ThreadPoolExecutor
import json
import unittest
import uuid
from tests import test_feedback_lifecycle_independent as fixture
from tests import test_gateway_feedback_v2 as images
from tests import test_mobile_feedback as mobile
from data_gateway.app_feedback_sync import upsert
from data_gateway import manual_feedback_workflow as workflow
from data_gateway.feedback import week_bounds


class ManualDeleteIndependent(unittest.TestCase):
    setUpClass=classmethod(fixture.LifecycleIndependent.setUpClass.__func__)
    tearDownClass=classmethod(fixture.LifecycleIndependent.tearDownClass.__func__)
    setUp=fixture.LifecycleIndependent.setUp
    state=fixture.LifecycleIndependent.state
    body=fixture.LifecycleIndependent.body
    mutate=fixture.LifecycleIndependent.mutate
    history=fixture.LifecycleIndependent.history
    error=fixture.LifecycleIndependent.error
    assign=fixture.LifecycleIndependent.assign

    def test_author_delete_admin_restore_preserve_content_progress_and_default_aggregations(self):
        self.assign('manual',self.bob_user)
        self.mutate('manual',self.bob,self.body('manual','follow_up',self.bob,note='Real progress must survive deletion'))
        image=images.png();attachment=self.manual.upload_attachment(self.alice,self.mid,uuid.uuid4().hex,image,'image/png')['attachment']['id']
        original=self.manual.issue(self.alice,self.mid,raw=True)
        before=self.state('manual')['handling']
        denied=self.error(self.mutate,'manual',self.bob,self.body('manual','soft_delete',self.bob,reason='Assignee is not submitter'))
        self.assertEqual(denied.status,403)
        request=self.body('manual','soft_delete',reason='Actually deleted by submitter')
        saved=self.mutate('manual',self.alice,request);self.assertTrue(saved['deleted']);self.assertEqual(saved['deletion_version'],1)
        self.assertEqual(self.manual.issues(self.admin,{'source_group':'manual','range':'all'})['total'],0)
        overview=self.manual.overview(self.admin,{'source_group':'manual','range':'all'})
        self.assertEqual(overview['counts']['total'],0);self.assertEqual(overview['handling']['top_pending'],[])
        self.assertNotIn('Original title',self.manual.export_csv(self.admin,{'source_group':'manual','range':'all'}).decode('utf-8-sig'))
        self.assertEqual(self.error(self.manual.issue,self.bob,self.mid).status,404)
        self.assertEqual(self.error(self.manual.attachment,self.bob,self.mid,attachment).status,404)
        self.assertEqual(self.manual.attachment(self.alice,self.mid,attachment)['data'],image)
        self.assertEqual(self.error(self.manual.issues,self.alice,{'source_group':'manual','view':'deleted'}).status,403)
        deleted=self.manual.issues(self.admin,{'source_group':'manual','view':'deleted'})
        self.assertEqual(deleted['total'],1);self.assertEqual(deleted['items'][0]['id'],self.mid)
        self.assertEqual(self.error(self.mutate,'manual',self.alice,self.body('manual','restore_feedback',reason='Submitter cannot restore')).status,403)
        restored=self.mutate('manual',self.admin,self.body('manual','restore_feedback',self.admin,reason='Admin verified recovery'))
        self.assertFalse(restored['deleted'])
        current=self.state('manual')['handling'];self.assertEqual(current['status'],before['status']);self.assertEqual(current['assignee']['id'],before['assignee']['id']);self.assertEqual(current['last_followup_preview'],before['last_followup_preview'])
        self.assertEqual(self.manual.issue(self.alice,self.mid,raw=True)['raw_text'],original['raw_text'])
        self.assertEqual(self.manual.attachment(self.alice,self.mid,attachment)['data'],image)
        self.assertEqual(self.manual.issues(self.admin,{'source_group':'manual','range':'all'})['total'],1)
        operations=[e for e in self.history('manual')['items'] if e['action'] in ('soft_delete','restore_feedback')]
        self.assertEqual(len(operations),2);self.assertTrue(all(not e['meaningful'] and not e['is_progress'] for e in operations))
        replay=self.mutate('manual',self.alice,request);self.assertTrue(replay['duplicate']);self.assertEqual(replay['receipt'],saved['receipt'])
        self.assertFalse(self.manual.issue(self.alice,self.mid)['issue']['deleted'],'Replaying old deletion receipt must not delete a restored record again')

    def test_all_supported_active_write_paths_cannot_bypass_deleted_state(self):
        self.mutate('manual',self.alice,self.body('manual','soft_delete'))
        row=self.manual.issue(self.alice,self.mid)['issue'];version=row['version']
        operations=[
            (self.manual.edit,(self.alice,self.mid,{'summary':'Must not edit','expected_version':version})),
            (self.manual.manage,(self.alice,self.mid,{'archived':True,'expected_version':version})),
            (self.manual.withdraw,(self.alice,self.mid,{'withdrawn':False,'expected_version':version})),
            (self.manual.withdraw,(self.alice,self.mid,{'withdrawn':True,'expected_version':version})),
            (self.manual.upload_attachment,(self.alice,self.mid,uuid.uuid4().hex,images.png(),'image/png')),
            (self.mutate,('manual',self.admin,self.body('manual','direct_status',self.admin,status='in_progress'))),
            (self.mutate,('manual',self.admin,self.body('manual','direct_assign',self.admin,assignee_id=self.admin_user['id']))),
            (self.mutate,('manual',self.admin,self.body('manual','follow_up',self.admin,note='Must not append progress'))),
        ]
        for callback,args in operations:
            with self.subTest(operation=callback.__name__):self.assertIn(self.error(callback,*args).status,(403,404,409,410))
        after=self.manual.issue(self.alice,self.mid)['issue']
        self.assertEqual(after['version'],version);self.assertFalse(after['withdrawn']);self.assertFalse(after['archived'])
        self.assertEqual(after['summary'],'Original summary');self.assertEqual(self.manual.attachments(self.alice,self.mid)['items'],[])

    def test_deleted_view_and_restore_do_not_reset_independent_withdrawal_or_archive(self):
        original=self.mid
        try:
            for flag in ('withdrawn','archived'):
                with self.subTest(flag=flag):
                    self.mid=self.manual.create(self.alice,dict(client_id=uuid.uuid4().hex,title='Independent flags '+flag,summary='Real source',source='manual',product='Device A'))['issue']['id']
                    version=self.manual.issue(self.alice,self.mid)['issue']['version']
                    if flag=='withdrawn':self.manual.withdraw(self.alice,self.mid,{'withdrawn':True,'expected_version':version})
                    else:self.manual.manage(self.alice,self.mid,{'archived':True,'expected_version':version})
                    self.mutate('manual',self.alice,self.body('manual','soft_delete'))
                    deleted=self.manual.issues(self.admin,{'source_group':'manual','view':'deleted'})
                    self.assertIn(self.mid,[row['id'] for row in deleted['items']])
                    self.mutate('manual',self.admin,self.body('manual','restore_feedback',self.admin))
                    restored=self.manual.issue(self.alice,self.mid)['issue'];self.assertTrue(restored[flag]);self.assertFalse(restored['deleted'])
                    self.assertNotIn(self.mid,[row['id'] for row in self.manual.issues(self.alice,{'source_group':'manual'})['items']])
        finally:self.mid=original

    def test_concurrent_delete_same_receipt_and_current_version_conflicts_are_atomic(self):
        left=self.body('manual','soft_delete');right=dict(left,operation_id=uuid.uuid4().hex)
        def apply(body):
            try:return self.mutate('manual',self.alice,body)
            except (fixture.fixture.AccountError,fixture.fixture.PipelineError) as error:return error
        with ThreadPoolExecutor(2) as pool:results=list(pool.map(apply,(left,right)))
        self.assertEqual(sum(isinstance(row,dict) for row in results),1);self.assertEqual(sum(not isinstance(row,dict) and row.status==409 for row in results),1)
        winner=left if isinstance(results[0],dict) else right;saved=next(row for row in results if isinstance(row,dict))
        replay=self.mutate('manual',self.alice,winner);self.assertTrue(replay['duplicate']);self.assertEqual(replay['receipt'],saved['receipt'])
        self.assertEqual(self.error(self.mutate,'manual',self.alice,dict(winner,reason='Changed same operation')).status,409)
        self.assertEqual(len([e for e in self.history('manual')['items'] if e['action']=='soft_delete']),1)

    def test_immutable_weekly_report_and_current_exports_exclude_deleted_then_restore(self):
        start='2026-11-23';_,_,lower,_=week_bounds(start)
        with self.manual._db(write=True) as db:db.execute('UPDATE feedback_issues SET created_at=? WHERE id=?',(lower+10,self.mid))
        report=self.manual.generate_week(start)
        with self.manual._db() as db:stored=db.execute('SELECT report_json FROM feedback_reports WHERE id=?',(report['id'],)).fetchone()[0]
        self.mutate('manual',self.alice,self.body('manual','soft_delete'))
        visible=self.manual.report(self.bob,report['id'])['report'];self.assertEqual(visible['issue_count'],0);self.assertNotIn(self.mid,json.dumps(visible))
        with self.manual._db() as db:self.assertEqual(db.execute('SELECT report_json FROM feedback_reports WHERE id=?',(report['id'],)).fetchone()[0],stored)
        self.mutate('manual',self.admin,self.body('manual','restore_feedback',self.admin))
        self.assertEqual(self.manual.report(self.bob,report['id'])['report']['issue_count'],1)

    def test_mobile_source_in_same_feedback_store_cannot_be_manually_deleted(self):
        with self.manual._db(write=True) as db:
            upsert(db,mobile.record(id='700'),self.clock[0])
            row=db.execute("SELECT * FROM feedback_issues WHERE source='mobile_app'").fetchone();ident=row['id']
            body=dict(action='soft_delete',expected_version=row['version'],expected_source_hash=workflow.source_hash(row),operation_id=uuid.uuid4().hex)
        error=self.error(self.manual.handling_mutate,self.admin,ident,body)
        self.assertIn(error.status,(403,409));self.assertNotIn(error.code,('source_changed','handling_version_conflict'))
        self.assertEqual(self.manual.issues(self.admin,{'source_group':'mobile_app'})['total'],1)

    def test_new_weekly_generation_does_not_include_already_deleted_feedback(self):
        start='2026-11-23';_,_,lower,_=week_bounds(start)
        with self.manual._db(write=True) as db:db.execute('UPDATE feedback_issues SET created_at=? WHERE id=?',(lower+10,self.mid))
        self.mutate('manual',self.alice,self.body('manual','soft_delete'))
        report=self.manual.generate_week(start)
        self.assertEqual(report['issue_count'],0);self.assertNotIn(self.mid,json.dumps(report))


if __name__=='__main__':unittest.main()
