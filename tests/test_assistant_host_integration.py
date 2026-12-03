"""Exercise the shared FastAPI host without CSV inputs or external model access."""
import json
import tempfile
import threading
import time
import unittest
from pathlib import Path

import anyio
import httpx
from fastapi.testclient import TestClient

from ai_assistant.service import AssistantService, Config
from server.app import create_app


class AssistantHostTests(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.folder = Path(directory)
        self.app = create_app(data_dir=directory, session_mode='shared')
        self.app.state.assistant_service = AssistantService(Path(directory) / 'assistant.sqlite3', Config('', '', ''))
        self.client = self.enterContext(TestClient(self.app))

    def test_status_conversations_and_unconfigured_send_do_not_require_csv(self):
        status = self.client.get('/api/assistant/status')
        self.assertEqual(status.status_code, 200)
        packet = status.json()
        self.assertFalse(packet['configured'])
        self.assertEqual(packet['connection_status'], 'not_configured')
        self.assertFalse(packet['database_connected'])
        created = self.client.post('/api/assistant/conversations', json={'title': 'local test'})
        self.assertEqual(created.status_code, 201)
        cid = created.json()['conversation']['id']
        endpoint = f'/api/assistant/conversations/{cid}'
        self.assertEqual(self.client.post(endpoint + '/rename', json={'title': 'renamed'}).status_code, 200)
        self.assertEqual(self.client.get('/api/assistant/conversations').json()['conversations'][0]['title'], 'renamed')
        failed = self.client.post(endpoint + '/messages', json={'content': 'test'})
        self.assertEqual(failed.status_code, 503)
        self.assertEqual(failed.json()['error']['code'], 'not_configured')
        self.assertEqual(self.client.get(endpoint).json()['messages'], [])

    def test_origin_guard_precedes_assistant_writes_and_unavailable_is_explicit(self):
        failed = self.client.post('/api/assistant/conversations', json={'title': 'must not save'},
                                  headers={'Origin': 'https://unrelated.invalid'})
        self.assertEqual(failed.status_code, 403)
        self.assertEqual(self.client.get('/api/assistant/conversations').json()['conversations'], [])
        self.app.state.assistant_service = None
        failed = self.client.get('/api/assistant/status')
        self.assertEqual(failed.status_code, 503)
        self.assertEqual(failed.json()['error']['code'], 'service_unavailable')
        self.assertEqual(self.client.get('/api/health').status_code, 200)

    def test_stream_disconnect_releases_turn_while_host_remains_responsive(self):
        service = AssistantService(self.folder / 'streaming.sqlite3', Config('http://localhost/v1', 'fixture', 'synthetic'))
        self.app.state.assistant_service = service
        cid = service.create('stream test')['id']
        closed = threading.Event()

        def stream(conversation_id, user, assistant, cancel):
            try:
                yield 'start', {'conversation_id': conversation_id}
                while True:
                    time.sleep(.01)
                    yield 'delta', {'text': 'synthetic chunk'}
            finally:
                closed.set()

        service.stream = stream

        async def disconnect_after_start():
            started, disconnect = anyio.Event(), anyio.Event()
            body = json.dumps({'content': 'test'}).encode()
            first = True

            async def receive():
                nonlocal first
                if first:
                    first = False
                    return {'type': 'http.request', 'body': body}
                await disconnect.wait()
                return {'type': 'http.disconnect'}

            async def send(message):
                if message['type'] == 'http.response.body' and b'event: start' in message.get('body', b''):
                    started.set()

            path = f'/api/assistant/conversations/{cid}/messages'
            scope = {'type': 'http', 'asgi': {'version': '3.0', 'spec_version': '2.3'},
                     'http_version': '1.1', 'method': 'POST', 'scheme': 'http', 'path': path,
                     'query_string': b'', 'headers': [(b'content-type', b'application/json')],
                     'client': ('127.0.0.1', 8000), 'server': ('testserver', 80)}
            with anyio.fail_after(5):
                async with anyio.create_task_group() as tasks:
                    tasks.start_soon(self.app, scope, receive, send)
                    await started.wait()
                    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url='http://testserver') as client:
                        self.assertEqual((await client.get('/api/health')).status_code, 200)
                    disconnect.set()

        self.client.portal.call(disconnect_after_start)
        self.assertTrue(closed.is_set())
        self.assertNotIn(cid, service.active)
        self.assertEqual(service.get(cid)['messages'][-1]['status'], 'cancelled')


if __name__ == '__main__':
    unittest.main()
