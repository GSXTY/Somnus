from contextlib import nullcontext
"""Actual public manual issue route -> native cleaner capability regression."""
import copy
import json
from types import SimpleNamespace
from urllib.parse import urlencode
from unittest.mock import patch
import unittest
from tests import test_direct_feedback_workflow_acceptance as fixture
from tests import test_gateway_feedback as routes_fixture
from server import team_feedback as bridge


class PublicManualIssueCaps(unittest.TestCase):
    setUpClass=classmethod(fixture.DirectWorkflowAcceptance.setUpClass.__func__)
    tearDownClass=classmethod(fixture.DirectWorkflowAcceptance.tearDownClass.__func__)
    setUp=fixture.DirectWorkflowAcceptance.setUp

    def client(self,projection=lambda value:value):
        calls=[];actor=dict(self.accounts.me(self.alice))
        def transport(suffix,*,method='GET',body=None,query=None,**kwargs):
            response=routes_fixture.FeedbackTests.request(SimpleNamespace(store=self.manual),self.gateway,
                '/api/feedback/'+suffix,method=method,token=self.alice,body=body,query=urlencode(query or {}).encode())
            self.assertEqual(response.status_code,200,response.body.decode())
            value=json.loads(response.body);calls.append((suffix,copy.deepcopy(value)))
            return projection(value)
        client=SimpleNamespace(connection=object(),_transport=transport,
            _session=lambda:(dict(url='https://actual-route.synthetic',account_session=dict(user=actor)),'synthetic-token','synthetic-identity'))
        return client,calls

    def call(self,client,operation,**kwargs):
        with nullcontext():
            return bridge.FeedbackClient.call(client,operation,**kwargs)

    def test_r9_actual_public_issue_keeps_explicit_outer_capabilities_identity_and_hash(self):
        client,calls=self.client()
        result=self.call(client,'issue',ident=self.mid)
        raw=calls[-1][1]
        self.assertEqual(raw['direct_workflow_version'],1);self.assertEqual(raw['lifecycle_version'],1)
        for key in ('workflow_version','direct_workflow_version','lifecycle_version'):
            self.assertEqual(result[key],1);self.assertEqual(result['issue'][key],1)
        self.assertTrue(result['issue']['handling_supported'])
        self.assertEqual(result['issue']['source_hash'],self.manual.handling(self.alice,self.mid)['source']['source_hash'])
        self.assertEqual(result['issue']['viewer_scope'],result['viewer_scope'])
        self.assertEqual(result['issue']['current_actor']['id'],self.alice_user['id'])
        self.assertEqual(len(result['viewer_scope']),64)

    def test_r6_compatible_public_envelope_keeps_direct_without_inventing_lifecycle(self):
        # Lossless removal of additive R9 fields from an actual response is a
        # compatibility envelope projection, not a claim of a live R6 server.
        def r6(value):
            value=copy.deepcopy(value);value.pop('lifecycle_version',None)
            value.get('issue',{}).pop('lifecycle_version',None)
            value.get('issue',{}).get('handling',{}).pop('lifecycle_version',None)
            return value
        client,_=self.client(r6);result=self.call(client,'issue',ident=self.mid)
        self.assertEqual(result['issue']['direct_workflow_version'],1)
        self.assertNotIn('lifecycle_version',result['issue'])
        self.assertNotIn('lifecycle_version',result)

    def test_nested_permissions_alone_never_invent_unsupported_outer_capabilities(self):
        def unsupported(value):
            value=copy.deepcopy(value)
            for key in ('direct_workflow_version','lifecycle_version'):
                value.pop(key,None);value.get('issue',{}).pop(key,None)
            return value
        client,_=self.client(unsupported);result=self.call(client,'issue',ident=self.mid)
        self.assertEqual(result['issue']['handling']['direct_workflow_version'],1)
        self.assertNotIn('direct_workflow_version',result['issue'])
        self.assertNotIn('lifecycle_version',result['issue'])

    def test_saved_source_then_authoritative_issue_reload_restores_capabilities_and_new_hash(self):
        client,_=self.client();before=self.call(client,'issue',ident=self.mid)['issue']
        saved=self.call(client,'edit',ident=self.mid,body=dict(summary='Actually saved source revision',expected_version=before['version']))
        self.assertEqual(saved['issue']['summary'],'Actually saved source revision')
        latest=self.call(client,'issue',ident=self.mid)['issue']
        self.assertEqual(latest['summary'],'Actually saved source revision')
        self.assertNotEqual(latest['source_hash'],before['source_hash'])
        self.assertEqual(latest['direct_workflow_version'],1);self.assertEqual(latest['lifecycle_version'],1)
        self.assertEqual(latest['viewer_scope'],before['viewer_scope'])


if __name__=='__main__':unittest.main()
