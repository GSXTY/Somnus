from datetime import datetime
import json
import inspect
from pathlib import Path
import tempfile
from concurrent.futures import ThreadPoolExecutor
import unittest
import uuid
from unittest.mock import patch

from data_gateway.accounts import Accounts, AccountError
from data_gateway.feedback import ISSUE_TYPES, Feedback, RAW_LIMIT, PUBLIC_LIMIT, SHANGHAI, week_bounds, previous_week
from data_gateway.app import create_gateway
from data_gateway.feedback_routes import create_router, packet
from agent_core.sql_access import SqlSettings
from starlette.requests import Request
from starlette.routing import Match

PASSWORD = 'Synthetic-feedback-password-123!'
PRIVATE = 'PRIVATE_CUSTOMER_MARKER_ZX91'


class FeedbackTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.auth_temp = tempfile.TemporaryDirectory()
        cls.now = int(datetime(2026, 12, 2, 12, tzinfo=SHANGHAI).timestamp())
        cls.accounts = Accounts(Path(cls.auth_temp.name) / 'accounts.sqlite3', clock=lambda: cls.now)
        cls.admin_user = cls.accounts.initialize_admin('admin', 'Admin', PASSWORD)
        cls.admin = cls.accounts.login('admin', PASSWORD, 'test')['token']
        cls.alice_user = cls.accounts.create(cls.admin, {'username': 'alice', 'display_name': 'Alice', 'password': PASSWORD})
        cls.bob_user = cls.accounts.create(cls.admin, {'username': 'bob', 'display_name': 'Bob', 'password': PASSWORD})
        cls.alice = cls.accounts.login('alice', PASSWORD, 'test')['token']
        cls.bob = cls.accounts.login('bob', PASSWORD, 'test')['token']

    @classmethod
    def tearDownClass(cls): cls.auth_temp.cleanup()

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        self.clock = [self.now]
        self.store = Feedback(Path(self.temp.name) / 'feedback.sqlite3', self.accounts, clock=lambda: self.clock[0])
        # These synthetic dropdown choices are explicitly maintained by the fixture
        # administrator; application create/edit never auto-registers new values.
        self.store.options(self.admin,dict(options=dict(product_models=['A','B','Device A','YA50G','YA70','YA70A','YA70B'],
            firmware_versions=['v1.2.3','v2.0.0'],issue_types=list(ISSUE_TYPES),modules=['M'],customer_tiers=['PRIVATE TIER'])))

    def body(self, **changes):
        return dict(client_id=uuid.uuid4().hex, title='Reviewed public question', summary='Public summary checked by submitter',
                    category='auto', product='Device A', source='chat_import',
                    raw_text=PRIVATE + '\nraw private 故障 bug', source_name='private-customer-name.txt', **changes)

    def error(self, code, function, *args, **kwargs):
        with self.assertRaises(AccountError) as caught: function(*args, **kwargs)
        self.assertEqual(caught.exception.code, code)

    def test_shared_public_dtos_never_contain_raw_or_filename(self):
        issue = self.store.create(self.alice, self.body())['issue']
        for token in (self.alice, self.bob, self.admin):
            public = json.dumps([self.store.overview(token), self.store.issues(token, {}), self.store.issue(token, issue['id'])])
            self.assertNotIn(PRIVATE, public); self.assertNotIn('private-customer-name', public)
            self.assertNotIn('raw_text', public); self.assertNotIn('source_name', public)
        self.assertTrue(self.store.issue(self.alice, issue['id'])['issue']['can_view_raw'])
        self.assertTrue(self.store.issue(self.bob, issue['id'])['issue']['can_view_raw'])
        self.assertEqual(issue['category'], 'other')  # Private bug keywords cannot influence classification.

    def test_team_raw_read_legacy_status_blocked_and_owner_admin_workflow(self):
        from tests.current_feedback_helpers import status
        ident = self.store.create(self.alice, self.body())['issue']['id']
        self.assertIn(PRIVATE,self.store.issue(self.bob,ident,raw=True)['raw_text'])
        self.error('workflow_upgrade_required', self.store.set_status, self.bob, ident, 'resolved')
        self.assertIn(PRIVATE, self.store.issue(self.alice, ident, raw=True)['raw_text'])
        self.assertIn(PRIVATE, self.store.issue(self.admin, ident, raw=True)['raw_text'])
        status(self.store,self.alice,ident,'in_progress')
        self.assertEqual(self.store.issue(self.alice,ident)['issue']['status'],'in_progress')
        status(self.store,self.admin,ident,'resolved')
        self.assertEqual(self.store.issue(self.admin,ident)['issue']['status'],'resolved')

    def test_owner_identity_is_not_accepted_from_request_and_legacy_cannot_authenticate(self):
        forged = self.body(); forged['owner_id'] = self.admin_user['id']
        self.error('invalid_request', self.store.create, self.bob, forged)
        self.error('unauthorized', self.store.issues, 'synthetic_legacy_gateway_token_12345678', {})
        issue = self.store.create(self.bob, self.body())['issue']
        self.assertEqual(issue['author']['id'], self.bob_user['id'])

    def test_disabled_account_and_revoked_session_cannot_read_feedback(self):
        user = self.accounts.create(self.admin, {'username': 'temporary', 'password': PASSWORD})
        token = self.accounts.login('temporary', PASSWORD, 'test')['token']
        self.store.create(token, self.body())
        self.accounts.set_status(self.admin, user['id'], False)
        self.error('unauthorized', self.store.issues, token, {})

    def test_idempotency_is_owner_scoped_and_conflicting_replay_is_rejected(self):
        body = self.body()
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda _: self.store.create(self.alice, body), range(2)))
        self.assertEqual(sum(result['created'] for result in results), 1)
        self.assertEqual(len({result['issue']['id'] for result in results}), 1)
        self.assertTrue(self.store.create(self.bob, body)['created'])
        changed = dict(body, summary='Different public text')
        self.error('conflict', self.store.create, self.alice, changed)

    def test_import_is_bounded_plaintext_not_a_path_or_executable_archive(self):
        for changes in [{'source_name': '../customer.txt'}, {'source_name': 'customer.zip'},
                        {'raw_text': 'bad\x00text'}, {'raw_text': 'x' * (RAW_LIMIT + 1)},
                        {'raw_text': '\ud800'}, {'summary': ''}, {'summary': 'x' * 1201}]:
            body = self.body(); body.update(changes)
            self.error('invalid_request', self.store.create, self.alice, body)

    def test_pagination_filters_and_public_classification_do_not_search_raw(self):
        for i in range(12):
            body = self.body(); body.update(title='故障 ' + str(i), category='auto')
            self.store.create(self.alice, body)
        result = self.store.issues(self.bob, {'limit': '5', 'offset': '5', 'category': 'bug'})
        self.assertEqual((result['total'], len(result['items'])), (12, 5))
        self.assertEqual(self.store.issues(self.bob, {'q': PRIVATE})['total'], 0)
        self.error('invalid_request', self.store.issues, self.bob, {'limit': '11'})

    def test_weekly_shanghai_boundaries_privacy_idempotency_and_completed_week_only(self):
        start, end, lower, upper = week_bounds('2026-11-23')
        self.assertEqual((start, end), ('2026-11-23', '2026-11-30'))
        self.assertEqual(previous_week(self.now), start)
        for timestamp in (lower - 1, lower, upper - 1, upper):
            self.clock[0] = timestamp; self.store.create(self.alice, self.body())
        self.clock[0] = self.now
        report = self.store.generate_week()
        self.assertEqual(report['issue_count'], 2)
        self.assertEqual(self.store.issues(self.bob, {'week': start})['total'], 2)
        serialized = json.dumps(report)
        self.assertNotIn(PRIVATE, serialized); self.assertNotIn('private-customer-name', serialized)
        self.assertNotIn('raw_text', serialized); self.assertEqual(report['model_status'], 'not_enabled')
        self.assertEqual(self.store.generate_week(), report)
        self.assertEqual(self.store.report(self.bob, report['id'])['report'], report)
        self.error('invalid_request', self.store.generate_week, '2026-11-30')

    def test_reports_count_all_issues_and_explicitly_mark_display_truncation(self):
        self.clock[0] = week_bounds('2026-11-23')[2] + 1
        first = self.store.create(self.alice, self.body())['issue']
        with self.store._db(write=True) as db:
            row = dict(db.execute('SELECT * FROM feedback_issues WHERE id=?', (first['id'],)).fetchone())
            columns = list(row)
            for i in range(204):
                item = dict(row, id=uuid.uuid4().hex, client_id=uuid.uuid4().hex, title='Public question ' + str(i))
                db.execute('INSERT INTO feedback_issues (' + ','.join(columns) + ') VALUES (' + ','.join('?' for _ in columns) + ')', [item[key] for key in columns])
        self.clock[0] = self.now
        report = self.store.generate_week()
        self.assertEqual(report['issue_count'], 205); self.assertEqual(report['counts']['total'], 205)
        self.assertEqual(len(report['source_issue_ids']), 200); self.assertTrue(report['source_ids_truncated'])
        self.assertEqual(len(report['questions']), 10); self.assertTrue(report['questions_truncated'])
        self.assertEqual(report['question_group_count'], 205)
        self.assertLess(len(json.dumps(report, ensure_ascii=False).encode()), 65536)
        self.assertEqual(self.store.issues(self.bob, {'week': '2026-11-23', 'offset': '200'})['total'], 205)

    def test_timer_catchup_persists_missing_closed_weeks_without_client_or_ai(self):
        self.clock[0] = week_bounds('2026-11-09')[2] + 1
        self.store.create(self.alice, self.body())
        self.clock[0] = self.now
        result = self.store.generate_due_weeks()
        self.assertEqual(result['generated_ids'], ['week_2026-11-09', 'week_2026-11-16', 'week_2026-11-23'])
        restored = Feedback(self.store.database, self.accounts, clock=lambda: self.now)
        self.assertEqual(restored.generate_due_weeks()['generated_ids'], [])
        self.assertEqual(restored.reports(self.bob, {})['total'], 3)

    def request(self, app, path, *, method='GET', token=None, body=None, query=b'', scheme='https', extra_headers=()):
        encoded = json.dumps(body or {}).encode()
        headers = [(b'host', b'gateway.test'), (b'content-type', b'application/json'), *extra_headers]
        if token: headers.append((b'authorization', ('Bearer ' + token).encode()))
        scope = {'type': 'http', 'scheme': scheme, 'method': method, 'path': path, 'root_path': '',
                 'query_string': query, 'headers': headers, 'server': ('gateway.test', 443),
                 'client': ('127.0.0.1', 1), 'app': app}
        async def receive(): return {'type': 'http.request', 'body': encoded, 'more_body': False}
        request = Request(scope, receive)
        async def direct(function, *args, **kwargs): return function(*args, **kwargs)
        async def next_handler(request):
            for route in create_router(self.store).routes:
                match, child = route.matches(request.scope)
                if match is Match.FULL:
                    value = route.endpoint(request=request, **child.get('path_params', {}))
                    return await value if inspect.isawaitable(value) else value
            raise AssertionError('Unknown route')
        with patch('data_gateway.app.run_in_threadpool', direct), patch('data_gateway.feedback_routes.run_in_threadpool', direct), patch('starlette.concurrency.run_in_threadpool', direct):
            coroutine = app.user_middleware[0].kwargs['dispatch'](request, next_handler)
            try: coroutine.send(None)
            except StopIteration as result: return result.value
            raise AssertionError('Unexpected I/O')

    def test_actual_gateway_account_only_routes_and_body_limit(self):
        legacy = 'synthetic_legacy_gateway_token_12345678'
        app = create_gateway((legacy,), SqlSettings('sqlite:///unused', allowed_tables=('unused',)), accounts=self.accounts, feedback=self.store)
        self.assertEqual(self.request(app, '/api/feedback/issues', token=legacy).status_code, 401)
        self.assertEqual(self.request(app, '/api/feedback/issues').status_code, 401)
        response = self.request(app, '/api/feedback/issues', method='POST', token=self.alice, body=self.body())
        self.assertEqual(response.status_code, 200)
        ident = json.loads(response.body)['issue']['id']
        self.assertEqual(self.request(app, '/api/feedback/issues/' + ident, token=self.bob).status_code, 200)
        self.assertEqual(self.request(app, '/api/feedback/issues/' + ident + '/raw', token=self.bob).status_code, 200)
        self.assertEqual(self.request(app, '/api/feedback/issues/' + ident + '/raw', token=self.admin).status_code, 200)
        self.assertEqual(self.request(app, '/api/feedback/overview', token=self.bob, query=b'q=x&q=y').status_code, 400)
        self.assertEqual(self.request(app,'/api/feedback/issues/'+ident+'/raw').status_code,401)
        self.assertEqual(self.request(app,'/api/feedback/issues',method='POST',body=self.body()).status_code,401)
        huge = self.body(); huge['raw_text'] = 'x' * (513 * 1024)
        self.assertEqual(self.request(app, '/api/feedback/issues', method='POST', token=self.alice, body=huge).status_code, 413)
        for path, method in [('/api/feedback/unknown', 'GET'), ('/api/feedback/issues/' + ident + '/raw', 'POST'), ('/api/feedback/issues/', 'GET')]:
            self.assertEqual(self.request(app, path, method=method, token=self.admin).status_code, 404)
        disabled = create_gateway((legacy,), SqlSettings('sqlite:///unused', allowed_tables=('unused',)), accounts=self.accounts)
        self.assertEqual(self.request(disabled, '/api/feedback/overview', token=self.alice).status_code, 503)
        self.assertEqual(self.request(app, '/api/feedback/overview', token=self.alice, scheme='http').status_code, 404)

    def test_public_response_budget_covers_ten_maximum_unicode_issue_dtos(self):
        issue = self.store.create(self.alice, self.body())['issue']
        issue.update(title='😀' * 120, summary='😀' * 1200, product='😀' * 80)
        issue['author'].update(username='x' * 64, display_name='😀' * 80)
        response = packet(dict(items=[issue] * 10, total=20000, offset=0, limit=10))
        self.assertEqual(response.status_code, 200)
        self.assertLessEqual(len(response.body), PUBLIC_LIMIT)


if __name__ == '__main__': unittest.main()
