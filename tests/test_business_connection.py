import io
import json
import os
from pathlib import Path
import ssl
import sys
import tempfile
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from urllib.error import HTTPError, URLError

from server.business_connection import BusinessConnection, NoRedirect, certificate, create_router, dpapi, endpoint

TOKEN = 'synthetic_gateway_test_token_' * 2
HEALTH = {'service': 'data-agent-gateway', 'version': '0.3.0-beta.9',
          'sql_enabled': False, 'deep_analysis_enabled': False}


def protect(value, *, decrypt=False):
    return value[::-1]


class Reply(io.BytesIO):
    status = 200
    headers = {'Content-Type': 'application/json; charset=utf-8'}


class ConnectionTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.store = BusinessConnection(self.temporary.name, protect=protect)

    def save(self):
        return self.store.save({'url': 'https://gateway.example', 'token': TOKEN})

    def opener(self, payload=HEALTH, *, error=None, content_type='application/json'):
        case = self
        def create(*handlers):
            case.assertEqual(handlers[0].proxies, {})
            case.assertTrue(handlers[1]._context.check_hostname)
            case.assertEqual(handlers[1]._context.verify_mode, ssl.CERT_REQUIRED)
            case.assertIsInstance(handlers[2], NoRedirect)
            class Opener:
                def open(self, request, timeout):
                    case.assertEqual(request.full_url, 'https://gateway.example/api/data-gateway/health')
                    case.assertEqual(request.get_method(), 'GET')
                    case.assertEqual(timeout, 5)
                    case.assertEqual(request.get_header('Authorization'), 'Bearer ' + TOKEN)
                    if error:
                        raise error
                    response = Reply(payload if isinstance(payload, bytes) else json.dumps(payload).encode())
                    response.headers = {'Content-Type': content_type}
                    return response
            return Opener()
        return create

    def test_profile_persistence_masks_token_and_never_mutates_global_data_configuration(self):
        with patch.dict(os.environ, {'ANALYTICS_DB_URL': 'untouched', 'DATA_AGENT_REMOTE_URL': 'untouched'}):
            saved = self.save()
            self.assertTrue(saved['token_saved'])
            self.assertFalse(saved['data_routing_enabled'])
            self.assertNotIn(TOKEN, self.store.file.read_text())
            self.assertNotIn('token_encrypted', saved)
            self.assertNotIn(TOKEN, json.dumps(saved))
            recovered = BusinessConnection(self.temporary.name, protect=protect)
            self.assertTrue(recovered.status()['token_saved'])
            self.assertEqual(os.environ['DATA_AGENT_REMOTE_URL'], 'untouched')
            self.assertEqual(os.environ['ANALYTICS_DB_URL'], 'untouched')
            other = BusinessConnection(Path(self.temporary.name) / 'different-profile', protect=protect)
            self.assertFalse(other.status()['token_saved'])

    def test_same_url_blank_keeps_token_but_changing_server_requires_new_explicit_token(self):
        self.save()
        self.store.save({'url': 'https://gateway.example/', 'token': ''})
        self.assertTrue(self.store.status()['token_saved'])
        with self.assertRaisesRegex(ValueError, 'token_required_for_new_url'):
            self.store.save({'url': 'https://different.example', 'token': ''})
        self.assertEqual(self.store.status()['url'], 'https://gateway.example')

    def test_health_is_authenticated_verified_bounded_and_not_database_readiness(self):
        self.save()
        self.store.opener = self.opener()
        result = self.store.probe()['last_test']
        self.assertTrue(result['online'])
        self.assertFalse(result['sql_enabled'])
        self.assertFalse(result['deep_analysis_enabled'])
        self.assertNotIn('database_connected', result)
        self.store.save({'url': 'https://gateway.example', 'token': ''})
        self.assertIsNone(self.store.status()['last_test'])

    def test_probe_refuses_redirects_and_closes_http_error(self):
        self.assertIsNone(NoRedirect().redirect_request(None, None, None, None, None, None))
        self.save()
        stream = io.BytesIO(b'not returned')
        self.store.opener = self.opener(error=HTTPError('https://gateway.example', 302, 'secret must not be exposed', {}, stream))
        status = self.store.probe()['last_test']
        self.assertEqual(status['code'], 'redirect_refused')
        self.assertTrue(stream.closed)
        self.assertNotIn('secret', json.dumps(status))

    def test_invalid_health_types_large_body_and_wrong_content_type_are_not_online(self):
        self.save()
        for payload, mime in [(dict(HEALTH, service='other'), 'application/json'),
                              (dict(HEALTH, sql_enabled='false'), 'application/json'),
                              (b'x' * 65537, 'application/json'), (HEALTH, 'text/html')]:
            with self.subTest(mime=mime, kind=type(payload).__name__):
                self.store.opener = self.opener(payload, content_type=mime)
                self.assertEqual(self.store.probe()['last_test']['code'], 'invalid_health')

    def test_failure_messages_are_fixed_and_do_not_echo_upstream_details(self):
        self.save()
        for error, expected in [(TimeoutError('private server detail'), 'timeout'),
                                (URLError(ssl.SSLError('private certificate detail')), 'tls_error'),
                                (HTTPError('https://gateway.example', 401, 'private auth detail', {}, io.BytesIO()), 'unauthorized')]:
            self.store.opener = self.opener(error=error)
            result = self.store.probe()['last_test']
            self.assertEqual(result['code'], expected)
            self.assertNotIn('private', json.dumps(result))

    def test_save_or_clear_during_probe_cannot_restore_obsolete_online_state(self):
        self.save()
        entered, release = threading.Event(), threading.Event()
        original = self.store._probe
        def blocked(value):
            entered.set()
            self.assertTrue(release.wait(3))
            return dict(online=True, code='ok')
        self.store._probe = blocked
        thread = threading.Thread(target=self.store.probe)
        thread.start()
        self.assertTrue(entered.wait(3))
        self.store.clear()
        release.set()
        thread.join(3)
        self.assertFalse(thread.is_alive())
        self.assertIsNone(self.store.status()['last_test'])
        self.assertFalse(self.store.status()['token_saved'])
        self.store._probe = original

    def test_certificate_and_url_validation_reject_paths_keys_and_oversized_input(self):
        for url in ['http://gateway.example', 'https://user:password@gateway.example',
                    'https://gateway.example/api', 'https://gateway.example?query=1',
                    'https://gateway.example#fragment', 'https://gateway.example:0', 'https://gateway.example\n']:
            with self.assertRaises(ValueError):
                endpoint(url)
        for pem in ['-----BEGIN PRIVATE KEY-----\nsecret\n-----END PRIVATE KEY-----', 'x' * 65537, 'invalid']:
            with self.assertRaisesRegex(ValueError, 'invalid_certificate'):
                certificate(pem)

    def test_routes_require_managed_desktop_and_actual_native_capability(self):
        from ai_assistant.project_access import DesktopAccess
        from starlette.requests import Request
        desktop = DesktopAccess.__new__(DesktopAccess)
        desktop.native = 'a' * 64
        state = SimpleNamespace(session_mode='shared', business_connection_enabled=True,
                                business_connection=self.store)
        router = create_router(desktop.allowed)
        status = next(route.endpoint for route in router.routes if route.path == '/business-server/status')
        for enabled, extra in [(False, [(b'x-data-agent-native', b'a' * 64)]),
                               (True, []), (True, [(b'x-data-agent-native', b'wrong')]),
                               (True, [(b'x-data-agent-native', b'a' * 64), (b'origin', b'https://attacker.example')]),
                               (True, [(b'x-data-agent-native', b'a' * 64), (b'x-forwarded-for', b'127.0.0.1')])]:
            state.business_connection_enabled = enabled
            request = Request({'type': 'http', 'scheme': 'http', 'method': 'GET',
                               'path': '/business-server/status', 'query_string': b'',
                               'headers': [(b'host', b'127.0.0.1:8765'), *extra],
                               'client': ('127.0.0.1', 1234), 'server': ('127.0.0.1', 8765),
                               'app': SimpleNamespace(state=state)})
            coroutine = status(request)
            with self.assertRaises(StopIteration) as ended:
                coroutine.send(None)
            self.assertEqual(ended.exception.value.status_code, 403)
        self.assertTrue(desktop.allowed(Request({'type': 'http', 'scheme': 'http', 'method': 'GET',
            'path': '/', 'query_string': b'', 'headers': [(b'host', b'127.0.0.1:8765'), (b'x-data-agent-native', b'a' * 64)],
            'client': ('127.0.0.1', 1234), 'server': ('127.0.0.1', 8765), 'app': SimpleNamespace(state=state)}), native=True))

    @unittest.skipUnless(sys.platform == 'win32', 'Windows current-user DPAPI')
    def test_actual_windows_dpapi_roundtrip_has_no_plaintext_fallback(self):
        raw = b'synthetic-test-data-never-a-real-token'
        encrypted = dpapi(raw)
        self.assertNotEqual(encrypted, raw)
        self.assertEqual(dpapi(encrypted, decrypt=True), raw)


if __name__ == '__main__':
    unittest.main()
