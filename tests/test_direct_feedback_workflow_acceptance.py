"""Independent R6 acceptance using real Accounts and production startup hooks."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from contextlib import closing
import hashlib
import json
import sqlite3
import tempfile
import unittest
import uuid
from unittest.mock import patch
from data_gateway.accounts import Accounts,AccountError
from data_gateway.feedback import Feedback,ISSUE_TYPES
from data_gateway.app import create_gateway
from agent_core.sql_access import SqlSettings
from data_gateway.app_feedback_pipeline.store import PipelineStore,PipelineError
from data_gateway.app_feedback_pipeline.service import PipelineService
from data_gateway.app_feedback_pipeline.handling import HandlingStore,handling_database_path
from tests.test_gateway_feedback import FeedbackTests,PASSWORD
from tests.test_app_feedback_server_pipeline import original,Classifier

class DirectWorkflowAcceptance(unittest.TestCase):
    setUpClass=classmethod(FeedbackTests.setUpClass.__func__)
    tearDownClass=classmethod(FeedbackTests.tearDownClass.__func__)
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup);self.root=Path(self.temp.name)
        self.clock=[self.now];self.pipeline=PipelineStore(self.root/'pipeline.sqlite3',clock=lambda:self.clock[0]);self.model=Classifier()
        self.app=PipelineService(self.pipeline,self.accounts,classifier=self.model,handling_store=HandlingStore(handling_database_path(self.pipeline.database),clock=lambda:self.clock[0]))
        with self.pipeline.db(write=True) as db:self.pipeline.ingest(db,original())
        self.ident=uuid.uuid5(uuid.NAMESPACE_URL,'somnus:user_feedback:1').hex
        self.manual=Feedback(self.root/'manual.sqlite3',self.accounts,clock=lambda:self.clock[0])
        self.manual.options(self.admin,dict(options=dict(product_models=['Device A'],firmware_versions=[],issue_types=list(ISSUE_TYPES),modules=[],customer_tiers=[])))
        self.mid=self.manual.create(self.alice,dict(client_id=uuid.uuid4().hex,title='Original title',summary='Original summary',source='manual',product='Device A',raw_text='Immutable original manual text'))['issue']['id']
        settings=SqlSettings('sqlite:///'+(self.root/'unused-source.sqlite3').as_posix(),allowed_tables=('user_feedback',),max_rows=100,audit_path=None)
        # Actual app.py registration invokes the production direct install hook.
        with patch('data_gateway.app_feedback_pipeline.__main__.enabled',return_value=True),patch('data_gateway.app_feedback_pipeline.__main__.create_service',return_value=self.app):
            self.gateway=create_gateway(['a'*40],settings,accounts=self.accounts,feedback=self.manual)
    def state(self,kind,token=None):
        token=token or self.alice
        return self.app.detail(self.ident,actor=dict(self.accounts.me(token))) if kind=='app' else self.manual.handling(token,self.mid)
    def body(self,kind,action,token=None,**extra):
        state=self.state(kind,token)
        return dict(action=action,expected_version=state['handling']['version'],expected_source_hash=state['source']['source_hash'],operation_id=uuid.uuid4().hex,**extra)
    def mutate(self,kind,token,body):return self.app.handling_mutate(token,self.ident,body) if kind=='app' else self.manual.handling_mutate(token,self.mid,body)
    def history(self,kind):return self.app.handling_events(self.ident,{},dict(self.accounts.me(self.alice))) if kind=='app' else self.manual.handling_events(self.alice,self.mid,{})
    def error(self,callback,*args):
        with self.assertRaises((AccountError,PipelineError)) as caught:callback(*args)
        return caught.exception


del FeedbackTests
