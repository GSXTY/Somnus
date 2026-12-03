"""Native-only team feedback bridge. Personal account credentials stay in the host."""
import base64
import json
import re
import socket
import ssl
from datetime import date
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import HTTPSHandler, ProxyHandler, Request as UrlRequest

import anyio
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, Response

from server.business_connection import NoRedirect, SESSION, certificate, endpoint

BODY_LIMIT = 512 * 1024
RESPONSE_LIMIT = 128 * 1024
RAW_RESPONSE_LIMIT = 1024 * 1024
IMAGE_LIMIT = 5 * 1024 * 1024
AI_BODY_LIMIT = 12 * 1024 * 1024
AI_IMAGE_LIMIT = 2 * 1024 * 1024
AI_PROFILE_ID = re.compile(r'[A-Za-z0-9][A-Za-z0-9_-]{0,63}\Z')
AI_ERRORS = {'ai_unavailable':503, 'ai_busy':429, 'vision_not_supported':400,
             'ai_timeout':504, 'ai_provider_failed':502, 'invalid_ai_response':502}
IMAGE_TYPES = ('image/png', 'image/jpeg', 'image/webp')
IDENT = re.compile(r'[a-f0-9]{32}\Z')
CLIENT_ID = re.compile(r'[A-Za-z0-9_-]{16,80}\Z')
CATEGORIES = ('product', 'bug', 'service', 'feature', 'other')
STATUSES = ('new', 'in_progress', 'resolved')
SOURCES = ('manual', 'chat_import')
PRIORITIES = ('P0', 'P1', 'P2', 'P3')
MESSAGES = {
    'ai_unavailable': 'Feedback AI is unavailable. You can still write feedback manually.',
    'ai_busy': 'Feedback AI is busy. Please try again shortly.',
    'vision_not_supported': 'The selected AI model does not support images.',
    'ai_timeout': 'Feedback AI timed out. Please try again.',
    'ai_provider_failed': 'Feedback AI could not complete the draft. Please try again.',
    'invalid_ai_response': 'Feedback AI returned an invalid draft. Please try again.',
    'issue_withdrawn': 'This feedback is withdrawn. Restore it before making changes.',
    'feature_upgrade_required': '服务器尚未启用团队反馈，请联系管理员升级。',
    'session_expired': '登录已失效，请重新登录。',
    'desktop_login_required': '请先登录 Somnus。',
    'desktop_required': '请在本机 Somnus 桌面中使用团队反馈。',
    'forbidden': '你没有权限执行此操作。',
    'not_found': '问题或周报不存在，或无权查看。',
    'invalid_request': '提交内容或查询条件不符合要求。',
    'request_too_large': '提交内容过大，请缩短记录后再试。',
    'tls_error': '服务器证书验证失败，请检查连接设置。',
    'timeout': '服务器响应超时，请稍后重试。',
    'connection_failed': '暂时无法连接服务器，请稍后重试。',
    'invalid_feedback_response': '服务器返回的团队反馈数据不符合要求。',
    'secure_storage_unavailable': '无法读取本机加密登录凭证，请重新登录。',
    'settings_changed': '账号或服务器设置已改变，请刷新后重试。',
    'conflict': '提交内容冲突，请刷新后重试。',
    'rate_limited': '操作过于频繁，请稍后重试。',
    'capacity_reached': '团队反馈存储已达到容量上限，请联系管理员归档后重试。',
    'unsupported_image': '仅支持不超过 5MiB 的 PNG、JPEG 或 WebP 图片。',
    'response_too_large': '服务器返回的内容超过大小限制，请联系管理员。',
    'invalid_attachment': '图片格式或内容无效，仅支持有效的 PNG、JPEG 和 WebP 静态图片。',
    'image_too_large': '每张图片不得超过 5MiB。',
}


class FeedbackError(ValueError):
    def __init__(self, code, status=400):
        self.code, self.status = code, status
        super().__init__(code)


class ImagePacket:
    def __init__(self, data, content_type):
        self.data, self.content_type = data, content_type


def image_bytes(data, content_type, *, response=False):
    code = 'invalid_feedback_response' if response else 'invalid_attachment'
    status = 502 if response else 415
    if isinstance(data,bytes) and len(data)>IMAGE_LIMIT and not response:
        raise FeedbackError('image_too_large',413)
    if (not isinstance(data, bytes) or not data or len(data) > IMAGE_LIMIT or content_type not in IMAGE_TYPES):
        raise FeedbackError(code, status)
    matches = (data.startswith(b'\x89PNG\r\n\x1a\n') if content_type == 'image/png' else
               data.startswith(b'\xff\xd8\xff') if content_type == 'image/jpeg' else
               len(data) >= 12 and data[:4] == b'RIFF' and data[8:12] == b'WEBP')
    if not matches:
        raise FeedbackError(code, status)
    return data


def _identity(value):
    """Bind transport results to the exact credential/config, not /me's revision writes."""
    session = value.get('account_session') or {}
    return (value.get('url'), value.get('auth_mode'), value.get('certificate_pem'),
            session.get('url'), session.get('token_encrypted'), session.get('expires_at'),
            json.dumps(session.get('user'), sort_keys=True, separators=(',', ':')))


def _invalid_response():
    raise FeedbackError('invalid_feedback_response', 502)


def _dict(value):
    if not isinstance(value, dict):
        _invalid_response()
    return value


def _text(value, maximum, *, empty=True):
    if not isinstance(value, str) or len(value) > maximum or (not empty and not value.strip()):
        _invalid_response()
    return value


def _int(value, maximum=10**12):
    if type(value) is not int or not 0 <= value <= maximum:
        _invalid_response()
    return value


def _bool(value):
    if type(value) is not bool:
        _invalid_response()
    return value


def _enum(value, choices):
    if value not in choices:
        _invalid_response()
    return value


def _ident(value):
    if not isinstance(value, str) or not IDENT.fullmatch(value):
        _invalid_response()
    return value


def _week(value):
    if not isinstance(value, str) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}', value):
        raise ValueError
    if date.fromisoformat(value).weekday() != 0:
        raise ValueError
    return value


def _date(value):
    if not isinstance(value, str) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}', value):
        raise ValueError
    parsed=date.fromisoformat(value)
    if not 2020 <= parsed.year <= 2100:
        raise ValueError
    return value


def _report_id(value):
    if not isinstance(value, str) or not value.startswith('week_'):
        raise ValueError
    _week(value[5:])
    return value


def _list(value, limit, cleaner):
    if not isinstance(value, list) or len(value) > limit:
        _invalid_response()
    return [cleaner(item) for item in value]


def _author(value):
    value = _dict(value)
    return {'id': _ident(value.get('id')), 'username': _text(value.get('username'), 64, empty=False),
            'display_name': _text(value.get('display_name'), 80)}


def _current_user(value):
    value=_dict(value)
    return dict(_author(value), role=_enum(value.get('role'),('admin','member')),active=_bool(value.get('active')))


def _issue(value):
    value = _dict(value)
    withdrawal = {'withdrawn', 'withdrawn_at', 'can_withdraw'}
    if withdrawal & value.keys():
        if not withdrawal <= value.keys():
            _invalid_response()
        withdrawn = _bool(value['withdrawn'])
        withdrawn_at = None if value['withdrawn_at'] is None else _int(value['withdrawn_at'])
        can_withdraw = _bool(value['can_withdraw'])
        if withdrawn != (withdrawn_at is not None):
            _invalid_response()
    else:
        # A v2 server remains readable but cannot advertise withdrawal support.
        withdrawn, withdrawn_at, can_withdraw = False, None, False
    # Deliberate public projection: neither raw_text nor source_name can cross it.
    return {'id': _ident(value.get('id')), 'title': _text(value.get('title'), 120, empty=False),
            'summary': _text(value.get('summary'), 1200, empty=False),
            'category': _enum(value.get('category'), CATEGORIES), 'product': _text(value.get('product'), 80),
            'source': _enum(value.get('source'), SOURCES), 'status': _enum(value.get('status'), STATUSES),
            'author': _author(value.get('author')), 'created_at': _int(value.get('created_at')),
            'updated_at': _int(value.get('updated_at')), 'can_view_raw': _bool(value.get('can_view_raw')),
            'can_update_status': _bool(value.get('can_update_status')),
            'can_manage': _bool(value.get('can_manage')), 'priority': _enum(value.get('priority'),PRIORITIES),
            'assignee': None if value.get('assignee') is None else _author(value['assignee']),
            'archived': _bool(value.get('archived')), 'has_raw': _bool(value.get('has_raw')),
            'attachment_count': _int(value.get('attachment_count'),10),
            'resolved_at': None if value.get('resolved_at') is None else _int(value['resolved_at']),
            'classification': _enum(value.get('classification'), ('rules', 'manual')),
            'withdrawn': withdrawn, 'withdrawn_at': withdrawn_at, 'can_withdraw': can_withdraw}


def _counts(value, *, unassigned=False):
    value = _dict(value)
    return {key: _int(value.get(key)) for key in ('total', *STATUSES, *(('unassigned','high_priority_open') if unassigned else ()))}


def _attachment(value):
    value=_dict(value)
    result={'id':_ident(value.get('id')),'mime':_enum(value.get('mime'),IMAGE_TYPES),
            'bytes':_int(value.get('bytes'),IMAGE_LIMIT),'width':_int(value.get('width'),8192),
            'height':_int(value.get('height'),8192),'created_at':_int(value.get('created_at')),
            'position':_int(value.get('position'),10)}
    if not result['bytes'] or not result['width'] or not result['height'] or result['width']*result['height']>12000000:
        _invalid_response()
    return result


def _overview(value):
    if type(value.get('schema_version')) is not int or value.get('schema_version') not in (2, 3):
        raise FeedbackError('feature_upgrade_required',503)
    latest=value.get('latest_weekly_report_id')
    if latest is not None:
        try:_report_id(latest)
        except ValueError:_invalid_response()
    def priority(row):
        row=_dict(row)
        return {'priority':_enum(row.get('priority'),PRIORITIES),'count':_int(row.get('count'))}
    def assigned(row):
        row=_dict(row)
        return {'assignee':None if row.get('assignee') is None else _author(row['assignee']),'count':_int(row.get('count'))}
    def trend(row):
        row=_dict(row)
        try:day=_date(row.get('date'))
        except ValueError:_invalid_response()
        return {'date':day,'count':_int(row.get('count')),'resolved':_int(row.get('resolved'))}
    result={'enabled':_bool(value.get('enabled')),'schema_version':value['schema_version'],'current_user':_current_user(value.get('current_user')),
            'counts':_counts(value.get('counts'),unassigned=True),'categories':_groups(value.get('categories'),'category',5),
            'products':_groups(value.get('products'),'product',20),'priorities':_list(value.get('priorities'),4,priority),
            'assignees':_list(value.get('assignees'),101,assigned),'trend':_list(value.get('trend'),366,trend),
            'trend_bucket':_enum(value.get('trend_bucket'),('day','week','month','year')),'latest_weekly_report_id':latest}
    if 'resolution_unknown_count' in value:
        result['resolution_unknown_count']=_int(value['resolution_unknown_count'])
    return result


def _groups(value, key, maximum=200):
    def group(row):
        row = _dict(row)
        name = _enum(row.get(key), CATEGORIES) if key == 'category' else _text(row.get(key), 80)
        return {key: name, 'count': _int(row.get('count'))}
    return _list(value, maximum, group)


def _meta(value):
    value = _dict(value)
    try:
        ident, start, end = _report_id(value.get('id')), _week(value.get('week_start')), _week(value.get('week_end'))
        if ident != 'week_' + start or (date.fromisoformat(end) - date.fromisoformat(start)).days != 7:
            raise ValueError
    except ValueError:
        _invalid_response()
    result = {'id': ident, 'week_start': start, 'week_end': end, 'generated_at': _int(value.get('generated_at')),
            'issue_count': _int(value.get('issue_count')), 'method': _enum(value.get('method'), ('rules-v1',)),
            'model_status': _enum(value.get('model_status'), ('not_enabled',))}
    if 'projection' in value or 'filtered_withdrawn' in value:
        projection = _enum(value.get('projection'), ('snapshot', 'current_visible'))
        filtered = _bool(value.get('filtered_withdrawn'))
        if filtered != (projection == 'current_visible'):
            _invalid_response()
        result.update(projection=projection, filtered_withdrawn=filtered)
    return result


def _report(value):
    value = _dict(value)
    result = _meta(value)
    def question(row):
        row = _dict(row)
        return {'title': _text(row.get('title'), 120), 'summary': _text(row.get('summary'), 1200),
                'category': _enum(row.get('category'), CATEGORIES), 'product': _text(row.get('product'), 80),
                'count': _int(row.get('count')), 'source_issue_ids': _list(row.get('source_issue_ids'), 200, _ident)}
    result.update(counts=_counts(value.get('counts')), categories=_groups(value.get('categories'), 'category', 5),
                  products=_groups(value.get('products'), 'product'),
                  questions=_list(value.get('questions'), 200, question),
                  summary_text=_text(value.get('summary_text'), 200000),
                  source_issue_ids=_list(value.get('source_issue_ids'), 200, _ident),
                  source_issue_count=_int(value.get('source_issue_count')),
                  source_ids_truncated=_bool(value.get('source_ids_truncated')),
                  questions_truncated=_bool(value.get('questions_truncated')),
                  question_group_count=_int(value.get('question_group_count')))
    if 'ai' in value:
        result['ai'] = _weekly_ai(value['ai'], result)
    return result


def _weekly_ai_fallback(status, report):
    total = report['source_issue_count']
    return {'status':status, 'method':'model-v1', 'generated_at':0, 'profile':None,
            'source_issue_ids':[], 'coverage':{'total_issue_count':total,
                'included_issue_count':0, 'truncated':total>0}, 'summary':None}


def _weekly_ai(value, report):
    # A filtered rule projection cannot prove that an older model narrative is safe.
    if report.get('filtered_withdrawn'):
        return _weekly_ai_fallback('stale', report)
    try:
        value = _dict(value)
        status = _enum(value.get('status'), ('ready','pending','failed','not_enabled','empty','stale'))
        method = _enum(value.get('method'), ('model-v1',))
        generated = _int(value.get('generated_at'))
        profile = None if value.get('profile') is None else _ai_profile(value['profile'])
        sources = _list(value.get('source_issue_ids'),50,_ident)
        coverage = _dict(value.get('coverage'))
        total = _int(coverage.get('total_issue_count'))
        included = _int(coverage.get('included_issue_count'),50)
        truncated = _bool(coverage.get('truncated'))
        if (len(set(sources))!=len(sources) or not set(sources)<=set(report['source_issue_ids']) or
                total!=report['source_issue_count'] or included!=len(sources) or
                included>total or truncated!=(included<total)):
            _invalid_response()
        summary = value.get('summary')
        if status=='ready':
            if profile is None or not sources:
                _invalid_response()
            summary = _dict(summary)
            def evidence(item):
                item = _dict(item)
                refs = _list(item.get('source_issue_ids'),10,_ident)
                if not refs or len(set(refs))!=len(refs) or not set(refs)<=set(sources):
                    _invalid_response()
                return {'text':_text(item.get('text'),600,empty=False),'source_issue_ids':refs}
            summary = {'overview':_text(summary.get('overview'),1200,empty=False),
                       'highlights':_list(summary.get('highlights'),5,evidence),
                       'recommendations':_list(summary.get('recommendations'),5,evidence)}
        elif summary is not None:
            _invalid_response()
        if status in ('failed','stale'):
            return _weekly_ai_fallback(status, report)
        return {'status':status, 'method':method, 'generated_at':generated, 'profile':profile,
                'source_issue_ids':sources, 'coverage':{'total_issue_count':total,
                    'included_issue_count':included, 'truncated':truncated}, 'summary':summary}
    except (FeedbackError, ValueError, TypeError, RecursionError):
        # Optional enrichment must never make the independently validated rules unreadable.
        return _weekly_ai_fallback('failed', report)


def _page(value, cleaner):
    value = _dict(value)
    return {'items': _list(value.get('items'), 10, cleaner), 'total': _int(value.get('total')),
            'offset': _int(value.get('offset')), 'limit': _int(value.get('limit'), 10)}


def _ai_profile(value):
    value = _dict(value)
    ident = value.get('id')
    if not isinstance(ident, str) or not AI_PROFILE_ID.fullmatch(ident):
        _invalid_response()
    return {'id':ident, 'label':_text(value.get('label'),80,empty=False),
            'model':_text(value.get('model'),120,empty=False), 'vision':_bool(value.get('vision'))}


def _ai_status(value):
    enabled = _bool(value.get('enabled'))
    active = None if value.get('active_profile') is None else _ai_profile(value['active_profile'])
    if enabled and active is None:
        _invalid_response()
    return {'enabled':enabled, 'active_profile':active, 'profiles':_list(value.get('profiles'),100,_ai_profile)}


def _ai_draft(value):
    draft = _dict(value.get('draft'))
    return {'draft':{'title':_text(draft.get('title'),120,empty=False),
                     'summary':_text(draft.get('summary'),1200,empty=False),
                     'product':_text(draft.get('product'),80),
                     'category':_enum(draft.get('category'),CATEGORIES)},
            'profile':_ai_profile(value.get('profile')),
            'warnings':_list(value.get('warnings'),8,lambda item:_text(item,300))}


def _prepare_ai_draft(body):
    if not isinstance(body,dict) or set(body)-{'raw_text','title','product','images'}:
        raise ValueError
    raw = body.get('raw_text')
    if not isinstance(raw,str) or len(raw)>100000 or len(raw.encode('utf-8'))>400000:
        raise ValueError
    for key, maximum in (('title',120),('product',80)):
        if key in body and (not isinstance(body[key],str) or len(body[key])>maximum):
            raise ValueError
    images = body.get('images',[])
    if not isinstance(images,list) or len(images)>4:
        raise ValueError
    if not raw.strip() and not images:
        raise ValueError
    for item in images:
        if not isinstance(item,dict) or set(item)!={'mime','data_base64'}:
            raise ValueError
        encoded = item['data_base64']
        if not isinstance(encoded,str):
            raise ValueError
        if len(encoded)>4*((AI_IMAGE_LIMIT+2)//3):
            raise FeedbackError('image_too_large',413)
        try:
            decoded=base64.b64decode(encoded,validate=True)
        except (ValueError,UnicodeError):
            raise FeedbackError('invalid_attachment',415) from None
        if len(decoded)>AI_IMAGE_LIMIT:
            raise FeedbackError('image_too_large',413)
        image_bytes(decoded,item['mime'])
    return dict(body)


class FeedbackClient:
    def __init__(self, connection):
        self.connection = connection

    def _session(self):
        connection = self.connection
        with connection.lock:
            value = connection._read()
            if value.get('auth_mode') != 'account' or not connection._account_status(value)['authenticated']:
                raise FeedbackError('session_expired', 401)
            try:
                encrypted = value['account_session']['token_encrypted']
                token = connection.protect(base64.b64decode(encrypted, validate=True), decrypt=True).decode('ascii')
                if not SESSION.fullmatch(token):
                    raise ValueError
            except Exception:
                raise FeedbackError('secure_storage_unavailable', 401) from None
            return value, token, _identity(value)

    def _transport(self, suffix, *, method='GET', body=None, query=None, expected_identity=None, authorize=None,
                   binary_body=None, content_type=None, attachment_id=None, expect_image=False,json_limit=RESPONSE_LIMIT):
        # suffix is built by call() from a closed set of operations and validated IDs.
        value, token, identity = self._session()
        if expected_identity is not None and expected_identity != identity:
            raise FeedbackError('settings_changed', 409)
        try:
            context = ssl.create_default_context()
            if value.get('certificate_pem'):
                certificate(value['certificate_pem'])
                context.load_verify_locations(cadata=value['certificate_pem'])
            url = endpoint(value['url']) + '/api/feedback/' + suffix
            if query:
                url += '?' + urlencode(query)
            data = (image_bytes(binary_body, content_type) if binary_body is not None else
                    None if body is None else json.dumps(body, ensure_ascii=False, allow_nan=False).encode('utf-8'))
            if binary_body is None and data is not None and len(data) > (AI_BODY_LIMIT if suffix=='ai/draft' else BODY_LIMIT):
                raise FeedbackError('request_too_large', 413)
            headers={'Authorization': 'Bearer ' + token,
                     'X-Somnus-Feedback-Version': '3',
                     'Accept': ', '.join(IMAGE_TYPES) if expect_image else 'application/json',
                     'Content-Type': content_type if binary_body is not None else 'application/json'}
            if attachment_id is not None:
                if not isinstance(attachment_id, str) or not CLIENT_ID.fullmatch(attachment_id):
                    raise FeedbackError('invalid_request',400)
                headers['X-Attachment-Id'] = attachment_id
            request = UrlRequest(url, data=data, method=method,
                                 headers=headers)
            opener = self.connection.opener(ProxyHandler({}), HTTPSHandler(context=context), NoRedirect())
            if authorize is not None:
                authorize()
            # The small ECS public link may need ~14 seconds for a 5MiB image.
            # Keep long transfers restricted to the closed screenshot operations.
            timeout=150 if suffix=='ai/draft' else 60 if binary_body is not None or expect_image else 10
            with opener.open(request, timeout=timeout) as response:
                if response.status != 200 and response.status != 201:
                    raise FeedbackError('invalid_feedback_response', 502)
                received_type=response.headers.get('Content-Type', '').partition(';')[0].strip().lower()
                if not expect_image and received_type != 'application/json':
                    raise FeedbackError('invalid_feedback_response', 502)
                maximum=IMAGE_LIMIT if expect_image else json_limit
                raw = response.read(maximum + 1)
            if len(raw) > maximum:
                raise FeedbackError('invalid_feedback_response', 502)
            if expect_image:
                packet=ImagePacket(image_bytes(raw,received_type,response=True),received_type)
            else:
                packet = json.loads(raw)
                if not isinstance(packet, dict):
                    raise FeedbackError('invalid_feedback_response', 502)
        except HTTPError as error:
            try:
                upstream_code = None
                try:
                    upstream = json.loads(error.read(4097))
                    if isinstance(upstream, dict) and isinstance(upstream.get('error'), dict):
                        upstream_code = upstream['error'].get('code')
                except (ValueError, UnicodeError, RecursionError):
                    pass
                code = ('feature_upgrade_required' if error.code in (404, 503) and suffix == 'overview' else
                        'feature_upgrade_required' if error.code == 404 and suffix.startswith('ai/') else
                        upstream_code if suffix.startswith('ai/') and isinstance(upstream_code,str) and upstream_code in AI_ERRORS and error.code == AI_ERRORS[upstream_code] else
                        'session_expired' if error.code == 401 else
                        'forbidden' if error.code == 403 else 'not_found' if error.code == 404 else
                        'invalid_attachment' if error.code == 415 else
                        'image_too_large' if error.code == 413 and upstream_code == 'image_too_large' else
                        'response_too_large' if error.code == 413 and upstream_code == 'response_too_large' else
                        'request_too_large' if error.code == 413 else
                        'issue_withdrawn' if error.code == 409 and upstream_code == 'issue_withdrawn' else
                        'capacity_reached' if error.code == 409 and upstream_code == 'capacity_reached' else
                        'conflict' if error.code == 409 else
                        'rate_limited' if error.code == 429 else 'invalid_request' if error.code in (400, 422) else
                        'connection_failed')
                status = error.code if error.code in (400, 401, 403, 404, 409, 413, 415, 429) else 503 if code == 'feature_upgrade_required' else 502
                if code in AI_ERRORS:
                    status=AI_ERRORS[code]
                elif code=='feature_upgrade_required':
                    status=503
                if code == 'session_expired':
                    with self.connection.lock:
                        current = self.connection._read()
                        if _identity(current) != identity:
                            raise FeedbackError('settings_changed', 409) from None
                        current.pop('account_session', None)
                        self.connection._write(current)
                raise FeedbackError(code, status) from None
            finally:
                error.close()
        except FeedbackError:
            raise
        except (ssl.SSLError, ssl.CertificateError):
            raise FeedbackError('tls_error', 502) from None
        except (TimeoutError, socket.timeout):
            raise FeedbackError('timeout', 504) from None
        except URLError as error:
            code = 'tls_error' if isinstance(error.reason, ssl.SSLError) else 'timeout' if isinstance(error.reason, TimeoutError) else 'connection_failed'
            raise FeedbackError(code, 504 if code == 'timeout' else 502) from None
        except (ValueError, UnicodeError, RecursionError, TypeError):
            raise FeedbackError('invalid_feedback_response', 502) from None
        except Exception:
            raise FeedbackError('connection_failed', 502) from None
        with self.connection.lock:
            if _identity(self.connection._read()) != identity:
                raise FeedbackError('settings_changed', 409)
        return packet

    def call(self, operation, *, ident=None, body=None, query=None, expected_identity=None, authorize=None,
             attachment_ident=None, content_type=None, attachment_id=None):
        """The only bridge entry: no caller-controlled URL, headers, path or method."""
        try:
            suffix, method, clean_body, clean_query = prepare(operation, ident=ident, body=body, query=query,
                    attachment_ident=attachment_ident,content_type=content_type,attachment_id=attachment_id)
        except FeedbackError:
            raise
        except (ValueError, TypeError, UnicodeError):
            raise FeedbackError('invalid_request', 400) from None
        upload=operation=='upload_attachment'
        value = self._transport(suffix, method=method, body=None if upload else clean_body, query=clean_query,
                                expected_identity=expected_identity, authorize=authorize,
                                binary_body=clean_body if upload else None,content_type=content_type,
                                attachment_id=attachment_id,expect_image=operation=='image',
                                json_limit=RAW_RESPONSE_LIMIT if operation=='raw' else RESPONSE_LIMIT)
        if operation in ('ai_status','ai_profile'):
            return _ai_status(value)
        if operation=='ai_draft':
            return _ai_draft(value)
        if operation == 'overview':
            return _overview(value)
        if operation=='assignees':
            return {'items':_list(value.get('items'),100,_author)}
        if operation=='attachments':
            return {'items':_list(value.get('items'),10,_attachment)}
        if operation=='upload_attachment':
            return {'attachment':_attachment(value.get('attachment')),'created':_bool(value.get('created'))}
        if operation=='image':
            return value
        if operation in ('issues', 'weekly_reports'):
            return _page(value, _issue if operation == 'issues' else _meta)
        if operation in ('create', 'issue', 'status', 'manage', 'withdraw'):
            if operation == 'withdraw' and not {'withdrawn', 'withdrawn_at', 'can_withdraw'} <= _dict(value.get('issue')).keys():
                _invalid_response()
            issue = _issue(value.get('issue'))
            if ident is not None and issue['id'] != ident:
                _invalid_response()
            if operation == 'withdraw' and (issue['withdrawn'] != clean_body['withdrawn'] or not issue['can_withdraw']):
                _invalid_response()
            result = {'issue': issue}
            if operation == 'create': result['created'] = _bool(value.get('created'))
            return result
        if operation == 'raw':
            raw = _text(value.get('raw_text'), 262144)
            raw_bytes = _int(value.get('raw_bytes'), 262144)
            if _ident(value.get('id')) != ident or len(raw.encode('utf-8')) != raw_bytes:
                _invalid_response()
            return {'id': ident, 'raw_text': raw, 'raw_bytes': raw_bytes,
                    'source': _enum(value.get('source'), SOURCES),
                    'source_name': _text(value.get('source_name'), 128)}
        if operation == 'weekly_report':
            report = _report(value.get('report'))
            if report['id'] != ident:
                _invalid_response()
            return {'report': report}
        raise FeedbackError('invalid_request', 400)


def prepare(operation, *, ident=None, body=None, query=None, attachment_ident=None,content_type=None,attachment_id=None):
    query = query or {}
    if not isinstance(query, dict): raise ValueError
    operations = {'overview', 'issues', 'create', 'issue', 'raw', 'status', 'weekly_reports', 'weekly_report',
                  'manage','withdraw','assignees','attachments','upload_attachment','image',
                  'ai_status','ai_profile','ai_draft'}
    if operation not in operations: raise ValueError
    if operation!='upload_attachment' and (content_type is not None or attachment_id is not None):raise ValueError
    if operation!='image' and attachment_ident is not None:raise ValueError
    if operation in ('issue', 'raw', 'status','manage','withdraw','attachments','upload_attachment','image') and (not isinstance(ident, str) or not IDENT.fullmatch(ident)):
        raise ValueError
    if operation=='image' and (not isinstance(attachment_ident,str) or not IDENT.fullmatch(attachment_ident)):
        raise ValueError
    if operation == 'weekly_report': _report_id(ident)
    clean_query = {}
    if operation in ('issues', 'weekly_reports','overview'):
        common={'range','date_from','date_to','product','category'}
        allowed = (common if operation=='overview' else {'offset', 'limit'} | (common|{'status','priority','assignee_id','view','q','week'} if operation=='issues' else set()))
        if set(query) - allowed: raise ValueError
        for name in ('offset', 'limit'):
            if name in query:
                raw = query[name]
                if not isinstance(raw, str) or not re.fullmatch(r'\d{1,9}', raw): raise ValueError
                number = int(raw)
                if not (1 <= number <= 10 if name == 'limit' else 0 <= number <= 20000): raise ValueError
                clean_query[name] = number
        for name in ('status', 'category','priority','view'):
            if name in query:
                choices={'status':STATUSES,'category':CATEGORIES,'priority':(*PRIORITIES,'high'),'view':('all','mine','assigned','archived','withdrawn')}[name]
                if query[name] not in choices: raise ValueError
                clean_query[name] = query[name]
        if 'range' in query:
            if query['range'] not in ('7d','30d','90d','all','custom'):raise ValueError
            clean_query['range']=query['range']
        if query.get('range')=='custom':
            clean_query['date_from']=_date(query.get('date_from'));clean_query['date_to']=_date(query.get('date_to'))
            if clean_query['date_from']>clean_query['date_to']:raise ValueError
        elif 'date_from' in query or 'date_to' in query:raise ValueError
        if 'product' in query:
            if not isinstance(query['product'],str) or len(query['product'])>80:raise ValueError
            clean_query['product']=query['product']
        if 'assignee_id' in query:
            if (not isinstance(query['assignee_id'],str) or
                    query['assignee_id']!='unassigned' and not IDENT.fullmatch(query['assignee_id'])):raise ValueError
            clean_query['assignee_id']=query['assignee_id']
        if 'q' in query:
            if not isinstance(query['q'], str) or len(query['q']) > 64: raise ValueError
            clean_query['q'] = query['q']
        if 'week' in query: clean_query['week'] = _week(query['week'])
    elif query:
        raise ValueError
    if operation=='ai_profile':
        if not isinstance(body,dict) or set(body)!={'profile_id'} or not isinstance(body['profile_id'],str) or not AI_PROFILE_ID.fullmatch(body['profile_id']):
            raise ValueError
        return 'ai/profile','POST',dict(body),{}
    if operation=='ai_draft':
        return 'ai/draft','POST',_prepare_ai_draft(body),{}
    if operation == 'create':
        if not isinstance(body, dict) or set(body) - {'client_id','title','summary','category','product','source','raw_text','source_name','priority','assignee_id'}:
            raise ValueError
        if not {'client_id','title','summary','category','source'} <= set(body): raise ValueError
        if not isinstance(body['client_id'], str) or not re.fullmatch(r'[A-Za-z0-9_-]{16,80}', body['client_id']): raise ValueError
        if body['category'] not in (*CATEGORIES, 'auto') or body['source'] not in SOURCES: raise ValueError
        if body.get('priority','P2') not in PRIORITIES:raise ValueError
        if body.get('assignee_id') is not None and (not isinstance(body['assignee_id'],str) or not IDENT.fullmatch(body['assignee_id'])):raise ValueError
        for name, limit in (('title',120), ('summary',1200), ('product',80), ('source_name',128)):
            if name in body and (not isinstance(body[name], str) or len(body[name]) > limit): raise ValueError
        if not body['title'].strip() or not body['summary'].strip(): raise ValueError
        raw = body.get('raw_text', '')
        if not isinstance(raw, str) or len(raw.encode('utf-8')) > 262144: raise ValueError
        filename = body.get('source_name','')
        if any(c in filename for c in '/\\:') or any(ord(c) < 32 for c in filename): raise ValueError
        clean_body = dict(body)
        return 'issues', 'POST', clean_body, {}
    if operation == 'withdraw':
        if not isinstance(body, dict) or set(body) != {'withdrawn'} or type(body['withdrawn']) is not bool:
            raise ValueError
        return f'issues/{ident}/withdraw', 'POST', {'withdrawn': body['withdrawn']}, {}
    if operation == 'status':
        if not isinstance(body, dict) or set(body) != {'status'} or body['status'] not in STATUSES: raise ValueError
        return f'issues/{ident}/status', 'POST', {'status': body['status']}, {}
    if operation=='manage':
        if not isinstance(body,dict) or not body or set(body)-{'priority','assignee_id','archived'}:raise ValueError
        if 'priority' in body and body['priority'] not in PRIORITIES:raise ValueError
        if 'archived' in body and type(body['archived']) is not bool:raise ValueError
        if body.get('assignee_id') is not None and (not isinstance(body['assignee_id'],str) or not IDENT.fullmatch(body['assignee_id'])):raise ValueError
        return f'issues/{ident}/manage','POST',dict(body),{}
    if operation=='upload_attachment':
        if not isinstance(attachment_id,str) or not CLIENT_ID.fullmatch(attachment_id):raise ValueError
        image_bytes(body,content_type)
        return f'issues/{ident}/attachments','POST',body,{}
    if body is not None: raise ValueError
    suffix = {'ai_status':'ai/status', 'overview':'overview', 'issues':'issues', 'issue':f'issues/{ident}',
              'raw':f'issues/{ident}/raw', 'weekly_reports':'weekly-reports',
              'weekly_report':f'weekly-reports/{ident}','assignees':'assignees',
              'attachments':f'issues/{ident}/attachments','image':f'issues/{ident}/attachments/{attachment_ident}'}[operation]
    return suffix, 'GET', None, clean_query


def packet(value, status=200):
    return JSONResponse(value, status_code=status,
                        headers={'Cache-Control': 'no-store', 'Pragma': 'no-cache'})


def failure(error):
    return packet({'error': {'code': error.code, 'message': MESSAGES.get(error.code, '团队反馈请求失败。')}}, error.status)


def create_router(allowed):
    router = APIRouter(prefix='/api/assistant/team-feedback', tags=['team-feedback'])

    async def dispatch(request, operation, ident=None, attachment_ident=None):
        gate = getattr(request.app.state, 'desktop_login_gate', None)
        generation = None
        try:
            if not getattr(request.app.state, 'business_connection_enabled', False) or not allowed(request, native=True):
                raise FeedbackError('desktop_required', 403)
            if gate is None:
                raise FeedbackError('desktop_login_required', 401)
            with gate.lock:
                generation = gate.generation
            state = await anyio.to_thread.run_sync(gate.status)
            if not state['authenticated']:
                raise FeedbackError('desktop_login_required', 401)
            client = FeedbackClient(request.app.state.business_connection)
            # Bind the form/body to the account that authorized the request before
            # reading an upload. Another member signing in cannot inherit its POST.
            expected_identity = await anyio.to_thread.run_sync(lambda: client._session()[2])
            pairs = list(request.query_params.multi_items())
            query = dict(pairs)
            if len(query) != len(pairs):
                raise FeedbackError('invalid_request', 400)
            body = None
            content_type=None
            attachment_id=None
            if request.method == 'POST':
                upload=operation=='upload_attachment'
                if upload:
                    content_types=request.headers.getlist('content-type')
                    attachment_ids=request.headers.getlist('x-attachment-id')
                    if len(content_types)!=1 or content_types[0].strip().lower() not in IMAGE_TYPES:
                        raise FeedbackError('invalid_attachment',415)
                    content_type=content_types[0].strip().lower()
                    if len(attachment_ids)!=1 or not CLIENT_ID.fullmatch(attachment_ids[0]):
                        raise FeedbackError('invalid_request',400)
                    attachment_id=attachment_ids[0]
                elif request.headers.get('content-type', '').partition(';')[0].strip().lower() != 'application/json':
                    raise FeedbackError('invalid_request', 400)
                maximum=IMAGE_LIMIT if upload else AI_BODY_LIMIT if operation=='ai_draft' else BODY_LIMIT
                raw = bytearray()
                async for chunk in request.stream():
                    if len(raw) + len(chunk) > maximum:
                        raise FeedbackError('image_too_large' if upload else 'request_too_large', 413)
                    raw.extend(chunk)
                if upload:
                    body=bytes(raw)
                else:
                    try:
                        body = json.loads(raw or b'{}')
                        if not isinstance(body, dict): raise ValueError
                    except (ValueError, UnicodeError, RecursionError):
                        raise FeedbackError('invalid_request', 400) from None
                del raw
            def still_authorized():
                if not gate.status()['authenticated']:
                    raise FeedbackError('desktop_login_required', 401)
                with gate.lock:
                    if gate.generation != generation:
                        raise FeedbackError('desktop_login_required', 401)
            value = await anyio.to_thread.run_sync(lambda: client.call(operation, ident=ident, body=body, query=query,
                    expected_identity=expected_identity, authorize=still_authorized,attachment_ident=attachment_ident,
                    content_type=content_type,attachment_id=attachment_id))
            current = await anyio.to_thread.run_sync(gate.status)
            with gate.lock:
                unchanged = gate.generation == generation
            if not current['authenticated'] or not unchanged:
                raise FeedbackError('desktop_login_required', 401)
            if isinstance(value,ImagePacket):
                return Response(value.data,media_type=value.content_type,
                        headers={'Cache-Control':'no-store','Pragma':'no-cache','X-Content-Type-Options':'nosniff',
                                 'Content-Security-Policy':"default-src 'none'; sandbox"})
            return packet(value)
        except FeedbackError as error:
            if gate is not None and error.code in ('session_expired', 'secure_storage_unavailable', 'tls_error'):
                # An old request must never revoke a newer member's login while
                # the network error is being delivered back to this coroutine.
                with gate.lock:
                    if generation == gate.generation:
                        gate.invalidate(error.code)
            return failure(error)
        except Exception:
            return failure(FeedbackError('connection_failed', 502))

    @router.get('/overview')
    async def overview(request: Request): return await dispatch(request, 'overview')

    @router.get('/ai/status')
    async def ai_status(request: Request): return await dispatch(request, 'ai_status')

    @router.post('/ai/profile')
    async def ai_profile(request: Request): return await dispatch(request, 'ai_profile')

    @router.post('/ai/draft')
    async def ai_draft(request: Request): return await dispatch(request, 'ai_draft')

    @router.get('/issues')
    async def issues(request: Request): return await dispatch(request, 'issues')

    @router.post('/issues')
    async def create_issue(request: Request): return await dispatch(request, 'create')

    @router.get('/assignees')
    async def assignees(request: Request): return await dispatch(request, 'assignees')

    @router.get('/issues/{ident}')
    async def issue(request: Request, ident: str): return await dispatch(request, 'issue', ident)

    @router.get('/issues/{ident}/raw')
    async def raw(request: Request, ident: str): return await dispatch(request, 'raw', ident)

    @router.post('/issues/{ident}/status')
    async def status(request: Request, ident: str): return await dispatch(request, 'status', ident)

    @router.post('/issues/{ident}/manage')
    async def manage(request: Request, ident: str): return await dispatch(request, 'manage', ident)

    @router.post('/issues/{ident}/withdraw')
    async def withdraw(request: Request, ident: str): return await dispatch(request, 'withdraw', ident)

    @router.get('/issues/{ident}/attachments')
    async def attachments(request: Request, ident: str): return await dispatch(request, 'attachments', ident)

    @router.post('/issues/{ident}/attachments')
    async def upload_attachment(request: Request, ident: str): return await dispatch(request, 'upload_attachment', ident)

    @router.get('/issues/{ident}/attachments/{attachment_ident}')
    async def image(request: Request, ident: str, attachment_ident: str):
        return await dispatch(request, 'image', ident,attachment_ident)

    @router.get('/weekly-reports')
    async def reports(request: Request): return await dispatch(request, 'weekly_reports')

    @router.get('/weekly-reports/{ident}')
    async def report(request: Request, ident: str): return await dispatch(request, 'weekly_report', ident)

    return router
