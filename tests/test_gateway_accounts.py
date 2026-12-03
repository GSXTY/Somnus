import inspect
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import tempfile
from concurrent.futures import ThreadPoolExecutor
import unittest
from unittest.mock import patch

from starlette.requests import Request
from starlette.routing import Match
from data_gateway.accounts import AccountError, Accounts, SESSION_SECONDS
from data_gateway.app import create_gateway
from data_gateway.account_routes import login_client
from agent_core.sql_access import SqlSettings

PASSWORD = 'Synthetic-test-password-321!'
NEW_PASSWORD = 'Different-test-password-654!'
LEGACY = 'synthetic_legacy_gateway_token_12345678'


class AccountTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.now = [100000]
        self.database = Path(self.temp.name) / 'accounts.sqlite3'
        self.accounts = Accounts(self.database, clock=lambda: self.now[0])
        self.admin = self.accounts.initialize_admin('Admin', 'Administrator', PASSWORD)
        self.session = self.accounts.login('admin', PASSWORD, 'loopback')['token']

    def member(self, role='member', name='member'):
        return self.accounts.create(self.session, {'username': name, 'password': PASSWORD, 'role': role})

    def assert_error(self, code, function, *args):
        with self.assertRaises(AccountError) as caught:
            function(*args)
        self.assertEqual(caught.exception.code, code)
        return caught.exception

    def test_only_password_hash_and_session_hash_are_persisted(self):
        self.assertNotIn(PASSWORD.encode(), self.database.read_bytes())
        self.assertNotIn(self.session.encode(), self.database.read_bytes())
        with closing(sqlite3.connect(self.database)) as db, db:
            hashed = db.execute('SELECT password_hash FROM account_users').fetchone()[0]
            self.assertEqual(len(hashed.split(':')[0]), 32)
            self.assertEqual(len(db.execute('SELECT token_hash FROM account_sessions').fetchone()[0]), 32)
        self.assertEqual(self.admin['username'], 'admin')
        self.assert_error('conflict', self.accounts.initialize_admin, 'other', 'Other', PASSWORD)
        restored = Accounts(self.database, clock=lambda: self.now[0])
        self.assertEqual(restored.me(self.session), self.admin)

    def test_fixed_login_failure_for_unknown_wrong_password_disabled_and_invalid_input(self):
        member = self.member()
        self.accounts.set_status(self.session, member['id'], False)
        messages = []
        for name, password in [('unknown', PASSWORD), ('admin', NEW_PASSWORD), ('member', PASSWORD), (None, None)]:
            error = self.assert_error('invalid_credentials', self.accounts.login, name, password, 'loopback')
            messages.append((error.status, error.message))
        self.assertEqual(len(set(messages)), 1)

    def test_persistent_rate_limit_survives_restart_and_client_block_does_not_grow_buckets(self):
        for _ in range(8):
            self.assert_error('invalid_credentials', self.accounts.login, 'unknown', PASSWORD, 'loopback')
        restored = Accounts(self.database, clock=lambda: self.now[0])
        self.assert_error('login_rate_limited', restored.login, 'unknown', PASSWORD, 'loopback')
        with closing(sqlite3.connect(self.database)) as db, db:
            db.execute('UPDATE account_login_limits SET attempts=60')
            before = db.execute('SELECT COUNT(*) FROM account_login_limits').fetchone()[0]
        for i in range(3):
            self.assert_error('login_rate_limited', restored.login, 'newname' + str(i), PASSWORD, 'loopback')
        with closing(sqlite3.connect(self.database)) as db, db:
            self.assertEqual(db.execute('SELECT COUNT(*) FROM account_login_limits').fetchone()[0], before)
        self.now[0] += 901
        self.assert_error('invalid_credentials', restored.login, 'unknown', PASSWORD, 'loopback')

    def test_expiry_and_logout_revoke_sessions(self):
        second = self.accounts.login('admin', PASSWORD, 'loopback')
        self.assertEqual(second['expires_at'], self.now[0] + SESSION_SECONDS)
        self.accounts.logout(second['token'])
        self.assert_error('unauthorized', self.accounts.me, second['token'])
        self.now[0] += SESSION_SECONDS
        self.assert_error('unauthorized', self.accounts.me, self.session)

    def test_member_cannot_manage_accounts_and_legacy_token_is_not_admin(self):
        self.member()
        session = self.accounts.login('member', PASSWORD, 'loopback')['token']
        self.assert_error('forbidden', self.accounts.members, session)
        self.assert_error('forbidden', self.accounts.create, session, {'username': 'another', 'password': PASSWORD})
        self.assert_error('unauthorized', self.accounts.members, LEGACY)

    def test_disable_and_password_reset_revoke_all_sessions_without_resurrection(self):
        member = self.member()
        sessions = [self.accounts.login('member', PASSWORD, 'loopback')['token'] for _ in range(2)]
        self.accounts.set_status(self.session, member['id'], False)
        for token in sessions:
            self.assert_error('unauthorized', self.accounts.me, token)
        self.accounts.set_status(self.session, member['id'], True)
        self.assert_error('unauthorized', self.accounts.me, sessions[0])
        active = self.accounts.login('member', PASSWORD, 'loopback')['token']
        self.accounts.reset_password(self.session, member['id'], NEW_PASSWORD)
        self.assert_error('unauthorized', self.accounts.me, active)
        self.assert_error('invalid_credentials', self.accounts.login, 'member', PASSWORD, 'loopback')
        self.assertTrue(self.accounts.login('member', NEW_PASSWORD, 'loopback')['user']['active'])

    def test_self_disable_is_rejected_and_concurrent_admin_disables_leave_one_active(self):
        self.assert_error('conflict', self.accounts.set_status, self.session, self.admin['id'], False)
        other = self.member('admin', 'otheradmin')
        session = self.accounts.login('otheradmin', PASSWORD, 'loopback')['token']
        def disable(token, ident):
            try:
                return self.accounts.set_status(token, ident, False)
            except AccountError as error:
                return error.code
        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(disable, self.session, other['id']), pool.submit(disable, session, self.admin['id'])]
            results = [future.result() for future in futures]
        self.assertEqual(sum(isinstance(result, dict) for result in results), 1)
        with closing(sqlite3.connect(self.database)) as db, db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM account_users WHERE active=1 AND role='admin'").fetchone()[0], 1)

    def test_self_password_change_checks_actual_old_password_and_revokes_every_session(self):
        member = self.member()
        token = self.accounts.login('member', PASSWORD, 'loopback')['token']
        self.assert_error('invalid_current_password', self.accounts.change_password, token, NEW_PASSWORD, NEW_PASSWORD)
        self.assertEqual(self.accounts.me(token)['id'], member['id'])
        self.assertEqual(self.accounts.change_password(token, PASSWORD, NEW_PASSWORD), {'changed': True})
        self.assert_error('unauthorized', self.accounts.me, token)
        self.assertTrue(self.accounts.login('member', NEW_PASSWORD, 'loopback')['user']['active'])

    def test_invalid_current_password_shape_never_matches_dummy_password(self):
        self.accounts.reset_password(self.session, self.admin['id'], 'invalid-password-dummy')
        token = self.accounts.login('admin', 'invalid-password-dummy', 'loopback')['token']
        for invalid in (None, '', 123, 'short'):
            self.assert_error('invalid_current_password', self.accounts.change_password, token, invalid, NEW_PASSWORD)
            self.assertEqual(self.accounts.me(token)['id'], self.admin['id'])


class GatewayAccountRoutesTests(unittest.TestCase):
    setUp = AccountTests.setUp
    def test_real_ip_only_from_single_valid_header_on_actual_loopback_proxy(self):
        for actual, values, expected in [('127.0.0.1', ['203.0.113.2'], '203.0.113.2'),
                                         ('::1', ['2001:db8::1'], '2001:db8::1'),
                                         ('203.0.113.7', ['203.0.113.2'], '203.0.113.7'),
                                         ('127.0.0.1', ['bad-ip'], '127.0.0.1'),
                                         ('127.0.0.1', ['203.0.113.2', '203.0.113.3'], '127.0.0.1')]:
            request = Request({'type': 'http', 'client': (actual, 123), 'headers': [(b'x-real-ip', value.encode()) for value in values]})
            self.assertEqual(login_client(request), expected)

    def request(self, app, path, *, method='GET', token=None, body=None, scheme='https', duplicate=False):
        data = json.dumps(body or {}).encode()
        headers = [(b'host', b'gateway.test'), (b'content-type', b'application/json')]
        if token:
            headers.append((b'authorization', ('Bearer ' + token).encode()))
            if duplicate: headers.append(headers[-1])
        scope = {'type': 'http', 'scheme': scheme, 'method': method, 'path': path, 'root_path': '',
                 'query_string': b'', 'headers': headers, 'server': ('gateway.test', 443),
                 'client': ('127.0.0.1', 1), 'app': app}
        async def receive(): return {'type': 'http.request', 'body': data, 'more_body': False}
        request = Request(scope, receive)
        async def direct(function, *args, **kwargs): return function(*args, **kwargs)
        async def next_handler(request):
            from data_gateway.account_routes import create_router
            routes = create_router(self.accounts).routes if path.startswith('/api/accounts') else app.routes
            for route in routes:
                if not hasattr(route, 'endpoint'):
                    continue
                match, child = route.matches(request.scope)
                if match is Match.FULL:
                    args = dict(child.get('path_params', {}))
                    if 'request' in inspect.signature(route.endpoint).parameters: args['request'] = request
                    value = route.endpoint(**args)
                    return await value if inspect.isawaitable(value) else value
            raise AssertionError('No route matched')
        with patch('data_gateway.app.run_in_threadpool', direct), patch('data_gateway.account_routes.run_in_threadpool', direct):
            coroutine = app.user_middleware[0].kwargs['dispatch'](request, next_handler)
            try: coroutine.send(None)
            except StopIteration as ended: return ended.value
            raise AssertionError('Unexpected async I/O')

    def gateway(self, enabled=True):
        return create_gateway((LEGACY,), SqlSettings('sqlite:///unused.sqlite3', allowed_tables=('unused',)),
                              accounts=self.accounts if enabled else None)

    def test_public_login_and_personal_health_only_authority(self):
        app = self.gateway()
        login = self.request(app, '/api/accounts/login', method='POST', body={'username': 'admin', 'password': PASSWORD})
        self.assertEqual(login.status_code, 200)
        token = json.loads(login.body)['token']
        health = self.request(app, '/api/data-gateway/health', token=token)
        self.assertTrue(json.loads(health.body)['accounts_enabled'])
        self.assertFalse(json.loads(health.body)['sql_enabled'])
        self.assertEqual(self.request(app, '/api/sql/schema', token=token).status_code, 403)
        self.assertEqual(self.request(app, '/api/accounts/members', token=LEGACY).status_code, 401)
        self.assertEqual(self.request(app, '/api/data-gateway/health', token=LEGACY).status_code, 200)
        self.assertEqual(self.request(app, '/api/accounts/me', token=token, duplicate=True).status_code, 401)

    def test_accounts_disabled_wrong_methods_unknown_paths_and_http_are_refused(self):
        self.assertEqual(self.request(self.gateway(False), '/api/accounts/login', method='POST').status_code, 404)
        app = self.gateway()
        for path, method in [('/api/accounts/login', 'GET'), ('/api/accounts/register', 'POST'), ('/api/accounts/me/', 'GET')]:
            self.assertEqual(self.request(app, path, method=method).status_code, 404)
        self.assertEqual(self.request(app, '/api/accounts/login', method='POST', scheme='http').status_code, 404)


if __name__ == '__main__': unittest.main()
