from unittest.mock import patch
import unittest, uuid, sqlite3
from tests.test_gateway_feedback_v2 import FeedbackV2Tests, png
from data_gateway.feedback import Feedback

class FeedbackV3Tests(unittest.TestCase):
    setUpClass = classmethod(FeedbackV2Tests.setUpClass.__func__)
    tearDownClass = classmethod(FeedbackV2Tests.tearDownClass.__func__)
    setUp = FeedbackV2Tests.setUp
    body = FeedbackV2Tests.body
    error = FeedbackV2Tests.error
    create = FeedbackV2Tests.create
    request = FeedbackV2Tests.request

    def test_overview_wire_version_keeps_old_clients_and_identical_withdraw_privacy(self):
        import json
        from data_gateway.app import create_gateway
        from agent_core.sql_access import SqlSettings
        issue = self.create()
        self.store.withdraw(self.alice, issue['id'], {'withdrawn':True})
        app = create_gateway(('synthetic_legacy_gateway_token_12345678',), SqlSettings('sqlite:///unused', allowed_tables=('unused',)), accounts=self.accounts, feedback=self.store)
        old = self.request(app, '/api/feedback/overview', token=self.bob)
        new = self.request(app, '/api/feedback/overview', token=self.bob, extra_headers=[(b'x-somnus-feedback-version', b'3')])
        self.assertEqual(old.status_code, 200); self.assertEqual(new.status_code, 200)
        old_value, new_value = json.loads(old.body), json.loads(new.body)
        self.assertEqual(old_value.pop('schema_version'), 2)
        self.assertEqual(new_value.pop('schema_version'), 3)
        self.assertEqual(old_value, new_value); self.assertEqual(old_value['counts']['total'], 0)
        self.assertEqual(self.store.overview(self.bob)['schema_version'], 3)
        bad = self.request(app, '/api/feedback/overview', token=self.bob, extra_headers=[(b'x-somnus-feedback-version', b'3'),(b'x-somnus-feedback-version', b'3')])
        self.assertEqual(bad.status_code, 400)

    def test_withdraw_acl_visibility_restore_and_retained_private_data(self):
        issue=self.create(assignee_id=self.bob_user['id']); ident=issue['id']
        image=png(); aid=self.store.upload_attachment(self.alice,ident,uuid.uuid4().hex,image,'image/png')['attachment']['id']
        self.error('forbidden',self.store.withdraw,self.bob,ident,{'withdrawn':True})
        withdrawn=self.store.withdraw(self.alice,ident,{'withdrawn':True})['issue']
        self.assertTrue(withdrawn['withdrawn']); self.assertEqual(withdrawn['withdrawn_at'],self.now)
        self.assertFalse(withdrawn['can_update_status'])
        self.assertEqual(self.store.issues(self.bob,{})['total'],0)
        self.assertEqual(self.store.issues(self.bob,{'view':'withdrawn'})['total'],0)
        self.assertEqual(self.store.issues(self.alice,{'view':'withdrawn'})['total'],1)
        self.assertEqual(self.store.overview(self.admin)['counts']['total'],0)
        self.error('not_found',self.store.issue,self.bob,ident)
        self.error('not_found',self.store.set_status,self.bob,ident,'resolved')
        self.error('not_found',self.store.attachment,self.bob,ident,aid)
        self.assertEqual(self.store.attachment(self.admin,ident,aid)['data'],image)
        self.assertTrue(self.store.issue(self.alice,ident,raw=True)['raw_text'])
        self.error('issue_withdrawn',self.store.manage,self.alice,ident,{'priority':'P0'})
        self.error('issue_withdrawn',self.store.set_status,self.admin,ident,'resolved')
        self.error('issue_withdrawn',self.store.upload_attachment,self.alice,ident,uuid.uuid4().hex,image,'image/png')
        self.error('invalid_request',self.store.manage,self.alice,ident,{'withdrawn':False})
        self.store.withdraw(self.admin,ident,{'withdrawn':False})
        self.assertEqual(self.store.issue(self.bob,ident)['issue']['status'],'new')
        self.assertEqual(self.store.attachment(self.alice,ident,aid)['data'],image)

    def test_report_projection_hides_withdrawn_and_preserves_stored_snapshot(self):
        issue=self.create(title='PRIVATE-WITHDRAWN-TITLE',summary='PRIVATE-WITHDRAWN-SUMMARY')
        with self.store._db(write=True) as db: db.execute('UPDATE feedback_issues SET created_at=?',(self.now-7*86400,))
        report=self.store.generate_week()
        with self.store._db() as db: original=db.execute('SELECT report_json FROM feedback_reports').fetchone()[0]
        self.store.withdraw(self.alice,issue['id'],{'withdrawn':True})
        visible=self.store.report(self.bob,report['id'])['report']
        self.assertTrue(visible['filtered_withdrawn']); self.assertEqual(visible['issue_count'],0)
        self.assertNotIn('PRIVATE-WITHDRAWN',str(visible)); self.assertNotIn(issue['id'],str(visible))
        with self.store._db() as db: self.assertEqual(db.execute('SELECT report_json FROM feedback_reports').fetchone()[0],original)
        self.store.withdraw(self.alice,issue['id'],{'withdrawn':False})
        self.assertEqual(self.store.report(self.bob,report['id'])['report'],report)

    def test_upload_rechecks_withdrawal_after_decode(self):
        issue=self.create(); image=png()
        from data_gateway.feedback_images import validate_image
        def decode(data,mime):
            self.store.withdraw(self.alice,issue['id'],{'withdrawn':True})
            return validate_image(data,mime)
        with patch('data_gateway.feedback_images.validate_image',side_effect=decode):
            self.error('issue_withdrawn',self.store.upload_attachment,self.alice,issue['id'],uuid.uuid4().hex,image,'image/png')
        self.assertEqual(self.store.attachments(self.alice,issue['id'])['items'],[])

    def test_schema2_migration_retains_payload_and_images(self):
        issue=self.create(); ident=issue['id']
        aid=self.store.upload_attachment(self.alice,ident,uuid.uuid4().hex,png(),'image/png')['attachment']['id']
        with self.store._db(write=True) as db:
            digest=db.execute('SELECT payload_hash FROM feedback_issues').fetchone()[0]
            db.execute('ALTER TABLE feedback_issues DROP COLUMN withdrawn_at')
            db.execute('ALTER TABLE feedback_issues DROP COLUMN withdrawn')
            db.execute('PRAGMA user_version=2')
        migrated=Feedback(self.store.database,self.accounts,clock=lambda:self.now)
        self.assertFalse(migrated.issue(self.alice,ident)['issue']['withdrawn'])
        self.assertTrue(migrated.attachment(self.alice,ident,aid)['data'])
        with migrated._db() as db:
            self.assertEqual(db.execute('SELECT payload_hash FROM feedback_issues').fetchone()[0],digest)
            self.assertEqual(db.execute('PRAGMA user_version').fetchone()[0],3)
        Feedback(self.store.database,self.accounts,clock=lambda:self.now)

del FeedbackV2Tests
