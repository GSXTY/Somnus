"""Automatic feedback tests use only synthetic read-only SQLite sources."""
import json
from pathlib import Path
import sqlite3
import unittest
import uuid
from contextlib import contextmanager
from agent_core.sql_access import SqlAccessError, SqlSettings
from data_gateway.app_feedback_sync import SYSTEM_ID, SqlReader, SyncError, effective_time, load_state, save_state, status, synchronize
from data_gateway.mobile_feedback import source_record
from server.team_feedback import FeedbackError, _issue, _overview, prepare
from tests import test_gateway_feedback as fixture
from tests import test_team_feedback_desktop as desktop
from tests.test_team_feedback_desktop import ISSUE, COUNTS, USER


def record(**changes):
    value=dict(id='9007199254740993',pid='7',userid='123',information='PRIVATE-CONTACT',img_names='private-image.jpg',
               content='PRIVATE App source text',type='-1',app_type='2',create_time='2026-11-20 21:10:00',update_time=None)
    value.update(changes)
    return value


class AutomaticGatewayTests(unittest.TestCase):
    setUpClass=classmethod(fixture.FeedbackTests.setUpClass.__func__)
    tearDownClass=classmethod(fixture.FeedbackTests.tearDownClass.__func__)
    error=fixture.FeedbackTests.error

    @contextmanager
    def source_db(self):
        db=sqlite3.connect(self.source)
        try:
            yield db
            db.commit()
        finally:
            db.close()

    def setUp(self):
        fixture.FeedbackTests.setUp(self)
        self.source=Path(self.temp.name)/'source.sqlite3'
        with self.source_db() as db:
            db.execute('CREATE TABLE user_feedback(id INTEGER PRIMARY KEY,pid INTEGER,userid INTEGER,information TEXT,img_names TEXT,content TEXT,type INTEGER,app_type INTEGER,update_time TEXT,create_time TEXT)')
        self.settings=SqlSettings('sqlite:///'+self.source.as_posix(),max_rows=200,allowed_tables=('user_feedback',),audit_path=None)
        self.store.app_sync_settings=self.settings

    def insert(self,*rows):
        with self.source_db() as db:
            for row in rows:
                names=list(row)
                db.execute('INSERT INTO user_feedback('+','.join(names)+') VALUES ('+','.join('?' for _ in names)+')',[row[name] for name in names])

    def sync(self,**kwargs):
        return synchronize(self.store,page_size=kwargs.pop('page_size',2),pages_per_phase=kwargs.pop('pages_per_phase',3),**kwargs)

    def test_real_source_system_author_admin_preview_and_private_search(self):
        self.insert(record());result=self.sync()
        self.assertEqual(result['status']['state'],'success')
        issue=self.store.issues(self.bob,{})['items'][0]
        self.assertEqual(issue['author']['id'],SYSTEM_ID);self.assertEqual(issue['author_kind'],'system')
        self.assertEqual(issue['title'],'App 反馈 #'+record()['id']);self.assertEqual(issue['app_content_preview'],record()['content'])
        self.assertIn('app_content_preview',issue);self.assertEqual(issue['product'],'');self.assertEqual(issue['category'],'other')
        self.assertEqual(issue['created_at'],self.now)
        self.assertEqual(self.store.issue(self.alice,issue['id'],raw=True)['source_record'],source_record(record()))
        self.assertEqual(self.store.issue(self.admin,issue['id'])['issue']['app_content_preview'],record()['content'])
        self.assertEqual(self.store.issue(self.admin,issue['id'],raw=True)['source_record'],source_record(record()))
        self.assertEqual(self.store.issues(self.admin,{'q':'PRIVATE App'})['total'],1)
        self.assertEqual(self.store.issues(self.bob,{'q':'PRIVATE App'})['total'],1)

    def test_revisions_and_idempotence_preserve_internal_task_state(self):
        self.insert(record());self.sync();issue=self.store.issues(self.admin,{})['items'][0];ident=issue['id']
        self.store.manage(self.admin,ident,{'priority':'P0','assignee_id':self.bob_user['id']})
        self.store.set_status(self.bob,ident,'resolved');before=self.store.issue(self.admin,ident)['issue']
        self.assertEqual(self.sync()['counts']['created'],0)
        with self.source_db() as db:db.execute("UPDATE user_feedback SET content='Revised content',update_time='2020-01-01 00:00:00'")
        self.sync();after=self.store.issue(self.admin,ident)['issue']
        for key in ('status','priority','assignee','resolved_at','created_at','author'):self.assertEqual(before[key],after[key])
        self.assertEqual(after['app_content_preview'],'Revised content')
        with self.store._db() as db:revisions=[json.loads(row[0]) for row in db.execute('SELECT source_record_json FROM feedback_source_revisions WHERE issue_id=?',(ident,))]
        self.assertEqual(len(revisions),2);self.assertIn(source_record(record()),revisions)

    def test_source_groups_and_manual_submission_cannot_forge_automatic_source(self):
        self.insert(record());self.sync()
        for source in ('manual','chat_import'):
            self.store.create(self.alice,dict(client_id=uuid.uuid4().hex,title='Manual',summary='Reviewed',category='other',product='',source=source,raw_text='old text',source_name='chat.txt' if source=='chat_import' else ''))
        self.assertEqual(self.store.issues(self.bob,{'source_group':'manual'})['total'],2)
        self.assertEqual(self.store.overview(self.bob,{'source_group':'mobile_app'})['counts']['total'],1)
        self.error('invalid_request',self.store.overview,self.bob,{'source':'manual','source_group':'manual'})
        self.error('invalid_request',self.store.create,self.admin,dict(client_id=uuid.uuid4().hex,title='Forged',summary='Bad',category='other',source='mobile_app',raw_text=record()['content'],source_record=record()))

    def test_real_reader_same_time_microsecond_and_null_update_pagination(self):
        stamps=['2026-11-20 12:00:00','2026-11-20T12:00:00','2026-11-20 12:00:00.1','2026-11-20 12:00:00.100000','2026-11-20T12:00:00.100001','2026-11-20 12:00:01']
        self.insert(*(record(id=str(i+1),create_time=stamp,update_time=None) for i,stamp in enumerate(stamps)))
        reader=SqlReader(self.settings);cursor=None;seen=[]
        for _ in range(10):
            rows=reader.fetch('updates',cursor=cursor,floor='2026-11-20 00:00:00',limit=2);seen.extend(row['id'] for row in rows)
            if not rows:break
            cursor=[effective_time(rows[-1]),rows[-1]['id']]
        self.assertEqual(seen,['1','2','3','4','5','6'])
        self.assertFalse(self.sync(page_size=2,pages_per_phase=10)['status']['backfill_pending'])
        self.assertEqual(self.store.issues(self.admin,{})['total'],6)

    def test_late_old_id_and_null_zero_date_snapshots_are_reconciled(self):
        self.insert(record(id='9'));self.sync()
        late=record(id='2',content=None,information=None,img_names=None,create_time='0000-00-00 00:00:00',update_time='2026-00-00 00:00:00')
        self.insert(late);self.sync();rows=self.store.issues(self.admin,{})['items'];self.assertEqual(len(rows),2)
        issue=next(row for row in rows if row['external_ref']['id']=='2');raw=self.store.issue(self.admin,issue['id'],raw=True)
        self.assertEqual(raw['raw_text'],'');self.assertEqual(raw['source_record'],source_record(late));self.assertTrue(issue['has_raw'])

    def test_real_numeric_id_order_is_not_the_cast_string_alias(self):
        ids=[1,2,9,10,11,99,100]
        self.insert(*(record(id=str(i)) for i in ids))
        reader=SqlReader(self.settings)
        self.assertEqual([row['id'] for row in reader.fetch('latest',limit=2)],['100','99'])
        seen=[];after='0'
        for _ in range(10):
            rows=reader.fetch('reconcile',after=after,limit=2)
            if not rows:break
            seen.extend(row['id'] for row in rows);after=rows[-1]['id']
        self.assertEqual(seen,[str(i) for i in ids])
        self.sync(page_size=2,pages_per_phase=10)
        self.assertEqual(self.store.issues(self.admin,{})['total'],7)

    def test_invalid_source_calendar_uses_sql_cursor_without_repeating_pages(self):
        self.insert(record(id='1',create_time='2026-01-10 00:00:00',update_time='2026-02-31 12:00:00'),
                    record(id='2',create_time='2026-01-10 00:00:00',update_time='2026-02-31 25:00:00'))
        reader=SqlReader(self.settings);cursor=None;seen=[]
        for _ in range(5):
            rows=reader.fetch('updates',cursor=cursor,floor='2026-01-01 00:00:00',limit=1)
            if not rows:break
            seen.append(rows[0]['id']);cursor=[effective_time(rows[-1]),rows[-1]['id']]
            self.assertNotIn('_sync_time',source_record(rows[-1]))
        self.assertEqual(seen,['1','2'])
        with self.store._db(write=True) as db:
            state=load_state(db);state['watermark']='2026-01-01 00:00:00.000000';save_state(db,state)
        result=self.sync(page_size=1,pages_per_phase=3)
        self.assertFalse(result['status']['backfill_pending'])
        self.assertEqual(self.store.issues(self.admin,{})['total'],2)

    def test_failure_visible_retry_idempotent_no_faked_success_watermark(self):
        self.insert(record());real=SqlReader(self.settings)
        class Failing:
            def fetch(inner,phase,**kwargs):
                if phase=='updates':raise SqlAccessError('synthetic failure')
                return real.fetch(phase,**kwargs)
        with self.assertRaises(SyncError):self.sync(reader=Failing())
        failed=status(self.store);self.assertEqual(failed['state'],'failed');self.assertIsNone(failed['last_success_at'])
        self.assertEqual(failed['error_code'],'source_read_failed');self.assertEqual(self.store.issues(self.admin,{})['total'],1)
        self.assertEqual(self.sync()['status']['state'],'success');self.assertEqual(self.store.issues(self.admin,{})['total'],1)

    def test_bounded_backfill_lost_lease_never_overwrites_new_worker(self):
        self.insert(*(record(id=str(i)) for i in range(1,8)));self.assertTrue(self.sync(page_size=2,pages_per_phase=1)['status']['backfill_pending'])
        real=SqlReader(self.settings)
        class Steal:
            def fetch(inner,phase,**kwargs):
                values=real.fetch(phase,**kwargs)
                with self.store._db(write=True) as db:
                    value=load_state(db);value.update(lease='new-worker',lease_until=self.now+9999,state='running');save_state(db,value)
                return values
        with self.assertRaises(SyncError) as caught:self.sync(reader=Steal())
        self.assertEqual(caught.exception.code,'lease_lost')
        with self.store._db() as db:current=load_state(db)
        self.assertEqual(current['lease'],'new-worker');self.assertEqual(current['state'],'running')

    def test_unconfigured_and_allowlist_explicit(self):
        self.store.app_sync_settings=None;self.assertEqual(self.store.overview(self.admin)['app_sync']['state'],'not_configured')
        with self.assertRaises(SyncError):self.sync()
        with self.assertRaises(SyncError):SqlReader(SqlSettings(self.settings.url,allowed_tables=('other',)))

    def test_expired_running_lease_is_readonly_interrupted_projection(self):
        with self.store._db(write=True) as db:
            value=load_state(db);value.update(state='running',lease='abandoned',lease_until=self.now-1)
            save_state(db,value)
        projected=status(self.store)
        self.assertEqual(projected['state'],'failed');self.assertEqual(projected['error_code'],'sync_interrupted')
        with self.store._db() as db:self.assertEqual(load_state(db)['state'],'running')


class MobileSnapshotTests(unittest.TestCase):
    def test_lossless_ids_nullable_text_and_legacy_dates(self):
        self.assertNotIn('pid',source_record(record(pid=7)));self.assertIsNone(source_record(record(content=None))['content'])
        self.assertEqual(source_record(record(create_time='0000-00-00 00:00:00'))['create_time'],'0000-00-00 00:00:00')
        for change in (dict(id=9007199254740993),dict(id='0'),dict(content='x'*262145),dict(update_time='yesterday')):
            with self.subTest(change=tuple(change)):
                with self.assertRaises(ValueError):source_record(record(**change))


class MobileBridgeTests(unittest.TestCase):
    setUp=desktop.FeedbackDesktopTests.setUp

    def test_create_manual_only_and_source_group_server_filter(self):
        body=dict(client_id='synthetic_request_123456',title='Title',summary='Summary',category='other',source='mobile_app',raw_text='x',source_record=record())
        with self.assertRaises(ValueError):prepare('create',body=body)
        self.assertEqual(prepare('overview',query={'source_group':'manual'})[3],{'source_group':'manual'})
        with self.assertRaises(ValueError):prepare('issues',query={'source_group':'manual','source':'manual'})

    def test_admin_excerpt_and_sync_status_strict_projection(self):
        issue=dict(ISSUE,source='mobile_app',external_ref={'table':'user_feedback','id':record()['id']},author_kind='system',app_content_preview='PRIVATE')
        self.assertEqual(_issue(issue)['app_content_preview'],'PRIVATE');self.assertEqual(_issue(issue,admin=True)['app_content_preview'],'PRIVATE')
        with self.assertRaises(FeedbackError):_issue({**issue,'app_content_preview':'x'*161},admin=True)
        overview=dict(enabled=True,schema_version=3,current_user=USER,counts={**COUNTS,'unassigned':1,'high_priority_open':0},categories=[],products=[],priorities=[],assignees=[],trend=[],trend_bucket='day',latest_weekly_report_id=None)
        self.assertNotIn('app_sync',_overview(overview))
        overview['app_sync']=dict(state='failed',last_success_at=None,last_attempt_at=1,error_code='source_read_failed',backfill_pending=True,supported=True,can_sync=True)
        self.assertNotIn('app_sync',_overview(overview))
        overview['current_user']=dict(USER,role='admin')
        self.assertEqual(_overview(overview)['app_sync']['state'],'failed')
