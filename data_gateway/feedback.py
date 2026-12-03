"""Single-team feedback: reviewed public summaries, separately authorized raw text."""
from contextlib import contextmanager, closing
from datetime import date, datetime, time as day_time, timedelta
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import time
import uuid
from zoneinfo import ZoneInfo

from data_gateway.accounts import AccountError

CATEGORIES = ('product', 'bug', 'service', 'feature', 'other')
STATUSES = ('new', 'in_progress', 'resolved')
PRIORITIES = ('P0', 'P1', 'P2', 'P3')
SOURCES = ('manual', 'chat_import')
RAW_LIMIT = 256 * 1024
BODY_LIMIT = 512 * 1024
PUBLIC_LIMIT = 128 * 1024
SHANGHAI = ZoneInfo('Asia/Shanghai')
PUBLIC_COLUMNS = ('id,title,summary,category,product,source,status,owner_id,owner_username,owner_display_name,created_at,updated_at,classification,raw_bytes,'
    'priority,assignee_id,assignee_username,assignee_display_name,archived,resolved_at,withdrawn,withdrawn_at,'
    '(SELECT COUNT(*) FROM feedback_attachments a WHERE a.issue_id=feedback_issues.id) AS attachment_count')
WEEK_COLUMNS = 'id,title,summary,category,product,status,created_at'


def fail(code='invalid_request', message='反馈请求格式无效', status=400):
    return AccountError(code, message, status)


def text(value, maximum, *, empty=False):
    if not isinstance(value, str): raise fail()
    value = value.strip()
    if len(value) > maximum or (not empty and not value) or any(ord(c) < 32 and c not in '\n\r\t' or ord(c) == 127 for c in value):
        raise fail()
    try: value.encode('utf-8')
    except UnicodeError: raise fail() from None
    return value


def category_for(title, summary, product):
    public = (title + '\n' + summary + '\n' + product).lower()
    for category, words in [('bug', ('报错', '故障', '闪退', 'bug', '错误', '异常')),
                            ('feature', ('建议', '新增', '希望', '优化', '功能请求')),
                            ('service', ('售后', '退款', '投诉', '客服', '服务')),
                            ('product', ('参数', '规格', '说明', '使用', '操作', '型号'))]:
        if any(word in public for word in words): return category
    return 'other'


def week_bounds(value):
    try:
        start = date.fromisoformat(value)
        if start.weekday() or not 2020 <= start.year <= 2100: raise ValueError
    except (TypeError, ValueError): raise fail('invalid_request', '周范围必须是周一日期 YYYY-MM-DD') from None
    end = start + timedelta(days=7)
    return (start.isoformat(), end.isoformat(),
            int(datetime.combine(start, day_time.min, SHANGHAI).timestamp()),
            int(datetime.combine(end, day_time.min, SHANGHAI).timestamp()))


def previous_week(timestamp):
    local = datetime.fromtimestamp(timestamp, SHANGHAI).date()
    return (local - timedelta(days=local.weekday() + 7)).isoformat()


class Feedback:
    def __init__(self, database, accounts, *, clock=time.time, weekly_ai=None, ai_database=None):
        self.database = Path(database).expanduser().absolute()
        self.accounts, self.clock = accounts, clock
        self.weekly_ai = weekly_ai
        self.ai_database = Path(ai_database or "/var/lib/somnus-gateway/feedback-weekly-ai.sqlite3").expanduser().absolute()
        if self.database == accounts.database: raise ValueError('Feedback requires a separate SQLite database')
        self.database.parent.mkdir(parents=True, exist_ok=True)
        if self.database.is_symlink() or getattr(self.database.lstat() if self.database.exists() else None, 'st_file_attributes', 0) & 0x400:
            raise ValueError('Feedback database must not be linked')
        with self._db(write=True) as db:
            version = db.execute('PRAGMA user_version').fetchone()[0]
            tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")}
            expected = {'feedback_issues', 'feedback_events', 'feedback_reports'}
            if (version not in (0, 1, 2, 3) or version == 0 and tables
                    or version == 1 and tables != expected or version in (2, 3) and tables != expected | {'feedback_attachments'}):
                raise ValueError('Use a dedicated feedback SQLite database')
            db.execute('''CREATE TABLE IF NOT EXISTS feedback_issues (
                id TEXT PRIMARY KEY, client_id TEXT NOT NULL, payload_hash TEXT NOT NULL,
                owner_id TEXT NOT NULL, owner_username TEXT NOT NULL, owner_display_name TEXT NOT NULL,
                title TEXT NOT NULL, summary TEXT NOT NULL, category TEXT NOT NULL, product TEXT NOT NULL,
                source TEXT NOT NULL, status TEXT NOT NULL, classification TEXT NOT NULL,
                raw_text TEXT NOT NULL, source_name TEXT NOT NULL, raw_bytes INTEGER NOT NULL,
                created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(owner_id,client_id))''')
            db.execute('CREATE INDEX IF NOT EXISTS feedback_created ON feedback_issues(created_at DESC,id DESC)')
            db.execute('CREATE INDEX IF NOT EXISTS feedback_owner_time ON feedback_issues(owner_id,created_at)')
            db.execute('''CREATE TABLE IF NOT EXISTS feedback_events (
                id INTEGER PRIMARY KEY, issue_id TEXT NOT NULL, actor_id TEXT NOT NULL,
                old_status TEXT NOT NULL, new_status TEXT NOT NULL, created_at INTEGER NOT NULL)''')
            db.execute('''CREATE TABLE IF NOT EXISTS feedback_reports (
                id TEXT PRIMARY KEY, week_start TEXT UNIQUE NOT NULL, week_end TEXT NOT NULL,
                generated_at INTEGER NOT NULL, issue_count INTEGER NOT NULL, report_json TEXT NOT NULL)''')
            if version in (0, 1):
                for definition in ("priority TEXT NOT NULL DEFAULT 'P2' CHECK(priority IN ('P0','P1','P2','P3'))",
                    'assignee_id TEXT', 'assignee_username TEXT', 'assignee_display_name TEXT',
                    'archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1))', 'resolved_at INTEGER'):
                    db.execute('ALTER TABLE feedback_issues ADD COLUMN ' + definition)
                db.execute('''UPDATE feedback_issues SET resolved_at=(
                    SELECT e.created_at FROM feedback_events e WHERE e.issue_id=feedback_issues.id
                    AND e.new_status='resolved' ORDER BY e.id DESC LIMIT 1) WHERE status='resolved' ''')
            db.execute('''CREATE TABLE IF NOT EXISTS feedback_attachments (
                id TEXT PRIMARY KEY, issue_id TEXT NOT NULL, client_id TEXT NOT NULL,
                payload_hash TEXT NOT NULL, mime TEXT NOT NULL, byte_count INTEGER NOT NULL,
                width INTEGER NOT NULL, height INTEGER NOT NULL, created_at INTEGER NOT NULL,
                position INTEGER NOT NULL, uploader_id TEXT NOT NULL, blob BLOB NOT NULL,
                UNIQUE(issue_id,client_id))''')
            db.execute('CREATE INDEX IF NOT EXISTS feedback_attachment_issue ON feedback_attachments(issue_id,position)')
            db.execute('CREATE INDEX IF NOT EXISTS feedback_assigned ON feedback_issues(assignee_id,archived,created_at)')
            if version < 3:
                db.execute('ALTER TABLE feedback_issues ADD COLUMN withdrawn INTEGER NOT NULL DEFAULT 0 CHECK(withdrawn IN (0,1))')
                db.execute('ALTER TABLE feedback_issues ADD COLUMN withdrawn_at INTEGER')
            db.execute('PRAGMA user_version=3')
        self.database.chmod(0o600)

    @contextmanager
    def _db(self, *, write=False):
        db = sqlite3.connect(self.database, timeout=15, isolation_level=None)
        db.row_factory = sqlite3.Row
        try:
            db.execute('PRAGMA secure_delete=ON')
            db.execute('BEGIN IMMEDIATE' if write else 'BEGIN')
            yield db
            db.commit()
        except BaseException:
            db.rollback(); raise
        finally: db.close()

    @contextmanager
    def _user(self, token, *, with_db=False):
        # Keep the account read transaction until the authorized feedback operation commits.
        with self.accounts._db() as db:
            user = self.accounts._session(db, token)
            yield (user, db) if with_db else user

    @staticmethod
    def _dto(row, user):
        owner = row['owner_id'] == user['id'] or user['role'] == 'admin'
        return {**{key: row[key] for key in ('id', 'title', 'summary', 'category', 'product', 'source',
                    'status', 'classification', 'created_at', 'updated_at')},
                'author': dict(id=row['owner_id'], username=row['owner_username'], display_name=row['owner_display_name']),
                'priority': row['priority'], 'assignee': (dict(id=row['assignee_id'], username=row['assignee_username'], display_name=row['assignee_display_name']) if row['assignee_id'] else None),
                'withdrawn': bool(row['withdrawn']), 'withdrawn_at': row['withdrawn_at'], 'can_withdraw': owner,
                'archived': bool(row['archived']), 'resolved_at': row['resolved_at'], 'has_raw': bool(row['raw_bytes']),
                'attachment_count': row['attachment_count'], 'can_manage': owner,
                'can_view_raw': owner, 'can_update_status': not row['withdrawn'] and (owner or row['assignee_id'] == user['id'])}

    @staticmethod
    def _ident(value):
        if not isinstance(value, str) or not re.fullmatch(r'[a-f0-9]{32}', value): raise fail()
        return value

    @staticmethod
    def _pagination(params):
        try:
            offset, limit = int(params.get('offset', 0)), int(params.get('limit', 10))
            if not 0 <= offset <= 20000 or not 1 <= limit <= 10: raise ValueError
        except (ValueError, TypeError): raise fail() from None
        return offset, limit

    def _window(self, params):
        period = params.get('range', 'all')
        if period not in ('all', '7d', '30d', '90d', 'custom'): raise fail()
        if period == 'all':
            if params.get('date_from') or params.get('date_to'): raise fail()
            return None, None, None, None
        today = datetime.fromtimestamp(self.clock(), SHANGHAI).date()
        if period == 'custom':
            try:
                first = date.fromisoformat(params['date_from']); last = date.fromisoformat(params['date_to'])
                if not 2020 <= first.year <= last.year <= 2100 or not 0 <= (last - first).days <= 3660: raise ValueError
            except (KeyError, ValueError, TypeError): raise fail() from None
        else:
            if params.get('date_from') or params.get('date_to'): raise fail()
            first, last = today - timedelta(days=int(period[:-1]) - 1), today
        end = last + timedelta(days=1)
        return first, end, int(datetime.combine(first, day_time.min, SHANGHAI).timestamp()), int(datetime.combine(end, day_time.min, SHANGHAI).timestamp())

    def _query(self, params, user=None, *, overview=False, include_time=True):
        common = {'range', 'date_from', 'date_to', 'product', 'category'}
        if set(params) - (common if overview else common | {'offset', 'limit', 'status', 'q', 'week', 'view', 'priority', 'assignee_id'}): raise fail()
        view = 'all' if overview else params.get('view', 'all')
        if view not in ('all', 'mine', 'assigned', 'archived', 'withdrawn'): raise fail()
        clauses, values = ['withdrawn=?'], [int(view == 'withdrawn')]
        if view == 'withdrawn':
            if user['role'] != 'admin': clauses.append('owner_id=?'); values.append(user['id'])
        else: clauses.append('archived=?'); values.append(int(view == 'archived'))
        if view == 'mine': clauses.append('owner_id=?'); values.append(user['id'])
        if view == 'assigned': clauses.append('assignee_id=?'); values.append(user['id'])
        if params.get('product'):
            clauses.append('product=?'); values.append(text(params['product'], 80))
        first, end, lower, upper = self._window(params)
        if include_time and lower is not None:
            clauses.extend(['created_at>=?', 'created_at<?']); values.extend((lower, upper))
        for key, choices in [('status', STATUSES), ('category', CATEGORIES)]:
            value = params.get(key)
            if value:
                if value not in choices: raise fail()
                clauses.append(key + '=?'); values.append(value)
        if params.get('q'):
            q = text(params['q'], 64).replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_')
            clauses.append("(title LIKE ? ESCAPE '\\' OR summary LIKE ? ESCAPE '\\' OR product LIKE ? ESCAPE '\\')")
            values.extend(['%' + q + '%'] * 3)
        if params.get('week'):
            _, _, start, end = week_bounds(params['week'])
            clauses.extend(['created_at>=?', 'created_at<?']); values.extend((start, end))
        if params.get('priority'):
            if params['priority'] == 'high': clauses.extend(["priority IN ('P0','P1')", "status!='resolved'"])
            elif params['priority'] in PRIORITIES: clauses.append('priority=?'); values.append(params['priority'])
            else: raise fail()
        if params.get('assignee_id'):
            if params['assignee_id'] == 'unassigned': clauses.extend(['assignee_id IS NULL', "status!='resolved'"])
            else: clauses.append('assignee_id=?'); values.append(self._ident(params['assignee_id']))
        return (' WHERE ' + ' AND '.join(clauses) if clauses else ''), values

    def _assignee(self, ident, db=None):
        if ident is None: return None
        ident = self._ident(ident)
        if db is not None:
            row = db.execute('SELECT id,username,display_name FROM account_users WHERE id=? AND active=1', (ident,)).fetchone()
            if row is None: raise fail('invalid_request', '请选择有效的活跃负责人')
            return dict(row)
        with self.accounts._db() as db:
            row = db.execute('SELECT id,username,display_name FROM account_users WHERE id=? AND active=1', (ident,)).fetchone()
            if row is None: raise fail('invalid_request', '请选择有效的活跃负责人')
            return dict(row)

    def assignees(self, token):
        with self.accounts._db() as db:
            self.accounts._session(db, token)
            return {'items': [dict(row) for row in db.execute('SELECT id,username,display_name FROM account_users WHERE active=1 ORDER BY username LIMIT 100')]}

    def create(self, token, body):
        allowed = {'client_id', 'title', 'summary', 'category', 'product', 'source', 'raw_text', 'source_name', 'priority', 'assignee_id'}
        if not isinstance(body, dict) or set(body) - allowed: raise fail()
        client = body.get('client_id')
        if not isinstance(client, str) or not re.fullmatch(r'[A-Za-z0-9_-]{16,80}', client): raise fail()
        title, summary = text(body.get('title'), 120), text(body.get('summary'), 1200)
        product = text(body.get('product', ''), 80, empty=True)
        source = body.get('source', 'manual')
        category = body.get('category', 'auto')
        if source not in SOURCES or category not in (*CATEGORIES, 'auto'): raise fail()
        raw = body.get('raw_text', '')
        if not isinstance(raw, str): raise fail()
        try: raw_bytes = len(raw.encode('utf-8'))
        except UnicodeError: raise fail() from None
        if raw_bytes > RAW_LIMIT or any(ord(c) < 32 and c not in '\n\r\t' or ord(c) == 127 for c in raw):
            raise fail('invalid_request', '原始记录须为不超过 256KiB 的 UTF-8 纯文本')
        name = text(body.get('source_name', ''), 128, empty=True)
        if any(c in name for c in '/\\\n\r\t'): raise fail()
        if source == 'chat_import' and (not raw or not re.search(r'\.(txt|md|csv|json)\Z', name, re.I)):
            raise fail('invalid_request', '聊天导入仅接受已明确选择的 TXT/MD/CSV/JSON 文本')
        classification = 'rules' if category == 'auto' else 'manual'
        category = category_for(title, summary, product) if category == 'auto' else category
        payload = dict(title=title, summary=summary, category=category, classification=classification,
                       product=product, source=source, raw_text=raw, source_name=name)
        digest = hashlib.sha256(json.dumps(payload, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
        priority = body.get('priority', 'P2')
        if priority not in PRIORITIES: raise fail()
        assignee_id = body.get('assignee_id')
        if assignee_id is not None: self._ident(assignee_id)
        if priority != 'P2' or assignee_id is not None:
            digest = hashlib.sha256((digest + json.dumps({'priority': priority, 'assignee_id': assignee_id}, sort_keys=True)).encode()).hexdigest()
        with self._user(token, with_db=True) as (user, account_db), self._db(write=True) as db:
            old = db.execute('SELECT ' + PUBLIC_COLUMNS + ',payload_hash FROM feedback_issues WHERE owner_id=? AND client_id=?', (user['id'], client)).fetchone()
            if old:
                if old['payload_hash'] != digest: raise fail('conflict', '同一提交标识不能重复用于不同内容', 409)
                return dict(issue=self._dto(old, user), created=False)
            assignee = self._assignee(assignee_id, account_db)
            total, raw_total = db.execute('SELECT COUNT(*),COALESCE(SUM(raw_bytes),0) FROM feedback_issues').fetchone()
            if total >= 20000 or raw_total + raw_bytes > 256 * 1024 * 1024:
                raise fail('capacity_reached', '团队反馈存储额度已达上限，请联系管理员', 409)
            now = int(self.clock())
            if db.execute('SELECT COUNT(*) FROM feedback_issues WHERE owner_id=? AND created_at>=?', (user['id'], now - 86400)).fetchone()[0] >= 100:
                raise fail('rate_limited', '今日提交数量已达上限', 429)
            ident = uuid.uuid4().hex
            db.execute('''INSERT INTO feedback_issues(id,client_id,payload_hash,owner_id,owner_username,owner_display_name,title,summary,
                category,product,source,status,classification,raw_text,source_name,raw_bytes,created_at,updated_at,
                priority,assignee_id,assignee_username,assignee_display_name) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)''',
                (ident, client, digest, user['id'], user['username'], user['display_name'], title, summary,
                 category, product, source, 'new', classification, raw, name, raw_bytes, now, now,
                 priority, assignee['id'] if assignee else None, assignee['username'] if assignee else None, assignee['display_name'] if assignee else None))
            row = db.execute('SELECT ' + PUBLIC_COLUMNS + ' FROM feedback_issues WHERE id=?', (ident,)).fetchone()
            return dict(issue=self._dto(row, user), created=True)

    def issues(self, token, params):
        offset, limit = self._pagination(params)
        with self._user(token) as user, self._db() as db:
            where, values = self._query(params, user)
            total = db.execute('SELECT COUNT(*) FROM feedback_issues' + where, values).fetchone()[0]
            rows = db.execute('SELECT ' + PUBLIC_COLUMNS + ' FROM feedback_issues' + where + ' ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?', [*values, limit, offset])
            return dict(items=[self._dto(row, user) for row in rows], total=total, offset=offset, limit=limit)

    def issue(self, token, ident, *, raw=False):
        ident = self._ident(ident)
        with self._user(token) as user, self._db() as db:
            row = db.execute('SELECT ' + PUBLIC_COLUMNS + ' FROM feedback_issues WHERE id=?', (ident,)).fetchone()
            if row is None: raise fail('not_found', '反馈不存在', 404)
            self._visible(row, user)
            if not raw: return dict(issue=self._dto(row, user))
            if row['owner_id'] != user['id'] and user['role'] != 'admin': raise fail('forbidden', '仅提交者和管理员可查看原始记录', 403)
            private = db.execute('SELECT raw_text,source_name,raw_bytes FROM feedback_issues WHERE id=?', (ident,)).fetchone()
            return dict(id=ident, source=row['source'], **dict(private))

    def set_status(self, token, ident, status):
        ident = self._ident(ident)
        if status not in STATUSES: raise fail()
        with self._user(token) as user, self._db(write=True) as db:
            row = db.execute('SELECT ' + PUBLIC_COLUMNS + ' FROM feedback_issues WHERE id=?', (ident,)).fetchone()
            if row is None: raise fail('not_found', '反馈不存在', 404)
            self._visible(row, user)
            self._active(row)
            if row['owner_id'] != user['id'] and user['role'] != 'admin' and row['assignee_id'] != user['id']: raise fail('forbidden', '仅提交者、管理员和负责人可修改状态', 403)
            if row['status'] != status:
                now = int(self.clock())
                db.execute('INSERT INTO feedback_events(issue_id,actor_id,old_status,new_status,created_at) VALUES (?,?,?,?,?)', (ident, user['id'], row['status'], status, now))
                db.execute('UPDATE feedback_issues SET status=?,updated_at=?,resolved_at=? WHERE id=?', (status, now, now if status == 'resolved' else None, ident))
            return dict(issue=self._dto(db.execute('SELECT ' + PUBLIC_COLUMNS + ' FROM feedback_issues WHERE id=?', (ident,)).fetchone(), user))

    @staticmethod
    def _counts(db, where='', values=()):
        result = dict(total=0, new=0, in_progress=0, resolved=0)
        for status, count in db.execute('SELECT status,COUNT(*) FROM feedback_issues' + where + ' GROUP BY status', values):
            result[status] = count; result['total'] += count
        return result

    def overview(self, token, params=None):
        params = params or {}
        with self._user(token) as user, self._db() as db:
            where, values = self._query(params, user, overview=True)
            latest = db.execute('SELECT id FROM feedback_reports ORDER BY week_start DESC LIMIT 1').fetchone()
            counts = self._counts(db, where, values)
            counts['unassigned'] = db.execute('SELECT COUNT(*) FROM feedback_issues' + where + " AND assignee_id IS NULL AND status!='resolved'", values).fetchone()[0]
            counts['high_priority_open'] = db.execute('SELECT COUNT(*) FROM feedback_issues' + where + " AND priority IN ('P0','P1') AND status!='resolved'", values).fetchone()[0]
            owners = []
            for row in db.execute('SELECT assignee_id,assignee_username,assignee_display_name,COUNT(*) AS n FROM feedback_issues' + where + ' GROUP BY assignee_id,assignee_username,assignee_display_name ORDER BY n DESC,assignee_id', values):
                owners.append(dict(assignee=dict(id=row[0], username=row[1], display_name=row[2]) if row[0] else None, count=row[3]))
            first, end, lower, upper = self._window(params)
            base, base_values = self._query(params, user, overview=True, include_time=False)
            if first is None:
                earliest = db.execute('SELECT MIN(created_at) FROM feedback_issues' + base, base_values).fetchone()[0]
                first = datetime.fromtimestamp(earliest, SHANGHAI).date() if earliest is not None else datetime.fromtimestamp(self.clock(), SHANGHAI).date()
                end = datetime.fromtimestamp(self.clock(), SHANGHAI).date() + timedelta(days=1)
                lower = int(datetime.combine(first, day_time.min, SHANGHAI).timestamp())
                upper = int(datetime.combine(end, day_time.min, SHANGHAI).timestamp())
            span = (end - first).days
            bucket = 'day' if span <= 90 else 'week' if span <= 730 else 'month' if span <= 3660 else 'year'
            def key(day):
                if bucket == 'week': return day - timedelta(days=day.weekday())
                if bucket == 'month': return day.replace(day=1)
                if bucket == 'year': return day.replace(month=1, day=1)
                return day
            points = {}
            day = first
            while day < end:
                label = key(day).isoformat()
                points.setdefault(label, dict(date=label, count=0, resolved=0))
                day += timedelta(days=1)
            for field, target in [('created_at', 'count'), ('resolved_at', 'resolved')]:
                sql = 'SELECT date(' + field + ", 'unixepoch', '+8 hours'),COUNT(*) FROM feedback_issues" + base
                sql += ' AND ' + field + '>=? AND ' + field + '<? GROUP BY 1'
                for label, count in db.execute(sql, [*base_values, lower, upper]):
                    item = points.get(key(date.fromisoformat(label)).isoformat())
                    if item is not None: item[target] += count
            return dict(enabled=True, schema_version=3, current_user={key: bool(user[key]) if key == 'active' else user[key] for key in ('id', 'username', 'display_name', 'role', 'active')}, counts=counts,
                categories=[dict(category=key, count=count) for key, count in db.execute('SELECT category,COUNT(*) FROM feedback_issues' + where + ' GROUP BY category ORDER BY COUNT(*) DESC,category', values)],
                products=[dict(product=key, count=count) for key, count in db.execute('SELECT product,COUNT(*) FROM feedback_issues' + where + ' GROUP BY product ORDER BY COUNT(*) DESC,product LIMIT 20', values)],
                priorities=[dict(priority=key, count=count) for key, count in db.execute('SELECT priority,COUNT(*) FROM feedback_issues' + where + ' GROUP BY priority ORDER BY priority', values)],
                assignees=owners, trend=[points[key] for key in sorted(points)], trend_bucket=bucket,
                resolution_unknown_count=db.execute('SELECT COUNT(*) FROM feedback_issues' + where + " AND status='resolved' AND resolved_at IS NULL", values).fetchone()[0],
                latest_weekly_report_id=latest[0] if latest else None)

    def manage(self, token, ident, body):
        ident = self._ident(ident)
        if not isinstance(body, dict) or not body or set(body) - {'priority', 'assignee_id', 'archived'}: raise fail()
        if 'priority' in body and body['priority'] not in PRIORITIES: raise fail()
        if 'archived' in body and type(body['archived']) is not bool: raise fail()
        with self._user(token, with_db=True) as (user, account_db), self._db(write=True) as db:
            self._active(self._private_issue(db, user, ident))
            assigned = self._assignee(body['assignee_id'], account_db) if 'assignee_id' in body else None
            changes, values = [], []
            for field in ('priority', 'archived'):
                if field in body: changes.append(field + '=?'); values.append(int(body[field]) if field == 'archived' else body[field])
            if 'assignee_id' in body:
                changes.extend(['assignee_id=?', 'assignee_username=?', 'assignee_display_name=?'])
                values.extend([assigned['id'], assigned['username'], assigned['display_name']] if assigned else [None, None, None])
            changes.append('updated_at=?'); values.extend([int(self.clock()), ident])
            db.execute('UPDATE feedback_issues SET ' + ','.join(changes) + ' WHERE id=?', values)
            return {'issue': self._dto(db.execute('SELECT ' + PUBLIC_COLUMNS + ' FROM feedback_issues WHERE id=?', (ident,)).fetchone(), user)}

    @staticmethod
    def _private_issue(db, user, ident):
        row = db.execute('SELECT owner_id,withdrawn FROM feedback_issues WHERE id=?', (ident,)).fetchone()
        if row is None: raise fail('not_found', '反馈不存在', 404)
        Feedback._visible(row, user)
        if row['owner_id'] != user['id'] and user['role'] != 'admin': raise fail('forbidden', '仅提交者和管理员可访问私有材料或管理反馈', 403)

        return row

    @staticmethod
    def _visible(row, user):
        if row['withdrawn'] and row['owner_id'] != user['id'] and user['role'] != 'admin':
            raise fail('not_found', 'Issue not found', 404)

    @staticmethod
    def _active(row):
        if row['withdrawn']: raise fail('issue_withdrawn', 'Restore feedback before making changes', 409)

    def withdraw(self, token, ident, body):
        ident = self._ident(ident)
        if not isinstance(body, dict) or set(body) != {'withdrawn'} or type(body['withdrawn']) is not bool: raise fail()
        with self._user(token) as user, self._db(write=True) as db:
            row = self._private_issue(db, user, ident)
            if bool(row['withdrawn']) != body['withdrawn']:
                now = int(self.clock())
                db.execute('UPDATE feedback_issues SET withdrawn=?,withdrawn_at=?,updated_at=? WHERE id=?', (int(body['withdrawn']), now if body['withdrawn'] else None, now, ident))
            return {'issue': self._dto(db.execute('SELECT ' + PUBLIC_COLUMNS + ' FROM feedback_issues WHERE id=?', (ident,)).fetchone(), user)}

    @staticmethod
    def _attachment(row):
        return dict(id=row['id'], mime=row['mime'], bytes=row['byte_count'], width=row['width'],
                    height=row['height'], created_at=row['created_at'], position=row['position'])

    def attachments(self, token, ident):
        ident = self._ident(ident)
        with self._user(token) as user, self._db() as db:
            self._private_issue(db, user, ident)
            return {'items': [self._attachment(row) for row in db.execute('SELECT id,mime,byte_count,width,height,created_at,position FROM feedback_attachments WHERE issue_id=? ORDER BY position,id', (ident,))]}

    def upload_attachment(self, token, ident, client_id, data, mime):
        from data_gateway.feedback_images import validate_image, IMAGE_LIMIT
        ident = self._ident(ident)
        if not isinstance(client_id, str) or not re.fullmatch(r'[A-Za-z0-9_-]{16,80}', client_id): raise fail()
        if not isinstance(data, bytes): raise fail()
        if len(data) > IMAGE_LIMIT: raise fail('image_too_large', '截图不能超过 5MiB', 413)
        if mime not in ('image/png', 'image/jpeg', 'image/webp'): raise fail('invalid_attachment', '仅支持 PNG/JPEG/WebP', 415)
        hashing = hashlib.sha256(data); hashing.update(mime.encode('ascii')); digest = hashing.hexdigest()
        with self._user(token) as user, self._db() as db:
            self._active(self._private_issue(db, user, ident))
            existing = db.execute('SELECT id,mime,byte_count,width,height,created_at,position,payload_hash FROM feedback_attachments WHERE issue_id=? AND client_id=?', (ident, client_id)).fetchone()
            if existing:
                if existing['payload_hash'] != digest: raise fail('conflict', '附件提交标识已用于不同内容', 409)
                return dict(attachment=self._attachment(existing), created=False)
        dimensions = validate_image(data, mime)
        with self._user(token) as user, self._db(write=True) as db:
            self._active(self._private_issue(db, user, ident))
            existing = db.execute('SELECT id,mime,byte_count,width,height,created_at,position,payload_hash FROM feedback_attachments WHERE issue_id=? AND client_id=?', (ident, client_id)).fetchone()
            if existing:
                if existing['payload_hash'] != digest: raise fail('conflict', '附件提交标识已用于不同内容', 409)
                return dict(attachment=self._attachment(existing), created=False)
            count, total, position = db.execute('SELECT COUNT(*),COALESCE(SUM(byte_count),0),COALESCE(MAX(position),-1)+1 FROM feedback_attachments WHERE issue_id=?', (ident,)).fetchone()
            global_total = db.execute('SELECT COALESCE(SUM(byte_count),0) FROM feedback_attachments').fetchone()[0]
            if count >= 10 or total + len(data) > 50 * 1024 * 1024 or global_total + len(data) > 256 * 1024 * 1024:
                raise fail('capacity_reached', '截图数量或存储额度已达上限', 409)
            aid = uuid.uuid4().hex
            db.execute('INSERT INTO feedback_attachments VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
                (aid, ident, client_id, digest, mime, len(data), dimensions['width'], dimensions['height'], int(self.clock()), position, user['id'], data))
            row = db.execute('SELECT id,mime,byte_count,width,height,created_at,position FROM feedback_attachments WHERE id=?', (aid,)).fetchone()
            return dict(attachment=self._attachment(row), created=True)

    def attachment(self, token, ident, aid):
        ident, aid = self._ident(ident), self._ident(aid)
        with self._user(token) as user, self._db() as db:
            self._private_issue(db, user, ident)
            row = db.execute('SELECT mime,blob FROM feedback_attachments WHERE id=? AND issue_id=?', (aid, ident)).fetchone()
            if row is None: raise fail('not_found', '截图不存在', 404)
            return dict(mime=row['mime'], data=bytes(row['blob']))

    @staticmethod
    def _meta(row):
        return {**{key: row[key] for key in ('id', 'week_start', 'week_end', 'generated_at', 'issue_count')}, 'method': 'rules-v1', 'model_status': 'not_enabled'}

    def reports(self, token, params):
        if set(params) - {'offset', 'limit'}: raise fail()
        offset, limit = self._pagination(params)
        with self._user(token), self._db() as db:
            items = []
            for row in db.execute('SELECT id,week_start,week_end,generated_at,issue_count FROM feedback_reports ORDER BY week_start DESC LIMIT ? OFFSET ?', (limit, offset)):
                item = self._meta(row)
                _, _, lower, upper = week_bounds(row['week_start'])
                if db.execute('SELECT 1 FROM feedback_issues WHERE withdrawn=1 AND created_at>=? AND created_at<? LIMIT 1', (lower, upper)).fetchone():
                    item.update(issue_count=db.execute('SELECT COUNT(*) FROM feedback_issues WHERE withdrawn=0 AND created_at>=? AND created_at<?', (lower, upper)).fetchone()[0], filtered_withdrawn=True, projection='current_visible')
                ai = self._ai_read(row["id"])
                if ai is not None: item["ai_status"] = "failed" if ai.get("_invalid") else "stale" if item.get("filtered_withdrawn") else self._ai_visible(db, ai)["status"]
                items.append(item)
            return dict(items=items, total=db.execute('SELECT COUNT(*) FROM feedback_reports').fetchone()[0], offset=offset, limit=limit)

    def report(self, token, ident):
        if not isinstance(ident, str) or not re.fullmatch(r'week_\d{4}-\d{2}-\d{2}', ident): raise fail()
        with self._user(token), self._db() as db:
            row = db.execute('SELECT report_json FROM feedback_reports WHERE id=?', (ident,)).fetchone()
            if row is None: raise fail('not_found', '周报尚未生成', 404)
            report = json.loads(row[0])
            _, _, lower, upper = week_bounds(report['week_start'])
            if db.execute('SELECT 1 FROM feedback_issues WHERE withdrawn=1 AND created_at>=? AND created_at<? LIMIT 1', (lower, upper)).fetchone():
                report = self._build_report(db, report['week_start'], report['week_end'], report['generated_at'])
                report.update(filtered_withdrawn=True, projection='current_visible')
            ai = self._ai_read(ident)
            if ai is not None:
                ai = self._ai_empty('failed',report['source_issue_count'],0) if ai.get('_invalid') else self._ai_visible(db, ai)
                if report.get('filtered_withdrawn') or not set(ai['source_issue_ids']) <= set(report['source_issue_ids']):
                    ai = self._ai_empty('stale', report['source_issue_count'], ai['generated_at'])
                report['ai'] = ai
            return {'report': report}

    def _build_report(self, db, start, end, generated_at):
        _, _, lower, upper = week_bounds(start)
        where, bounds = ' WHERE withdrawn=0 AND created_at>=? AND created_at<?', (lower, upper)
        counts = self._counts(db, where, bounds)
        categories = [dict(category=key, count=count) for key, count in db.execute('SELECT category,COUNT(*) FROM feedback_issues' + where + ' GROUP BY category ORDER BY COUNT(*) DESC,category', bounds)]
        products = [dict(product=key, count=count) for key, count in db.execute('SELECT product,COUNT(*) FROM feedback_issues' + where + ' GROUP BY product ORDER BY COUNT(*) DESC,product LIMIT 20', bounds)]
        groups = {}; sources = []
        for row in db.execute('SELECT ' + WEEK_COLUMNS + ' FROM feedback_issues' + where + ' ORDER BY created_at,id', bounds):
            if len(sources) < 200: sources.append(row['id'])
            key = (row['category'], row['product'], re.sub(r'\s+', '', row['title']).casefold())
            item = groups.setdefault(key, dict(title=row['title'], summary=row['summary'][:200], category=row['category'], product=row['product'], count=0, source_issue_ids=[]))
            item['count'] += 1
            if len(item['source_issue_ids']) < 10: item['source_issue_ids'].append(row['id'])
        questions = sorted(groups.values(), key=lambda item: (-item['count'], item['title'], item['product']))[:10]
        summary = f'{start} 至 {end}（上海时区，结束日期不含）：收到 {counts["total"]} 条反馈。规则统计汇总。\n'
        summary += '\n'.join(f'- {item["category"]} / {item["product"] or "未指定产品"}：{item["title"]}（{item["count"]}条）\n  {item["summary"]}' for item in questions)
        report = dict(id='week_' + start, week_start=start, week_end=end, generated_at=generated_at, issue_count=counts['total'], method='rules-v1', model_status='not_enabled',
            counts=counts, categories=categories, products=products, questions=questions, summary_text=summary,
            source_issue_ids=sources, source_issue_count=counts['total'], source_ids_truncated=counts['total'] > len(sources),
            questions_truncated=len(groups) > len(questions), question_group_count=len(groups))
        return report

    def generate_week(self, start=None):
        """Server timer entry. Explicit public projection; raw/filenames never selected."""
        start, end, lower, upper = week_bounds(start or previous_week(self.clock()))
        if upper > self.clock(): raise fail('invalid_request', '只能生成已经结束的完整周报')
        ident = 'week_' + start
        with self._db(write=True) as db:
            existing = db.execute('SELECT report_json FROM feedback_reports WHERE id=?', (ident,)).fetchone()
            if existing: return json.loads(existing[0])
            report = self._build_report(db, start, end, int(self.clock()))
            encoded = json.dumps(report, ensure_ascii=False, separators=(',', ':'))
            if len(encoded.encode()) > PUBLIC_LIMIT: raise fail('service_unavailable', '周报展示数据超过安全限额', 503)
            db.execute('INSERT INTO feedback_reports VALUES (?,?,?,?,?,?)', (ident, start, end, report['generated_at'], report['issue_count'], encoded))
        if self.weekly_ai is not None and start == previous_week(self.clock()):
            try: self.enrich_week(start)
            except (AccountError, OSError, sqlite3.Error, ValueError): pass
        return report

    def generate_due_weeks(self):
        """Bounded catch-up after timer/server downtime; existing reports remain immutable."""
        last = date.fromisoformat(previous_week(self.clock()))
        with self._db() as db:
            earliest = db.execute('SELECT MIN(created_at) FROM feedback_issues').fetchone()[0]
            first_report = db.execute('SELECT MIN(week_start) FROM feedback_reports').fetchone()[0]
            dates = [last]
            if earliest is not None:
                day = datetime.fromtimestamp(earliest, SHANGHAI).date()
                dates.append(day - timedelta(days=day.weekday()))
            if first_report: dates.append(date.fromisoformat(first_report))
            current = min(dates)
            existing = {row[0] for row in db.execute('SELECT week_start FROM feedback_reports')}
        due = []
        while current <= last:
            if current.isoformat() not in existing: due.append(current.isoformat())
            current += timedelta(days=7)
        reports = [self.generate_week(value) for value in due[:52]]
        return dict(generated_ids=[report['id'] for report in reports], pending_weeks=max(0, len(due) - 52), method='rules-v1', model_status='not_enabled')


    @contextmanager
    def _ai_db(self):
        path = self.ai_database
        if path == self.database or path == self.accounts.database or path.is_symlink():
            raise ValueError('Weekly AI requires a separate ordinary SQLite file')
        path.parent.mkdir(parents=True, exist_ok=True)
        db = sqlite3.connect(path, timeout=10)
        os.chmod(path, 0o600)
        try:
            tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")}
            if tables - {'weekly_ai'}: raise ValueError('Dedicated weekly AI database required')
            db.execute('CREATE TABLE IF NOT EXISTS weekly_ai (report_id TEXT PRIMARY KEY, value_json TEXT NOT NULL)')
            db.commit()
            db.row_factory = sqlite3.Row
            yield db
        finally:
            db.close()

    @staticmethod
    def _ai_empty(status, total, generated_at):
        return dict(status=status, method='model-v1', generated_at=generated_at, profile=None,
            coverage=dict(total_issue_count=total, included_issue_count=0, truncated=total>0),
            source_issue_ids=[], summary=None)

    def _ai_read(self, ident):
        # GET never creates a database, claims work or calls a provider.
        if not self.ai_database.exists(): return None
        if self.ai_database.is_symlink(): return None
        try:
            with closing(sqlite3.connect(self.ai_database.as_uri()+'?mode=ro',uri=True,timeout=2)) as db:
                row=db.execute('SELECT value_json FROM weekly_ai WHERE report_id=?',(ident,)).fetchone()
                if row is None: return None
                try: return self._ai_validate(json.loads(row[0]))
                except (ValueError,TypeError,KeyError,AccountError,RecursionError): return {'_invalid':True}
        except (OSError,sqlite3.Error,ValueError):
            return None

    @staticmethod
    def _ai_validate(value):
        if not isinstance(value,dict) or set(value)!={'status','method','generated_at','profile','coverage','source_issue_ids','summary'}: raise ValueError()
        if value['status'] not in ('ready','pending','failed','not_enabled','empty','stale') or value['method']!='model-v1': raise ValueError()
        if type(value['generated_at']) is not int or value['generated_at']<0: raise ValueError()
        ids=value['source_issue_ids']; coverage=value['coverage']
        if (not isinstance(ids,list) or len(ids)>50 or any(not isinstance(i,str) or not re.fullmatch('[a-f0-9]{32}',i) for i in ids)
                or len(set(ids))!=len(ids)): raise ValueError()
        if not isinstance(coverage,dict) or set(coverage)!={'total_issue_count','included_issue_count','truncated'}: raise ValueError()
        total,included=coverage['total_issue_count'],coverage['included_issue_count']
        if type(total) is not int or type(included) is not int or not 0<=included<=total or included!=len(ids): raise ValueError()
        if type(coverage['truncated']) is not bool or coverage['truncated']!=(included<total): raise ValueError()
        profile=value['profile']
        if profile is not None:
            if not isinstance(profile,dict) or set(profile)!={'id','label','model','vision'}: raise ValueError()
            if not isinstance(profile['id'],str) or not re.fullmatch('[A-Za-z0-9][A-Za-z0-9_-]{0,63}',profile['id']) or type(profile['vision']) is not bool: raise ValueError()
            text(profile['label'],80); text(profile['model'],120)
        summary=value['summary']
        if value['status']!='ready':
            if summary is not None: raise ValueError()
            return value
        if profile is None or not isinstance(summary,dict) or set(summary)!={'overview','highlights','recommendations'}: raise ValueError()
        text(summary['overview'],1200)
        for key in ('highlights','recommendations'):
            items=summary[key]
            if not isinstance(items,list) or len(items)>5: raise ValueError()
            for item in items:
                if not isinstance(item,dict) or set(item)!={'text','source_issue_ids'}: raise ValueError()
                text(item['text'],600)
                refs=item['source_issue_ids']
                if (not isinstance(refs,list) or not 1<=len(refs)<=10 or any(not isinstance(i,str) for i in refs)
                        or len(set(refs))!=len(refs) or not set(refs)<=set(ids)): raise ValueError()
        return value

    def _ai_visible(self, db, ai):
        ids = ai['source_issue_ids']
        if ids:
            placeholders = ','.join('?' for _ in ids)
            visible = {row[0] for row in db.execute('SELECT id FROM feedback_issues WHERE withdrawn=0 AND id IN ('+placeholders+')',ids)}
            if visible != set(ids):
                return self._ai_empty('stale',ai['coverage']['total_issue_count'],ai['generated_at'])
        return ai

    def enrich_week(self, start):
        """Privileged server operator/timer only. One persistent paid attempt per week."""
        start,end,lower,upper=week_bounds(start)
        if upper>self.clock(): raise fail()
        ident='week_'+start
        with self._db() as db:
            stored=db.execute('SELECT report_json FROM feedback_reports WHERE id=?',(ident,)).fetchone()
            if stored is None: raise fail('not_found','Rules report must exist first',404)
            report=json.loads(stored[0])
            has_withdrawn = bool(db.execute('SELECT 1 FROM feedback_issues WHERE withdrawn=1 AND created_at>=? AND created_at<? LIMIT 1',(lower,upper)).fetchone())
            if has_withdrawn:
                report=self._build_report(db,start,end,report['generated_at'])
            allowed=set(report['source_issue_ids'])
            sources=[]
            for row in db.execute('SELECT id,title,summary,category,product FROM feedback_issues WHERE withdrawn=0 AND created_at>=? AND created_at<? ORDER BY created_at,id',(lower,upper)):
                if row['id'] not in allowed: continue
                candidate=dict(row)
                if len(sources)>=50 or len(json.dumps(sources+[candidate],ensure_ascii=False).encode('utf-8'))>30720: break
                sources.append(candidate)
        total=report['source_issue_count']
        base=self._ai_empty('pending',total,int(self.clock()))
        base['source_issue_ids']=[row['id'] for row in sources]
        base['coverage'].update(included_issue_count=len(sources),truncated=len(sources)<total)
        payload=dict(week_start=start,week_end=end,counts=report['counts'],coverage=base['coverage'],sources=sources)
        profile=None
        if has_withdrawn:
            base=self._ai_empty('stale',total,int(self.clock()))
        elif not sources:
            base=self._ai_empty('empty',total,int(self.clock()))
        else:
            try:
                if self.weekly_ai is None: raise fail('ai_unavailable')
                profile=self.weekly_ai.weekly_profile()
            except AccountError:
                base=self._ai_empty('not_enabled',total,int(self.clock()))
        # Commit the unique claim BEFORE networking, never hold a SQLite lock while waiting.
        with self._ai_db() as db:
            db.execute('BEGIN IMMEDIATE')
            row=db.execute('SELECT value_json FROM weekly_ai WHERE report_id=?',(ident,)).fetchone()
            if row:
                existing=json.loads(row[0])
                if existing['status'] not in ('not_enabled',): return existing
                db.execute('DELETE FROM weekly_ai WHERE report_id=?',(ident,))
            db.execute('INSERT INTO weekly_ai VALUES (?,?)',(ident,json.dumps(base,ensure_ascii=False)))
            db.commit()
        if base['status']!='pending': return base
        try:
            summary=self.weekly_ai.weekly_summary(payload,profile)
            base.update(status='ready',summary=summary,profile=self.weekly_ai.public(profile),generated_at=int(self.clock()))
            self._ai_validate(base)
            with self._db() as db:
                if db.execute('SELECT 1 FROM feedback_issues WHERE withdrawn=1 AND created_at>=? AND created_at<? LIMIT 1',(lower,upper)).fetchone():
                    total=db.execute('SELECT COUNT(*) FROM feedback_issues WHERE withdrawn=0 AND created_at>=? AND created_at<?',(lower,upper)).fetchone()[0]
                    base=self._ai_empty('stale',total,int(self.clock()))
        except Exception:
            # Deliberately no retry, exception body, raw content or provider-error logging.
            base.update(status='failed',summary=None,profile=None)
        with self._ai_db() as db:
            db.execute('UPDATE weekly_ai SET value_json=? WHERE report_id=?',(json.dumps(base,ensure_ascii=False),ident))
            db.commit()
        return base
