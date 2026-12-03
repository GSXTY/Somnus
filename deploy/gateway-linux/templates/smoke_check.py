"""No-network source contract check; curl instructions test real deployment."""
import json
import secrets
import tempfile
from pathlib import Path
from unittest.mock import patch
from starlette.requests import Request
from agent_core.sql_access import SqlSettings
from data_gateway.app import create_gateway

with tempfile.TemporaryDirectory() as directory:
    missing = Path(directory) / 'DATABASE_NOT_CONFIGURED.sqlite3'
    token = secrets.token_urlsafe(48)
    settings = SqlSettings('sqlite:///' + missing.as_posix(), allowed_tables=('__database_not_configured__',))
    with patch('agent_core.sql_access.connect', side_effect=AssertionError('DB access forbidden')):
        app = create_gateway((token,), settings)
        routes = {route.path: route.endpoint for route in app.routes}
        health = routes['/api/data-gateway/health'](Request({'type':'http','headers':[]}))
        assert health.status_code == 200
        payload = json.loads(health.body)
        assert payload['sql_enabled'] is False
        assert payload['deep_analysis_enabled'] is False
        assert routes['/api/sql/schema']().status_code == 403
        middleware = app.user_middleware[0].kwargs['dispatch']
        async def next_handler(request):
            return routes[request.url.path](request)
        def check(authenticated):
            scope = {'type': 'http', 'scheme': 'https', 'path': '/api/data-gateway/health',
                     'query_string': b'', 'method': 'GET', 'server': ('test', 443),
                     'headers': [(b'authorization', ('Bearer ' + token).encode())] if authenticated else []}
            coroutine = middleware(Request(scope), next_handler)
            try:
                coroutine.send(None)
            except StopIteration as result:
                return result.value
            raise AssertionError('Unexpected async I/O in health path')
        assert check(False).status_code == 401
        assert check(True).status_code == 200
        assert not missing.exists()
print('PASS: real auth middleware 401/200; health SQL/deep false; SQL403; no DB access/file')
