import inspect, json, sqlite3, unittest
from pathlib import Path
from unittest.mock import patch
from starlette.requests import Request
from starlette.routing import Match
from tests.test_gateway_feedback import FeedbackTests
from agent_core.sql_access import SqlSettings
from data_gateway.app import create_gateway

LEGACY='synthetic_legacy_gateway_token_12345678'
class AccountSqlTests(unittest.TestCase):
    setUpClass=classmethod(FeedbackTests.setUpClass.__func__)
    tearDownClass=classmethod(FeedbackTests.tearDownClass.__func__)
    setUp=FeedbackTests.setUp
    def app(self, roles=('admin',), enabled=True, dashboard_enabled=False):
        path=Path(self.temp.name)/'query.sqlite3'
        if not path.exists():
            db=sqlite3.connect(path)
            try:
                db.executescript('CREATE TABLE allowed(id INTEGER); INSERT INTO allowed VALUES(7); CREATE TABLE private(secret TEXT);')
                db.commit()
            finally:db.close()
        return create_gateway((LEGACY,),SqlSettings('sqlite:///'+path.as_posix(),allowed_tables=('allowed','private'),max_rows=2),sql_enabled=enabled,sql_tables=('allowed',),accounts=self.accounts,feedback=self.store,account_sql_roles=roles,account_dashboard_enabled=dashboard_enabled)
    def request(self,app,path,token=None,body=None,method='GET',query=b''):
        headers=[(b'host',b'gateway.test'),(b'content-type',b'application/json')]
        if token:headers.append((b'authorization',('Bearer '+token).encode()))
        scope=dict(type='http',scheme='https',method=method,path=path,root_path='',query_string=query,headers=headers,server=('gateway.test',443),client=('127.0.0.1',1),app=app)
        async def receive():return dict(type='http.request',body=json.dumps(body or {}).encode(),more_body=False)
        request=Request(scope,receive)
        async def direct(fn,*args,**kwargs):return fn(*args,**kwargs)
        async def next_handler(request):
            for route in app.routes:
                match,child=route.matches(request.scope)
                if match is Match.FULL:
                    args={'request':request} if 'request' in inspect.signature(route.endpoint).parameters else {}
                    args.update(child.get('path_params',{}))
                    value=route.endpoint(**args)
                    return await value if inspect.isawaitable(value) else value
            raise AssertionError('No route')
        with patch('data_gateway.app.run_in_threadpool',direct),patch('data_gateway.feedback_routes.run_in_threadpool',direct):
            co=app.user_middleware[0].kwargs['dispatch'](request,next_handler)
            try:co.send(None)
            except StopIteration as result:return result.value
            raise AssertionError('Unexpected IO')
    def test_real_account_role_middleware_sql_guard_and_legacy(self):
        app=self.app()
        self.assertEqual(self.request(app,'/api/sql/schema').status_code,401)
        self.assertEqual(self.request(app,'/api/sql/schema','acct_'+'x'*64).status_code,401)
        self.assertEqual(self.request(app,'/api/sql/schema',self.alice).status_code,403)
        self.assertEqual(self.request(app,'/api/sql/schema',self.admin).status_code,200)
        self.assertEqual(self.request(app,'/api/sql/schema',LEGACY).status_code,200)
        good=self.request(app,'/api/sql/query',self.admin,{'sql':'SELECT * FROM allowed'},'POST')
        self.assertEqual(good.status_code,200)
        for sql in ('DELETE FROM allowed','SELECT * FROM private','SELECT * FROM allowed; DROP TABLE allowed'):
            self.assertEqual(self.request(app,'/api/sql/query',self.admin,{'sql':sql},'POST').status_code,400)
        for path,method in [('/api/workbench','GET'),('/api/workbench/users/x','GET'),('/api/deep-analysis/status','GET')]:
            self.assertIn(self.request(app,path,self.admin,method=method).status_code,(403,404))
    def test_health_role_capabilities_default_closed_and_feedback_compatible(self):
        for roles,enabled,token,expected in [((),True,self.admin,False),(('admin',),False,self.admin,False),(('admin',),True,self.alice,False),(('admin',),True,self.admin,True)]:
            app=self.app(roles,enabled)
            with patch('data_gateway.app.proposal_configured',return_value=False):
                health=json.loads(self.request(app,'/api/data-gateway/health',token).body)
            self.assertEqual(health['sql_enabled'],expected)
            self.assertFalse(health['sql_proposal_enabled']);self.assertFalse(health['deep_analysis_enabled'])
            self.assertEqual(health['feedback_schema'],3)
        app=self.app(())
        self.assertEqual(self.request(app,'/api/sql/schema',self.admin).status_code,403)
        self.assertEqual(_feedback_request(self,app,'/api/feedback/overview',token=self.alice).status_code,200)
    def test_explicit_team_roles_allow_member_but_keep_guard_and_revocation(self):
        app=self.app(('admin','member'))
        self.assertEqual(self.request(app,'/api/sql/schema',self.alice).status_code,200)
        self.assertEqual(self.request(app,'/api/sql/query',self.alice,{'sql':'SELECT * FROM allowed'},'POST').status_code,200)
        for sql in ('DELETE FROM allowed','SELECT * FROM private'):
            self.assertEqual(self.request(app,'/api/sql/query',self.alice,{'sql':sql},'POST').status_code,400)
        health=json.loads(self.request(app,'/api/data-gateway/health',self.alice).body)
        self.assertTrue(health['sql_enabled'])
        # Revoke just a freshly created personal session; preserve shared fixtures.
        token=self.accounts.login('alice','Synthetic-feedback-password-123!','sql-revoke')['token']
        self.accounts.logout(token)
        self.assertEqual(self.request(app,'/api/sql/schema',token).status_code,401)

    def test_inactive_and_expired_personal_sessions_cannot_query(self):
        app=self.app(('admin','member'))
        user=self.accounts.create(self.admin,{'username':'sqlinactive','display_name':'SQL test','password':'Synthetic-feedback-password-123!'})
        token=self.accounts.login('sqlinactive','Synthetic-feedback-password-123!','sql-inactive')['token']
        self.accounts.set_status(self.admin,user['id'],False)
        self.assertEqual(self.request(app,'/api/sql/schema',token).status_code,401)
        token=self.accounts.login('alice','Synthetic-feedback-password-123!','sql-expiry')['token']
        with self.accounts._db(write=True) as db:
            db.execute('UPDATE account_sessions SET expires_at=0 WHERE token_hash=?',(self.accounts._token_hash(token),))
        self.assertEqual(self.request(app,'/api/sql/schema',token).status_code,401)

    def test_role_configuration_fail_closed(self):
        with self.assertRaises(ValueError):self.app(('root',))

_feedback_request = FeedbackTests.request
del FeedbackTests
