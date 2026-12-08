from contextlib import nullcontext
"""Original legacy claim events, real temporary dual-source stores; no models."""
import unittest
from tests import test_feedback_lifecycle_independent as base
class EffectiveRetractionIndependent(unittest.TestCase):
    setUpClass=classmethod(base.LifecycleIndependent.setUpClass.__func__)
    tearDownClass=classmethod(base.LifecycleIndependent.tearDownClass.__func__)
    setUp=base.LifecycleIndependent.setUp
    state=base.LifecycleIndependent.state
    body=base.LifecycleIndependent.body
    mutate=base.LifecycleIndependent.mutate
    history=base.LifecycleIndependent.history
    error=base.LifecycleIndependent.error
    def legacy(self,kind,other=False):
        self.mutate(kind,self.alice,self.body(kind,'claim'))
        event=next(e for e in self.history(kind)['items'] if e['action']=='claim')
        self.assertTrue(event['meaningful']);self.assertFalse(event['note'])
        if other:self.mutate(kind,self.alice,self.body(kind,'follow_up',note='Separate legitimate progress'))
        self.mutate(kind,self.alice,self.body(kind,'return_to_queue',reason='Actual workload return'))
        return event
    def totals(self,kind):
        if kind=='app':
            actor=self.accounts.me(self.alice);overview=self.app.overview(actor=actor);listing=self.app.items({'followed':'yes'},actor=actor)
        else:
            overview=self.manual.overview(self.alice,{'source_group':'manual','range':'all'});listing=self.manual.issues(self.alice,{'source_group':'manual','range':'all','followed':'yes'})
        return overview,listing
    def stored_event(self,kind,ident):
        if kind=='app':
            with self.app.handling_store.db() as db:return tuple(db.execute('SELECT * FROM handling_events WHERE id=?',(ident,)).fetchone())
        with self.manual._db() as db:return tuple(db.execute('SELECT * FROM feedback_detail_events WHERE id=?',(ident,)).fetchone())
    def test_old_empty_claim_retract_is_append_only_and_preserves_current_state(self):
        for kind in ('app','manual'):
            with self.subTest(kind=kind):
                target=self.legacy(kind);before=self.state(kind)['handling'];stored=self.stored_event(kind,target['id'])
                body=self.body(kind,'retract_effective',target_event_id=target['id'],reason='Original claim was accidental')
                saved=self.mutate(kind,self.alice,body);after=saved['handling']
                self.assertEqual((after['status'],after['assignee']),('new',None));self.assertEqual(before['status'],after['status'])
                self.assertIsNone(after['first_followed_at']);self.assertFalse(after['last_followup_preview'])
                overview,listing=self.totals(kind);self.assertEqual(overview['handling']['counts']['followed'],0);self.assertEqual(listing['total'],0);self.assertEqual(sum(day['followed'] for day in overview['handling']['trend']),0)
                rows=self.history(kind)['items'];original=next(e for e in rows if e['id']==target['id'])
                self.assertTrue(original['original_meaningful']);self.assertFalse(original['meaningful']);self.assertTrue(original['effective_retracted']);self.assertFalse(original['counts_as_followup'])
                self.assertFalse(original['can_retract_effective']);self.assertEqual(self.stored_event(kind,target['id']),stored)
                if kind=='app':
                    with self.app.handling_store.db() as db:self.assertEqual(db.execute('SELECT meaningful FROM handling_events WHERE id=?',(target['id'],)).fetchone()[0],1)
                else:
                    import json
                    with self.manual._db() as db:self.assertTrue(json.loads(db.execute('SELECT new_json FROM feedback_detail_events WHERE id=?',(target['id'],)).fetchone()[0])['manual_workflow_v1']['meaningful'])

                audit=next(e for e in rows if e['operation_id']==body['operation_id']);self.assertEqual(audit['action'],'retract_effective');self.assertFalse(audit['meaningful'])
                duplicate=self.mutate(kind,self.alice,body);self.assertEqual(duplicate['receipt'],saved['receipt']);self.assertEqual(len(self.history(kind)['items']),len(rows))
    def test_other_valid_progress_survives_exact_target_retraction(self):
        for kind in ('app','manual'):
            with self.subTest(kind=kind):
                target=self.legacy(kind,True)
                self.mutate(kind,self.alice,self.body(kind,'retract_effective',target_event_id=target['id'],reason='Only accidental claim'))
                current=self.state(kind)['handling'];self.assertTrue(current['first_followed_at']);self.assertEqual(current['last_followup_preview'],'Separate legitimate progress')
                overview,listing=self.totals(kind);self.assertEqual(overview['handling']['counts']['followed'],1);self.assertEqual(listing['total'],1)
                progress=next(e for e in self.history(kind)['items'] if e['action']=='follow_up');self.assertFalse(progress.get('effective_retracted',False));self.assertTrue(progress['meaningful'])
    def test_permission_reason_version_and_source_are_not_bypassed(self):
        for kind in ('app','manual'):
            with self.subTest(kind=kind):
                target=self.legacy(kind);valid=self.body(kind,'retract_effective',target_event_id=target['id'],reason='Actual correction')
                self.assertEqual(self.error(self.mutate,kind,self.bob,valid).status,403)
                self.assertGreaterEqual(self.error(self.mutate,kind,self.alice,dict(valid,reason=' ')).status,400)
                self.assertEqual(self.error(self.mutate,kind,self.alice,dict(valid,expected_version=valid['expected_version']-1)).status,409)
                self.assertEqual(self.error(self.mutate,kind,self.alice,dict(valid,expected_source_hash='f'*64)).status,409)
                self.assertEqual(self.state(kind)['handling']['version'],valid['expected_version'])
                self.mutate(kind,self.admin,self.body(kind,'retract_effective',self.admin,target_event_id=target['id'],reason='Admin verified accidental claim'))

    def test_manual_actual_native_cleaners_keep_target_permissions_and_exact_receipt(self):
        from server import team_feedback as bridge
        from types import SimpleNamespace
        from unittest.mock import patch
        target=self.legacy('manual')
        def transport(suffix,*,method,body,query,**kwargs):
            import json
            from urllib.parse import urlencode
            from tests.test_gateway_feedback import FeedbackTests
            response=FeedbackTests.request(SimpleNamespace(store=self.manual),self.gateway,'/api/feedback/'+suffix,method=method,token=self.alice,body=body,query=urlencode(query or {}).encode())
            self.assertEqual(response.status_code,200,response.body.decode())
            return json.loads(response.body)
        client=SimpleNamespace(connection=object(),_transport=transport,_session=lambda:(dict(url='https://fixture.example',account_session=dict(user=dict(self.accounts.me(self.alice)))),None,None))
        with nullcontext():
            state=bridge.FeedbackClient.call(client,'handling',ident=self.mid)
            self.assertEqual(state['effective_retraction_version'],1)
            history=bridge.FeedbackClient.call(client,'handling_events',ident=self.mid,query={'limit':'10'})
            original=next(e for e in history['items'] if e['id']==target['id']);self.assertTrue(original['can_retract_effective'])
            body=self.body('manual','retract_effective',target_event_id=target['id'],reason='Actual native correction')
            saved=bridge.FeedbackClient.call(client,'handling_mutate',ident=self.mid,body=body)
            receipt=bridge.FeedbackClient.call(client,'handling_operation',ident=self.mid,attachment_ident=body['operation_id'])
            self.assertEqual(saved['receipt'],receipt['receipt'])
            history=bridge.FeedbackClient.call(client,'handling_events',ident=self.mid,query={'limit':'10'})
            original=next(e for e in history['items'] if e['id']==target['id']);self.assertTrue(original['effective_retracted']);self.assertFalse(original['counts_as_followup'])

    def test_active_claim_requires_return_and_progress_cannot_use_effective_retraction(self):
        for kind in ('app','manual'):
            with self.subTest(kind=kind):
                self.mutate(kind,self.alice,self.body(kind,'claim'))
                claim=next(e for e in self.history(kind)['items'] if e['action']=='claim')
                self.assertFalse(claim['can_retract_effective']);self.assertEqual(claim['effective_retraction_blocked_reason'],'return_queue_first')
                self.assertEqual(self.error(self.mutate,kind,self.alice,self.body(kind,'retract_effective',target_event_id=claim['id'],reason='Cannot implicitly undo owner')).status,409)
                self.mutate(kind,self.alice,self.body(kind,'follow_up',note='Legitimate progress'))
                target=next(e for e in self.history(kind)['items'] if e['action']=='follow_up')
                self.mutate(kind,self.alice,self.body(kind,'return_to_queue',reason='Actual handover'))
                self.assertEqual(self.error(self.mutate,kind,self.alice,self.body(kind,'retract_effective',target_event_id=target['id'],reason='Must use progress action')).status,409)
                self.assertEqual(self.state(kind)['handling']['last_followup_preview'],'Legitimate progress')

    def test_original_start_history_can_be_retracted_for_both_sources(self):
        import inspect
        from data_gateway import manual_feedback_workflow as manual_base
        from data_gateway.app_feedback_pipeline.handling import HandlingStore
        for kind in ('app','manual'):
            with self.subTest(kind=kind):
                self.mutate(kind,self.alice,self.body(kind,'direct_assign',assignee_id=self.alice_user['id']))
                body=self.body(kind,'update',status='in_progress')
                if kind=='manual':manual_base.mutate(self.manual,self.alice,self.mid,body)
                else:
                    with self.pipeline.db(write=True) as source_db:
                        source=source_db.execute('SELECT id,source_id,current_hash FROM pipeline_sources WHERE id=?',(self.ident,)).fetchone()
                        with self.app.handling_store.db(write=True) as db:
                            inspect.unwrap(HandlingStore.apply)(self.app.handling_store,db,source,self.accounts.me(self.alice),body,lambda ident:self.alice_user)
                start=next(e for e in self.history(kind)['items'] if e['action']=='start')
                self.assertTrue(start['meaningful']);self.assertFalse(start['note']);stored=self.stored_event(kind,start['id'])
                self.mutate(kind,self.alice,self.body(kind,'return_to_queue',reason='Original start was accidental'))
                current=next(e for e in self.history(kind)['items'] if e['id']==start['id']);self.assertTrue(current['can_retract_effective'])
                self.mutate(kind,self.alice,self.body(kind,'retract_effective',target_event_id=start['id'],reason='Verified accidental start'))
                self.assertEqual(self.stored_event(kind,start['id']),stored);self.assertIsNone(self.state(kind)['handling']['first_followed_at'])
                overview,listing=self.totals(kind);self.assertEqual(overview['handling']['counts']['followed'],0);self.assertEqual(listing['total'],0)

    def test_actual_public_409_is_preserved_by_real_native_http_transport(self):
        import json,ssl
        from io import BytesIO
        from types import SimpleNamespace
        from urllib.error import HTTPError
        from urllib.parse import urlsplit
        from unittest.mock import patch
        from tests.test_gateway_feedback import FeedbackTests
        from server import team_feedback as bridge
        self.mutate('manual',self.alice,self.body('manual','claim'))
        target=next(e for e in self.history('manual')['items'] if e['action']=='claim')
        responses=[]
        def opener(*handlers):
            outer=self
            class Open:
                def open(self,request,timeout):
                    response=FeedbackTests.request(SimpleNamespace(store=outer.manual),outer.gateway,urlsplit(request.full_url).path,method=request.get_method(),token=outer.alice,body=json.loads(request.data))
                    responses.append(response.status_code)
                    raise HTTPError(request.full_url,response.status_code,'Fixture actual route rejection',{},BytesIO(response.body))
            return Open()
        connection=SimpleNamespace(tls_context=lambda value:ssl.create_default_context(),opener=opener)
        client=SimpleNamespace(connection=connection,_session=lambda:(dict(url='https://fixture.example',account_session=dict(user=dict(self.accounts.me(self.alice)))),self.alice,'actual-session'))
        client._transport=lambda suffix,**kwargs:bridge.FeedbackClient._transport(client,suffix,**kwargs)
        with nullcontext():
            with self.assertRaises(bridge.FeedbackError) as caught:
                bridge.FeedbackClient.call(client,'handling_mutate',ident=self.mid,body=self.body('manual','retract_effective',target_event_id=target['id'],reason='Cannot bypass current active owner'))
        self.assertEqual(responses,[409]);self.assertEqual(caught.exception.status,409);self.assertEqual(caught.exception.code,'return_queue_first')
