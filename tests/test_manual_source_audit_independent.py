"""Real public edits -> immutable source audit -> native history projection."""
import hashlib
import json
from unittest.mock import patch
import unittest
from tests import test_manual_public_issue_caps as public
from tests import test_feedback_lifecycle_independent as lifecycle


class ManualSourceAuditIndependent(unittest.TestCase):
    setUpClass=classmethod(lifecycle.LifecycleIndependent.setUpClass.__func__)
    tearDownClass=classmethod(lifecycle.LifecycleIndependent.tearDownClass.__func__)
    setUp=lifecycle.LifecycleIndependent.setUp
    body=lifecycle.LifecycleIndependent.body
    mutate=lifecycle.LifecycleIndependent.mutate
    error=lifecycle.LifecycleIndependent.error
    state=lifecycle.LifecycleIndependent.state
    client=public.PublicManualIssueCaps.client
    call=public.PublicManualIssueCaps.call

    def edit(self,client,**fields):
        issue=self.call(client,'issue',ident=self.mid)['issue']
        return self.call(client,'edit',ident=self.mid,body=dict(fields,expected_version=issue['version']))

    def test_actual_public_edit_audit_keeps_real_unknowns_and_readonly_projection(self):
        client,_=self.client();self.edit(client,summary='Actually changed source text')
        before=hashlib.sha256(self.manual.database.read_bytes()).hexdigest()
        packet=self.call(client,'handling_events',ident=self.mid,query={'limit':'10'})
        event=next(row for row in packet['items'] if row['action']=='source_edit')
        self.assertTrue(event['id'].isdigit());self.assertIsNone(event['version']);self.assertIsNone(event['source_hash']);self.assertIsNone(event['operation_id'])
        self.assertFalse(event['meaningful']);self.assertFalse(event['is_progress']);self.assertFalse(event['can_edit']);self.assertFalse(event['can_retract'])
        self.assertTrue(event['can_view_source_details']);self.assertTrue(event['can_view_raw'])
        self.assertEqual(event['actor']['id'],self.alice_user['id']);self.assertEqual(event['actor_name_basis'],'current_account')
        self.assertEqual(event['changes']['summary'],{'from':'Original summary','to':'Actually changed source text'})
        with self.manual._db() as db:
            row=db.execute('SELECT old_json,new_json FROM feedback_detail_events WHERE id=?',(event['id'],)).fetchone()
            self.assertEqual(json.loads(row['new_json'])['summary'],'Actually changed source text')
        self.assertEqual(hashlib.sha256(self.manual.database.read_bytes()).hexdigest(),before)
        overview=self.manual.overview(self.alice,{'source_group':'manual','range':'all'})
        self.assertEqual(overview['handling']['counts']['followed'],0);self.assertEqual(self.state('manual')['handling']['last_followup_preview'],'')
        invalid=self.body('manual','correct_progress',target_event_id=event['id'],note='Cannot turn source audit into progress')
        self.assertEqual(self.error(self.mutate,'manual',self.alice,invalid).status,404)

    def test_current_raw_permission_redacts_even_historical_title_and_summary(self):
        client,_=self.client();self.edit(client,title='Sensitive historical title',summary='Sensitive historical summary')
        original=self.manual._dto
        def deny(*args,**kwargs):return dict(original(*args,**kwargs),can_view_raw=False)
        # This is a policy-seam denial, not a claim that current team-read policy
        # denies ordinary members. The public/native route is otherwise real.
        with patch.object(self.manual,'_dto',side_effect=deny):
            packet=self.call(client,'handling_events',ident=self.mid,query={'limit':'10'})
        event=next(row for row in packet['items'] if row['action']=='source_edit')
        self.assertFalse(event['can_view_raw']);self.assertFalse(event['can_view_source_details'])
        serialized=json.dumps(event)
        for marker in ('Sensitive historical','Original title','Original summary'):self.assertNotIn(marker,serialized)
        self.assertTrue(all(change.get('redacted') is True for change in event['changes'].values()))

    def test_source_history_pagination_and_explicit_clipping_preserve_full_database_text(self):
        client,_=self.client()
        for index in range(12):
            self.clock[0]+=1;self.edit(client,summary='Source revision '+str(index))
        first=self.call(client,'handling_events',ident=self.mid,query={'limit':'10','offset':'0'})
        second=self.call(client,'handling_events',ident=self.mid,query={'limit':'10','offset':str(len(first['items']))})
        self.assertEqual(first['total'],12);self.assertEqual(second['total'],12)
        ids=[row['id'] for row in first['items']+second['items']];self.assertEqual(len(ids),12);self.assertEqual(len(set(ids)),12)
        full='界'*3000;self.edit(client,structured={'description':full})
        event=next(row for row in self.call(client,'handling_events',ident=self.mid,query={'limit':'10'})['items'] if row['changes'].get('structured'))
        self.assertTrue(event['changes_truncated']);self.assertEqual(event['change_lengths']['structured.to.description'],3000)
        self.assertEqual(event['changes']['structured']['to']['description'],'界'*2000)
        self.assertEqual(self.manual.issue(self.alice,self.mid,raw=True)['structured']['description'],full)


if __name__=='__main__':unittest.main()
