import json
from http.client import IncompleteRead
import threading
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from server.desktop_login import DesktopLogin, DesktopLoginMiddleware
from server.business_connection import AccountError, BusinessConnection

USER = dict(id='a' * 32, username='member', display_name='Member', role='member', active=True)


class Connection:
    def __init__(self):
        self.lock = threading.RLock(); self.revision = 0; self.calls = 0
        self.mode = 'account'; self.saved = True; self.failure = None
        self.expiry=10000
    def status(self):
        return {'auth_mode': self.mode, 'account': {'authenticated': self.saved, 'expires_at': self.expiry, 'user': USER}}
    def account_me(self):
        self.calls += 1
        if self.failure: raise self.failure
        if not self.saved: raise ValueError('no session')
        self.revision += 1
        return self.status()
    def account_logout(self):
        with self.lock: self.saved = False; self.revision += 1


class DesktopLoginTests(unittest.TestCase):
    def setUp(self):
        self.connection = Connection(); self.now = [1000]
        self.gate = DesktopLogin(self.connection, clock=lambda: self.now[0])

    def test_cached_identity_and_legacy_health_never_establish_proof(self):
        self.assertFalse(self.gate.status()['authenticated'])
        self.connection.mode = 'legacy'
        self.assertFalse(self.gate.verify()['authenticated'])
        self.assertEqual(self.connection.calls, 0)
        self.connection.mode = 'account'; self.connection.failure = OSError('network private details')
        self.assertFalse(self.gate.verify()['authenticated'])
        self.assertTrue(self.connection.saved)

    def test_real_me_lease_expires_and_revision_changes_revoke(self):
        self.assertTrue(self.gate.verify()['authenticated'])
        self.assertEqual(self.connection.calls, 1)
        self.now[0] += 60
        self.assertFalse(self.gate.status()['authenticated'])
        self.assertTrue(self.gate.verify()['authenticated'])
        self.connection.revision += 1
        self.assertFalse(self.gate.status()['authenticated'])

    def test_logout_and_concurrent_verify_cannot_resurrect_old_session(self):
        entered, release = threading.Event(), threading.Event()
        original = self.connection.account_me
        def blocked():
            entered.set(); self.assertTrue(release.wait(3)); return original()
        self.connection.account_me = blocked
        verify = threading.Thread(target=self.gate.verify); verify.start(); self.assertTrue(entered.wait(3))
        logout = threading.Thread(target=self.gate.logout); logout.start()
        # The mutation barrier blocks any *new* verifier before it waits on the connection lock.
        for _ in range(1000):
            if self.gate.mutations: break
            threading.Event().wait(.001)
        self.assertFalse(self.gate.verify()['authenticated'])
        release.set(); verify.join(3); logout.join(3)
        self.assertFalse(verify.is_alive()); self.assertFalse(logout.is_alive())
        self.assertFalse(self.gate.status()['authenticated'])
        self.assertFalse(self.connection.saved)

    def test_configuration_change_serializes_behind_actual_me_then_invalidates_proof(self):
        entered, release = threading.Event(), threading.Event(); original = self.connection.account_me
        def blocked(): entered.set(); self.assertTrue(release.wait(3)); return original()
        self.connection.account_me = blocked
        verify = threading.Thread(target=self.gate.verify); verify.start(); self.assertTrue(entered.wait(3))
        def change():
            with self.connection.lock: self.connection.revision += 1; self.connection.mode = 'legacy'
        changer = threading.Thread(target=change); changer.start()
        release.set(); verify.join(3); changer.join(3)
        self.assertFalse(self.gate.status()['authenticated'])

    def drive_middleware(self, path, *, method='GET', websocket=False):
        events = []; passed = []
        async def app(scope, receive, send): passed.append(True)
        async def send(value): events.append(value)
        async def receive(): return {'type': 'http.disconnect'}
        async def direct(function, *args): return function(*args)
        scope = {'type': 'websocket' if websocket else 'http', 'path': path, 'method': method,
                 'headers': [], 'query_string': b''}
        with patch('server.desktop_login.anyio.to_thread.run_sync', direct):
            c = DesktopLoginMiddleware(app, self.gate)(scope, receive, send)
            with self.assertRaises(StopIteration): c.send(None)
        return events, passed

    def test_locked_http_allowlist_is_exact_and_websockets_are_closed(self):
        for path, method in [('/api/health', 'GET'), ('/workbench-assets/login.html', 'GET'),
                             ('/api/assistant/business-server/account/login', 'POST')]:
            self.assertTrue(self.drive_middleware(path, method=method)[1])
        for path, method in [('/api/assistant/conversations', 'POST'), ('/api/assistant/business-server/account/members', 'GET'),
                             ('/api/assistant/business-server/account/login', 'GET'),
                             ('/workbench-assets/assets/../embed.html', 'GET')]:
            events, passed = self.drive_middleware(path, method=method)
            self.assertFalse(passed); self.assertEqual(events[0]['status'], 401)
        events, _ = self.drive_middleware('/workbench-assets/embed.html')
        self.assertEqual(events[0]['status'], 303)
        events, _ = self.drive_middleware('/socket', websocket=True)
        self.assertEqual(events, [{'type': 'websocket.close', 'code': 1008}])

    def test_verified_requests_pass_and_failed_revalidation_locks_without_erasing_credentials(self):
        self.gate.verify()
        self.assertTrue(self.drive_middleware('/api/assistant/conversations', method='POST')[1])
        self.connection.failure = OSError('network unavailable')
        self.assertFalse(self.gate.verify()['authenticated'])
        self.assertTrue(self.connection.saved)
        self.assertEqual(self.drive_middleware('/api/assistant/conversations')[0][0]['status'], 401)

    def test_first_start_never_unlocks_from_cached_credentials_during_network_outage(self):
        self.connection.failure=AccountError('timeout',504,transient=True)
        state=self.gate.verify()
        self.assertFalse(state['authenticated']);self.assertTrue(state['retryable'])
        self.assertEqual(state['connectivity'],'locked');self.assertTrue(self.connection.saved)
        self.assertIsNone(self.gate.proof)

    def test_transient_grace_is_anchored_once_and_never_extends_on_repeated_failures(self):
        first=self.gate.verify();self.assertEqual(first['last_verified_at'],1000)
        self.connection.failure=AccountError('timeout',504,transient=True)
        for moment in (1030,1100,1299):
            self.now[0]=moment;state=self.gate.verify()
            self.assertTrue(state['authenticated']);self.assertEqual(state['connectivity'],'reconnecting')
            self.assertEqual(state['verified_until'],1300);self.assertEqual(state['last_verified_at'],1000)
            self.assertEqual(state['grace_until'],1300);self.assertEqual(state['last_error'],'timeout')
        self.now[0]=1300;state=self.gate.status()
        self.assertFalse(state['authenticated']);self.assertEqual(state['reason'],'network_verification_unavailable')
        self.assertTrue(state['retryable']);self.assertFalse(self.gate.verify()['authenticated'])
        self.assertTrue(self.connection.saved)

    def test_grace_never_exceeds_real_session_expiry_and_cannot_be_requested_after_expiry(self):
        self.connection.expiry=1040;self.gate.verify();self.now[0]=1030
        self.connection.failure=AccountError('connection_failed',502,transient=True)
        state=self.gate.verify();self.assertTrue(state['authenticated']);self.assertEqual(state['verified_until'],1040)
        self.now[0]=1040;state=self.gate.verify()
        self.assertFalse(state['authenticated']);self.assertEqual(state['reason'],'session_expired')
        self.assertFalse(state['retryable'])

    def test_only_explicit_transient_codes_allow_grace_and_security_errors_lock_immediately(self):
        cases=[('session_expired',False),('forbidden',False),('tls_error',False),('invalid_account_response',False),
               ('redirect_refused',False),('account_api_unavailable',False),('account_api_unavailable',True)]
        for code,retry in cases:
            with self.subTest(code=code,retry=retry):
                connection=Connection();gate=DesktopLogin(connection,clock=lambda:1000)
                self.assertTrue(gate.verify()['authenticated'])
                connection.failure=AccountError(code,502,transient=retry)
                state=gate.verify()
                self.assertEqual(state['authenticated'],retry)
                if retry:self.assertEqual(state['verified_until'],1300)

    def test_recovery_requires_real_me_and_creates_a_new_success_anchor(self):
        self.gate.verify();self.now[0]=1030;self.connection.failure=AccountError('timeout',504)
        self.gate.verify();self.now[0]=1100;self.connection.failure=None
        recovered=self.gate.verify();self.assertEqual(recovered['connectivity'],'online')
        self.assertEqual(recovered['last_verified_at'],1100);self.assertEqual(recovered['verified_until'],1160)
        self.now[0]=1120;self.connection.failure=AccountError('timeout',504)
        self.assertEqual(self.gate.verify()['verified_until'],1400)

    def test_slow_remote_verification_does_not_hold_connection_lock_or_block_status(self):
        self.gate.verify();entered,release=threading.Event(),threading.Event()
        def blocked():
            entered.set();self.assertTrue(release.wait(3));raise AccountError('timeout',504)
        self.connection.account_me=blocked
        worker=threading.Thread(target=self.gate.verify);worker.start();self.assertTrue(entered.wait(3))
        acquired=self.connection.lock.acquire(blocking=False)
        self.assertTrue(acquired)
        if acquired:self.connection.lock.release()
        self.assertTrue(self.gate.status()['authenticated'])
        release.set();worker.join(3);self.assertFalse(worker.is_alive())
        self.assertEqual(self.gate.status()['connectivity'],'reconnecting')

    def test_logout_during_failed_verification_cannot_restore_grace(self):
        self.gate.verify();entered,release=threading.Event(),threading.Event()
        def blocked():
            entered.set();self.assertTrue(release.wait(3));raise AccountError('timeout',504)
        self.connection.account_me=blocked
        worker=threading.Thread(target=self.gate.verify);worker.start();self.assertTrue(entered.wait(3))
        self.gate.logout();release.set();worker.join(3)
        self.assertFalse(self.gate.status()['authenticated']);self.assertFalse(self.connection.saved)

    def test_elapsed_clock_prevents_wall_clock_rollback_from_extending_grace(self):
        elapsed=[10];gate=DesktopLogin(self.connection,clock=lambda:self.now[0],elapsed_clock=lambda:elapsed[0])
        gate.verify();self.now[0]=1030;elapsed[0]=40;self.connection.failure=AccountError('timeout',504)
        gate.verify();self.now[0]=900;elapsed[0]=310
        self.assertFalse(gate.status()['authenticated'])
        self.assertEqual(gate.status()['reason'],'network_verification_unavailable')

    def test_connection_reset_is_explicitly_transient_at_account_transport_boundary(self):
        connection=BusinessConnection('.')
        class Open:
            def open(self,*args,**kwargs):raise ConnectionResetError('PRIVATE_TRANSPORT_DATA')
        connection.opener=lambda *_handlers:Open()
        with self.assertRaises(AccountError) as caught:connection._remote_account({'url':'https://gateway.example'},'me')
        self.assertEqual(caught.exception.code,'connection_failed');self.assertTrue(caught.exception.transient)
        self.assertNotIn('PRIVATE',str(caught.exception))

    def test_incomplete_http_body_is_explicitly_transient_at_account_transport_boundary(self):
        connection=BusinessConnection('.')
        class Open:
            def open(self,*args,**kwargs):raise IncompleteRead(b'PRIVATE_PARTIAL_BODY')
        connection.opener=lambda *_handlers:Open()
        with self.assertRaises(AccountError) as caught:connection._remote_account({'url':'https://gateway.example'},'me')
        self.assertEqual(caught.exception.code,'connection_failed');self.assertTrue(caught.exception.transient)
        self.assertNotIn('PRIVATE',str(caught.exception))


if __name__ == '__main__': unittest.main()
