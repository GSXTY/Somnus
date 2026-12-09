from contextlib import closing, redirect_stdout
from datetime import datetime
from io import BytesIO
import json
import re
from pathlib import Path
import struct
import tempfile
import unittest
import uuid
import zlib
from unittest.mock import patch

from PIL import Image
from data_gateway.feedback import Feedback, SHANGHAI, week_bounds
from data_gateway.feedback_images import IMAGE_LIMIT
from data_gateway.accounts import AccountError
from data_gateway.app import create_gateway
from agent_core.sql_access import SqlSettings
from tests.test_gateway_feedback import FeedbackTests, PASSWORD, PRIVATE
from tests.current_feedback_helpers import create as current_create, status as current_status, mutate as current_mutate


def png(color='red', size=(8, 8), format='PNG'):
    output = BytesIO()
    with Image.new('RGB', size, color) as image: image.save(output, format=format)
    return output.getvalue()


class FeedbackV2Tests(unittest.TestCase):
    setUpClass = classmethod(FeedbackTests.setUpClass.__func__)
    tearDownClass = classmethod(FeedbackTests.tearDownClass.__func__)
    setUp = FeedbackTests.setUp
    body = FeedbackTests.body
    error = FeedbackTests.error
    request = FeedbackTests.request

    def create(self, **extra):
        body = self.body(); body.update(extra)
        return current_create(self.store,self.alice,body,self.admin)['issue']

    def test_members_read_raw_and_images_but_management_stays_restricted(self):
        issue = self.create(assignee_id=self.bob_user['id'], priority='P1')
        self.assertNotEqual(issue['assignee']['id'], issue['author']['id'])
        view = self.store.issue(self.bob, issue['id'])['issue']
        self.assertTrue(view['can_update_status']); self.assertTrue(view['can_view_raw']); self.assertFalse(view['can_manage'])
        self.assertEqual(current_status(self.store,self.bob,issue['id'],'resolved')['issue']['resolved_at'], self.now)
        self.assertIn('raw_text',self.store.issue(self.bob,issue['id'],raw=True))
        self.error('workflow_upgrade_required', self.store.manage, self.bob, issue['id'], {'priority': 'P0'})
        self.assertEqual(self.store.attachments(self.bob,issue['id'])['items'],[])
        self.error('forbidden', self.store.upload_attachment, self.bob, issue['id'], uuid.uuid4().hex, png(), 'image/png')
        current_mutate(self.store,self.admin,issue['id'],'update',priority='P0')
        current_mutate(self.store,self.admin,issue['id'],'assign',assignee_id=None)
        self.store.manage(self.admin, issue['id'], {'archived': True})
        self.assertEqual(self.store.issues(self.bob, {})['total'], 0)
        self.assertEqual(self.store.issues(self.bob, {'view': 'archived'})['total'], 1)
        self.assertEqual(self.store.overview(self.bob)['counts']['total'], 0)

    def test_owner_admin_image_upload_download_and_idempotent_stable_positions(self):
        issue = self.create(raw_text='', source='manual', source_name='')
        self.assertFalse(issue['has_raw']); self.assertTrue(issue['can_view_raw'])
        first_id = uuid.uuid4().hex
        first = self.store.upload_attachment(self.alice, issue['id'], first_id, png(), 'image/png')
        second = self.store.upload_attachment(self.admin, issue['id'], uuid.uuid4().hex, png('blue'), 'image/png')
        retry = self.store.upload_attachment(self.alice, issue['id'], first_id, png(), 'image/png')
        self.assertFalse(retry['created']); self.assertEqual(retry['attachment'], first['attachment'])
        self.assertEqual([item['position'] for item in self.store.attachments(self.alice, issue['id'])['items']], [0, 1])
        downloaded = self.store.attachment(self.admin, issue['id'], first['attachment']['id'])
        self.assertEqual(downloaded['data'], png()); self.assertEqual(downloaded['mime'], 'image/png')
        self.assertEqual(self.store.attachment(self.bob,issue['id'],first['attachment']['id'])['data'],png())
        public = self.store.issue(self.bob, issue['id'])['issue']
        self.assertEqual(public['attachment_count'], 2)
        self.assertNotIn('attachments', public); self.assertNotIn('filename', json.dumps(public))
        self.error('conflict', self.store.upload_attachment, self.alice, issue['id'], first_id, png('blue'), 'image/png')
        other = self.create()
        self.error('not_found', self.store.attachment, self.alice, other['id'], first['attachment']['id'])

    def test_image_signature_animation_pixel_and_capacity_guards(self):
        issue = self.create(); ident = issue['id']
        for data, declared in [(b'<svg>bad</svg>', 'image/png'), (png(format='GIF'), 'image/png'),
                               (png(), 'image/jpeg'), (png()[:12], 'image/png')]:
            self.error('invalid_attachment', self.store.upload_attachment, self.alice, ident, uuid.uuid4().hex, data, declared)
        output = BytesIO()
        a, b = Image.new('RGB', (4, 4), 'red'), Image.new('RGB', (4, 4), 'blue')
        try: a.save(output, format='PNG', save_all=True, append_images=[b], duration=100, loop=0)
        finally: a.close(); b.close()
        self.error('invalid_attachment', self.store.upload_attachment, self.alice, ident, uuid.uuid4().hex, output.getvalue(), 'image/png')
        data = bytearray(png())
        data[16:24] = struct.pack('>II', 5000, 5000)
        data[29:33] = struct.pack('>I', zlib.crc32(data[12:29]) & 0xffffffff)
        self.error('invalid_attachment', self.store.upload_attachment, self.alice, ident, uuid.uuid4().hex, bytes(data), 'image/png')
        self.error('image_too_large', self.store.upload_attachment, self.alice, ident, uuid.uuid4().hex, b'x' * (IMAGE_LIMIT + 1), 'image/png')
        for _ in range(10): self.store.upload_attachment(self.alice, ident, uuid.uuid4().hex, png(), 'image/png')
        self.error('capacity_reached', self.store.upload_attachment, self.alice, ident, uuid.uuid4().hex, png(), 'image/png')
        self.assertEqual(len(self.store.attachments(self.alice, ident)['items']), 10)

    def test_jpeg_webp_global_storage_cap_and_actual_private_download_headers(self):
        issue = self.create()
        for format, mime in [('JPEG', 'image/jpeg'), ('WEBP', 'image/webp')]:
            uploaded = self.store.upload_attachment(self.alice, issue['id'], uuid.uuid4().hex, png(format=format), mime)
            self.assertEqual(uploaded['attachment']['mime'], mime)
        first = self.store.upload_attachment(self.alice, issue['id'], uuid.uuid4().hex, png(), 'image/png')['attachment']
        app = create_gateway(('synthetic_legacy_gateway_token_12345678',), SqlSettings('sqlite:///unused', allowed_tables=('unused',)), accounts=self.accounts, feedback=self.store)
        path = '/api/feedback/issues/' + issue['id'] + '/attachments/' + first['id']
        response = self.request(app, path, token=self.alice)
        self.assertEqual(response.body, png())
        self.assertEqual(response.headers['content-type'], 'image/png')
        self.assertEqual(response.headers['cache-control'], 'no-store')
        self.assertEqual(response.headers['x-content-type-options'], 'nosniff')
        self.assertIn('sandbox', response.headers['content-security-policy'])
        self.assertEqual(self.request(app,path,token=self.bob).body,png())
        self.assertEqual(self.request(app,path).status_code,401)
        self.error('forbidden',self.store.authorize_attachment_upload,self.bob,issue['id'])
        # Simulate an already full trusted storage counter without allocating 256MiB in a test.
        with self.store._db(write=True) as db:
            db.execute('UPDATE feedback_attachments SET byte_count=? WHERE id=?', (256 * 1024 * 1024, first['id']))
        other = self.create()
        self.error('capacity_reached', self.store.upload_attachment, self.alice, other['id'], uuid.uuid4().hex, png(), 'image/png')

    def test_same_time_product_category_filters_drive_stats_lists_and_resolution_events(self):
        older = int(datetime(2026, 11, 20, 12, tzinfo=SHANGHAI).timestamp())
        today = int(datetime(2026, 12, 2, 12, tzinfo=SHANGHAI).timestamp())
        self.clock[0] = older
        old = self.create(product='A', category='bug')
        self.clock[0] = today
        current_status(self.store,self.admin,old['id'],'resolved')
        assigned = self.create(product='A', category='bug', priority='P0', assignee_id=self.bob_user['id'])
        unassigned = self.create(product='A', category='bug', priority='P1')
        self.create(product='B', category='other')
        archived = self.create(product='A', category='bug')
        self.store.manage(self.alice, archived['id'], {'archived': True})
        filters = dict(range='custom', date_from='2026-12-02', date_to='2026-12-02', product='A', category='bug')
        overview = self.store.overview(self.bob, filters)
        self.assertEqual(overview['schema_version'], 3)
        self.assertEqual(overview['counts']['total'], self.store.issues(self.bob, filters)['total'])
        self.assertEqual(overview['counts']['total'], 2)
        self.assertEqual(overview['counts']['unassigned'], 1)
        self.assertEqual(overview['counts']['high_priority_open'], 2)
        self.assertEqual(overview['trend'], [{'date': '2026-12-02', 'count': 2, 'resolved': 1}])
        self.assertEqual(self.store.issues(self.bob, dict(filters, view='assigned'))['items'][0]['id'], assigned['id'])
        self.assertEqual(self.store.issues(self.bob, dict(filters, assignee_id='unassigned'))['items'][0]['id'], unassigned['id'])
        self.assertEqual(self.store.issues(self.bob, dict(filters, priority='high'))['total'], 2)

    def test_no_silent_pagination_clamp_and_inactive_assignee_retries_still_recover_issue(self):
        target = self.accounts.create(self.admin, {'username': 'v2temporary', 'password': PASSWORD})
        body = self.body(); body.update(priority='P1', assignee_id=target['id'])
        created = current_create(self.store,self.alice,body,self.admin)
        self.accounts.set_status(self.admin, target['id'], False)
        self.assertEqual(current_create(self.store,self.alice,body,self.admin)['issue']['id'], created['issue']['id'])
        for _ in range(11): self.create()
        first = self.store.issues(self.bob, {'limit': '10'})
        second = self.store.issues(self.bob, {'limit': '10', 'offset': '10'})
        self.assertEqual((len(first['items']), len(second['items']), first['total']), (10, 2, 12))

    def test_schema1_fixture_migration_preserves_hash_report_raw_and_old_client_replay(self):
        # Explicit synthetic schema-1 fixture: no ignored archive or developer files.
        path = Path(self.temp.name) / 'legacy.sqlite3'
        timestamp = [week_bounds('2026-11-23')[2] + 10]
        seed = Feedback(path, self.accounts, clock=lambda: timestamp[0])
        seed.options(self.admin,dict(options=self.store.options(self.admin)['options']))
        body = self.body(); body.update(category='other')
        issue = seed.create(self.alice, body)['issue']
        timestamp[0] += 20
        current_status(seed,self.admin,issue['id'],'resolved')
        timestamp[0] = self.now
        seed.generate_week('2026-11-23')
        columns = ('id', 'client_id', 'payload_hash', 'owner_id', 'owner_username', 'owner_display_name',
                   'title', 'summary', 'category', 'product', 'source', 'status', 'classification',
                   'raw_text', 'source_name', 'raw_bytes', 'created_at', 'updated_at')
        with seed._db(write=True) as db:
            # Explicit schema-1 historical fixture: that release stored its
            # resolution timeline in feedback_events, not workflow JSON.
            db.execute('INSERT INTO feedback_events(issue_id,actor_id,old_status,new_status,created_at,reason) VALUES (?,?,?,?,?,?)',
                       (issue['id'],self.alice_user['id'],'new','resolved',week_bounds('2026-11-23')[2]+30,''))
            before = {key: db.execute('SELECT * FROM feedback_issues').fetchone()[key] for key in columns}
            report_json = db.execute('SELECT report_json FROM feedback_reports').fetchone()[0]
            db.execute("""CREATE TABLE fixture_v1 (
                id TEXT PRIMARY KEY, client_id TEXT NOT NULL, payload_hash TEXT NOT NULL,
                owner_id TEXT NOT NULL, owner_username TEXT NOT NULL, owner_display_name TEXT NOT NULL,
                title TEXT NOT NULL, summary TEXT NOT NULL, category TEXT NOT NULL, product TEXT NOT NULL,
                source TEXT NOT NULL, status TEXT NOT NULL, classification TEXT NOT NULL,
                raw_text TEXT NOT NULL, source_name TEXT NOT NULL, raw_bytes INTEGER NOT NULL,
                created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(owner_id,client_id))""")
            names = ','.join(columns)
            db.execute('INSERT INTO fixture_v1(' + names + ') SELECT ' + names + ' FROM feedback_issues')
            db.execute('DROP TABLE feedback_issues')
            db.execute('ALTER TABLE fixture_v1 RENAME TO feedback_issues')
            db.execute('DROP TABLE feedback_attachments')
            db.execute('DROP TABLE feedback_source_revisions')
            db.execute('DROP TABLE feedback_app_sync')
            db.execute('DROP TABLE feedback_detail_events');db.execute('DROP TABLE feedback_options');db.execute('DROP TABLE feedback_bulk_requests')
            db.execute('ALTER TABLE feedback_events DROP COLUMN reason')
            db.execute('PRAGMA user_version=1')
        migrated = Feedback(path, self.accounts, clock=lambda: self.now)
        with migrated._db() as db:
            after = dict(db.execute('SELECT * FROM feedback_issues').fetchone())
            self.assertEqual(db.execute('PRAGMA user_version').fetchone()[0], 8)
            self.assertEqual(db.execute('SELECT report_json FROM feedback_reports').fetchone()[0], report_json)
        for key, value in before.items(): self.assertEqual(after[key], value, key)
        self.assertEqual(after['priority'], 'P2'); self.assertIsNone(after['assignee_id'])
        self.assertEqual(after['resolved_at'], week_bounds('2026-11-23')[2] + 30)
        replay = migrated.create(self.alice, dict(body, priority='P2', assignee_id=None))
        self.assertFalse(replay['created']); self.assertEqual(replay['issue']['id'], issue['id'])
        current_mutate(migrated,self.admin,issue['id'],'update',priority='P0')
        current_mutate(migrated,self.admin,issue['id'],'assign',assignee_id=self.bob_user['id'])
        migrated.manage(self.admin, issue['id'], {'archived': True})
        self.assertFalse(migrated.create(self.alice, body)['created'])

    def test_rollback_compatibility_snippet_disables_old_code_without_reverting_new_data(self):
        script = Path(__file__).resolve().parents[1] / 'deploy/gateway-linux/feedback-v2/templates/upgrade-feedback-v2.sh'
        self.assertTrue(script.is_file(), 'Tracked deployment template is required')
        snippets = re.findall(r"<<'PY'\n(.*?)\nPY(?:\n|$)", script.read_text(encoding='utf-8'), re.S)
        snippet = next(value for value in snippets if 'incompatible = db.execute' in value)
        issue = self.create()
        attachment = self.store.upload_attachment(self.alice, issue['id'], uuid.uuid4().hex, png(), 'image/png')['attachment']
        config = Path(self.temp.name) / 'gateway.env'
        original = 'ANALYTICS_DB_URL=synthetic-unchanged\nDATA_AGENT_GATEWAY_TOKENS=synthetic-unchanged\nDATA_AGENT_GATEWAY_FEEDBACK_DB=/var/lib/somnus-gateway/feedback.sqlite3\n'
        config.write_text(original)
        with patch('sys.argv', ['rollback-inline', str(self.store.database), str(config)]), redirect_stdout(BytesIO() if False else __import__('io').StringIO()):
            exec(compile(snippet, '<actual-upgrade-rollback-snippet>', 'exec'), {})
        after = config.read_text()
        self.assertIn('DATA_AGENT_GATEWAY_FEEDBACK_DB=\n', after)
        self.assertIn('ANALYTICS_DB_URL=synthetic-unchanged\n', after)
        self.assertIn('DATA_AGENT_GATEWAY_TOKENS=synthetic-unchanged\n', after)
        self.assertEqual(self.store.attachment(self.alice, issue['id'], attachment['id'])['data'], png())
        self.assertEqual(self.store.issues(self.bob, {})['total'], 1)


del FeedbackTests  # Helpers are reused; discovery must not run the imported v1 TestCase twice.

if __name__ == '__main__': unittest.main()
