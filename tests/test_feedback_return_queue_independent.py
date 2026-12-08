"""Atomic return-to-queue acceptance on real synthetic App/manual stores."""
from concurrent.futures import ThreadPoolExecutor
import unittest
import uuid
from tests import test_feedback_lifecycle_independent as lifecycle


class ReturnQueueIndependent(unittest.TestCase):
    setUpClass=classmethod(lifecycle.LifecycleIndependent.setUpClass.__func__)
    tearDownClass=classmethod(lifecycle.LifecycleIndependent.tearDownClass.__func__)
    setUp=lifecycle.LifecycleIndependent.setUp
    state=lifecycle.LifecycleIndependent.state
    body=lifecycle.LifecycleIndependent.body
    mutate=lifecycle.LifecycleIndependent.mutate
    history=lifecycle.LifecycleIndependent.history
    error=lifecycle.LifecycleIndependent.error
    assign=lifecycle.LifecycleIndependent.assign

    def test_atomic_current_and_audit_preserve_progress_and_exact_receipt(self):
        for kind in ('app','manual'):
            with self.subTest(kind=kind):
                self.assign(kind)
                self.mutate(kind,self.alice,self.body(kind,'direct_status',status='in_progress'))
                self.mutate(kind,self.alice,self.body(kind,'follow_up',note='Actual earlier communication'))
                before=self.state(kind)['handling'];self.assertTrue(before['permissions']['can_return_to_queue'])
                body=self.body(kind,'return_to_queue',reason='Actual workload handover')
                saved=self.mutate(kind,self.alice,body);h=saved['handling']
                self.assertEqual(h['status'],'new');self.assertIsNone(h['assignee'])
                if kind=='app':
                    with self.app.handling_store.db() as db:
                        names=tuple(db.execute("SELECT assignee_id,assignee_username,assignee_display_name FROM handling_current WHERE source_id='1'").fetchone())
                else:
                    with self.manual._db() as db:
                        names=tuple(db.execute('SELECT assignee_id,assignee_username,assignee_display_name FROM feedback_issues WHERE id=?',(self.mid,)).fetchone())
                self.assertEqual(names,(None,None,None))
                self.assertEqual(h['first_followed_at'],before['first_followed_at'])
                self.assertEqual(h['last_followup_preview'],before['last_followup_preview'])
                self.assertFalse(h['permissions']['can_return_to_queue'])
                rows=self.history(kind)['items'];event=next(row for row in rows if row['operation_id']==body['operation_id'])
                self.assertEqual(event['action'],'return_to_queue');self.assertFalse(event['meaningful'])
                self.assertEqual(event['actor']['id'],self.alice_user['id']);self.assertEqual(event['reason'],'Actual workload handover')
                self.assertEqual((event['old_status'],event['new_status']),('in_progress','new'))
                if 'assignee' in event['changes']:
                    self.assertEqual(event['changes']['assignee']['from']['id'],self.alice_user['id']);self.assertIsNone(event['changes']['assignee']['to'])
                else:self.assertEqual(event['changes']['assignee_id'],{'from':self.alice_user['id'],'to':None})
                replay=self.mutate(kind,self.alice,body);self.assertTrue(replay['duplicate']);self.assertEqual(replay['receipt'],saved['receipt'])
                self.assertEqual(self.error(self.mutate,kind,self.alice,dict(body,reason='Other body same receipt')).status,409)

    def test_actor_assignment_reason_and_terminal_guards_do_not_partially_write(self):
        for kind in ('app','manual'):
            with self.subTest(kind=kind):
                self.assertFalse(self.state(kind)['handling']['permissions']['can_return_to_queue'])
                self.assertIn(self.error(self.mutate,kind,self.admin,self.body(kind,'return_to_queue',self.admin,reason='Not assigned')).status,(403,409))
                self.assign(kind)
                version=self.state(kind)['handling']['version']
                self.assertEqual(self.error(self.mutate,kind,self.bob,self.body(kind,'return_to_queue',self.bob,reason='Not mine')).status,403)
                self.assertEqual(self.error(self.mutate,kind,self.alice,self.body(kind,'return_to_queue',reason='  ')).status,409)
                unchanged=self.state(kind)['handling'];self.assertEqual(unchanged['version'],version);self.assertEqual(unchanged['assignee']['id'],self.alice_user['id'])
                self.mutate(kind,self.alice,self.body(kind,'update',status='resolved',resolution='Verified actual outcome'))
                self.assertFalse(self.state(kind)['handling']['permissions']['can_return_to_queue'])
                self.assertEqual(self.error(self.mutate,kind,self.admin,self.body(kind,'return_to_queue',self.admin,reason='Cannot silently clear resolution')).status,409)
                self.assertEqual(self.state(kind)['handling']['resolution'],'Verified actual outcome')

    def test_concurrent_owner_and_admin_returns_have_one_commit_and_one_cas_failure(self):
        for kind in ('app','manual'):
            with self.subTest(kind=kind):
                self.assign(kind)
                left=self.body(kind,'return_to_queue',reason='Owner handover')
                right=dict(left,operation_id=uuid.uuid4().hex,reason='Admin handover')
                def apply(pair):
                    token,body=pair
                    try:return self.mutate(kind,token,body)
                    except (lifecycle.fixture.AccountError,lifecycle.fixture.PipelineError) as error:return error
                with ThreadPoolExecutor(2) as pool:outcomes=list(pool.map(apply,((self.alice,left),(self.admin,right))))
                self.assertEqual(sum(isinstance(row,dict) for row in outcomes),1)
                self.assertEqual(sum(not isinstance(row,dict) and row.status==409 for row in outcomes),1)
                self.assertEqual(len([e for e in self.history(kind)['items'] if e['action']=='return_to_queue']),1)
                self.assertEqual(self.state(kind)['handling']['status'],'new');self.assertIsNone(self.state(kind)['handling']['assignee'])

    def test_source_revision_blocks_old_queue_request_without_clearing_owner(self):
        for kind in ('app','manual'):
            with self.subTest(kind=kind):
                self.assign(kind);body=self.body(kind,'return_to_queue',reason='Draft from the previous source revision')
                if kind=='app':
                    with self.pipeline.db(write=True) as db:self.pipeline.ingest(db,lifecycle.fixture.original(content='New source evidence'))
                else:self.manual.edit(self.alice,self.mid,dict(summary='New source evidence'))
                error=self.error(self.mutate,kind,self.alice,body);self.assertEqual(error.status,409)
                self.assertEqual(self.state(kind)['handling']['assignee']['id'],self.alice_user['id'])
                self.assertFalse(any(event['action']=='return_to_queue' for event in self.history(kind)['items']))


if __name__=='__main__':unittest.main()
