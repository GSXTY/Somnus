"""Independent synthetic SQL execution + real MySQL guard; no live DB or contacts."""
import contextlib,io,json,re,sqlite3,unittest
import sqlglot
from agent_core.sql_access import SqlSettings
from data_gateway.sql_policy import checked_sql
from server.feedback_user_context import read_context,ContextError
from server.remote_data import AccountSqlError
U='9007199254740993';V='9007199254740992';P='9007199254740995';Q='9007199254740996'
class SyntheticSql:
 def __init__(self):
  self.db=sqlite3.connect(':memory:');self.db.create_function('LEFT',2,lambda value,n:None if value is None else value[:n]);self.db.create_function('RIGHT',2,lambda value,n:None if value is None else value[-n:]);self.calls=[];self.generation=1;self.change=False
  self.settings=SqlSettings('mysql://synthetic@localhost/synthetic',allowed_tables=('app_user','device_binding','product_info'),max_rows=200,audit_path=None)
  self.db.executescript('CREATE TABLE app_user(ID TEXT,email TEXT,phone TEXT,language INTEGER,pass_word TEXT,login_key TEXT,open_id TEXT); CREATE TABLE device_binding(ID TEXT,userid TEXT,proid TEXT,binding_date TEXT,pro_type INTEGER); CREATE TABLE product_info(id TEXT,pi_code TEXT,device_type TEXT,model_code TEXT,device_serial TEXT,sn TEXT,fw_version BLOB);')
  self.db.executemany('INSERT INTO app_user VALUES(?,?,?,?,?,?,?)',[(U,'PRIVATE-SYNTHETIC@example.invalid','12345678900',7,'SECRET-PASS','SECRET-KEY','SECRET-OPEN'),(V,None,None,2,'OTHER-PASS','OTHER-KEY','OTHER-OPEN')])
  self.db.executemany('INSERT INTO device_binding VALUES(?,?,?,?,?)',[('1',U,P,'2026-01-01',3),('2',U,Q,'2026-02-01',4)])
  self.db.executemany('INSERT INTO product_info VALUES(?,?,?,?,?,?,?)',[(P,'CODE-A','TYPE-RAW','51','Product Alpha','SERIAL-001',b'v1.2'),(Q,'CODE-B','TYPE-OTHER','51',None,'SERIAL-002',b'\xff\xfe')]);self.db.commit()
 def _snapshot(self):return self.generation
 def _check(self,snapshot):
  if snapshot!=self.generation:raise AccountSqlError('settings_changed',409)
 def _request(self,path,method,*,fields,snapshot):
  self._check(snapshot);assert (path,method)==('/api/sql/query','POST')
  statement=checked_sql(fields['sql'],self.settings)
  assert not re.search(r'pass_word|login_key|open_id|SELECT\s+\*',statement,re.I)
  self.calls.append(statement)
  # SQLite execution is an explicit dialect adapter, not a claimed live MySQL test.
  executable=sqlglot.transpile(statement,read='mysql',write='sqlite')[0]
  cursor=self.db.execute(executable);rows=[list(x) for x in cursor.fetchall()]
  if self.change:self.generation+=1
  self._check(snapshot)
  from server.remote_data import _sql_projection
  return _sql_projection('/api/sql/query',dict(sql=statement,columns=[x[0] for x in cursor.description],rows=rows,truncated=False,elapsed_ms=0))
class UserContextIndependent(unittest.TestCase):
 def setUp(self):self.sql=SyntheticSql();self.addCleanup(self.sql.db.close)
 def test_real_mysql_gate_then_actual_sql_exec_preserves_ids_masking_codes_and_all_associations(self):
  out=io.StringIO()
  with contextlib.redirect_stdout(out):value=read_context(self.sql,{'uids':[U,V]},'scope-A',clock=lambda:100)
  self.assertEqual(len(self.sql.calls),3);self.assertEqual(value['viewer_scope'],'scope-A');self.assertEqual([x['uid'] for x in value['items']],[U,V]);first,second=value['items']
  self.assertEqual(first['account']['account_language'],'7');self.assertEqual(len(first['devices']['items']),2);self.assertEqual(first['devices']['relation'],'unverified_binding')
  self.assertEqual({x['product_id'] for x in first['devices']['items']},{P,Q});self.assertTrue(all(x['model'] is None for x in first['devices']['items']))
  devices={x['product_id']:x for x in first['devices']['items']};self.assertEqual(devices[P]['firmware'],'v1.2');self.assertIsNone(devices[Q]['firmware']);self.assertEqual(devices[Q]['firmware_state'],'decode_error');self.assertFalse(first['devices']['complete'])
  self.assertEqual(devices[P]['device_type'],'TYPE-RAW');self.assertEqual(devices[P]['model_code'],'51');self.assertEqual(devices[P]['display_model'],'Product Alpha');self.assertEqual(devices[P]['display_model_source'],'product_info.device_serial');self.assertEqual(devices[P]['sn'],'SERIAL-001');self.assertIsNone(devices[Q]['display_model']);self.assertIsNone(devices[Q]['display_model_source']);self.assertEqual(second['devices']['items'],[])
  self.assertEqual(first['contacts']['version'],2);self.assertTrue(first['contacts']['can_view_full']);self.assertEqual(first['contacts']['email'],'PRIVATE-SYNTHETIC@example.invalid');self.assertEqual(first['contacts']['phone'],'12345678900');self.assertIsNone(first['contacts']['email_masked']);self.assertIsNone(first['contacts']['phone_masked'])
  for secret in ('PRIVATE-SYNTHETIC@example.invalid','12345678900'):self.assertNotIn(secret,out.getvalue()+json.dumps(self.sql.calls))
  for secret in ('SECRET-PASS','SECRET-KEY','SECRET-OPEN'):self.assertNotIn(secret,json.dumps(value)+out.getvalue()+json.dumps(self.sql.calls))
 def test_input_bound_rejects_numbers_duplicates_and_sql_payload_before_any_read(self):
  for ids in ([9007199254740993],[U,U],['1 OR 1=1'],[],[str(x) for x in range(26)]):
   with self.subTest(ids_type=type(ids[0]).__name__ if ids else 'empty'),self.assertRaises(ContextError):read_context(self.sql,{'uids':ids},'scope')
  self.assertEqual(self.sql.calls,[])
 def test_identity_change_during_read_discards_the_response(self):
  self.sql.change=True
  with self.assertRaises(AccountSqlError) as caught:read_context(self.sql,{'uids':[U]},'scope-A')
  self.assertEqual((caught.exception.code,caught.exception.status),('settings_changed',409))
 def test_cross_user_product_ambiguity_never_selects_first_owner(self):
  self.sql.db.execute('INSERT INTO device_binding VALUES(?,?,?,?,?)',('3',V,P,'2026-03-01',3));self.sql.db.commit()
  result=read_context(self.sql,{'uids':[U,V]},'scope')
  for item in result['items']:
   self.assertFalse(item['devices']['complete']);self.assertNotIn(P,[x['product_id'] for x in item['devices']['items']])
 def test_truncation_and_duplicate_users_are_not_fabricated_absence_or_first_row(self):
  for n in range(3,202):self.sql.db.execute('INSERT INTO device_binding VALUES(?,?,?,?,?)',(str(n),U,P,'2026-03-01',3))
  self.sql.db.commit();result=read_context(self.sql,{'uids':[U,V]},'scope')
  self.assertTrue(result['truncated']);self.assertFalse(result['complete']);self.assertFalse(result['items'][1]['devices']['complete']);self.assertEqual(len(self.sql.calls),3)
  self.sql.db.execute('INSERT INTO app_user SELECT * FROM app_user WHERE ID=?',(V,));self.sql.db.commit();value=read_context(self.sql,{'uids':[V]},'scope')['items'][0]
  self.assertEqual(value['state'],'partial');self.assertFalse(value['contacts']['can_view']);self.assertIsNone(value['contacts']['email_masked'])
 def route(self,body=None,*,native=True,authenticated=True,viewer=True,sql=None):
  from hashlib import sha256
  from threading import RLock
  from types import SimpleNamespace
  from unittest.mock import patch
  from starlette.requests import Request
  from server.app_feedback_proxy import create_router
  uid='a'*32;value=dict(url='https://synthetic.example',account_session=dict(user=dict(id=uid)))
  scope=sha256((value['url']+'\n'+uid).encode()).hexdigest()
  gate=SimpleNamespace(lock=RLock(),generation=1,status=lambda:{'authenticated':authenticated})
  app=SimpleNamespace(state=SimpleNamespace(business_connection_enabled=True,desktop_login_gate=gate,business_connection=object()))
  async def receive():return {'type':'http.request','body':json.dumps(body or {'uids':[U]}).encode(),'more_body':False}
  headers=[(b'content-type',b'application/json'),(b'x-somnus-viewer-scope',(scope if viewer else 'wrong').encode())]
  if native:headers.append((b'x-data-agent-native',b'synthetic-proof'))
  request=Request({'type':'http','method':'POST','path':'/api/assistant/app-feedback/v1/user-context','headers':headers,'query_string':b'','app':app},receive)
  router=create_router(lambda request,**kw:request.headers.get('x-data-agent-native')=='synthetic-proof')
  async def immediate(function,*args,**kwargs):return function(*args,**kwargs)
  with patch('server.app_feedback_proxy.FeedbackClient._session',return_value=(value,'synthetic-token','current-identity')),patch('server.remote_data.AccountSqlRemoteData',return_value=sql or self.sql),patch('server.app_feedback_proxy.anyio.to_thread.run_sync',side_effect=immediate):
   coro=router.routes[0].endpoint(path='user-context',request=request)
   try:coro.send(None)
   except StopIteration as done:return done.value
   raise AssertionError('Unexpected real asynchronous IO')
 def test_actual_native_route_requires_proof_login_scope_and_does_not_expose_sql_permission_error(self):
  for args,status in [({'native':False},403),({'authenticated':False},401),({'viewer':False},409)]:
   response=self.route(**args);self.assertEqual(response.status_code,status);self.assertEqual(self.sql.calls,[])
  class Denied:
   def _snapshot(self):raise AccountSqlError('sql_forbidden',403)
  response=self.route(sql=Denied());self.assertEqual(response.status_code,403);self.assertEqual(json.loads(response.body)['error']['code'],'sql_forbidden');self.assertEqual(self.sql.calls,[])
  response=self.route();self.assertEqual(response.status_code,200);self.assertEqual(response.headers['cache-control'],'no-store');self.assertIn('PRIVATE-SYNTHETIC@example.invalid',response.body.decode());self.assertTrue(json.loads(response.body)['items'][0]['contacts']['can_view_full'])
 def test_actual_native_route_discards_late_identity_response(self):
  self.sql.change=True;response=self.route();self.assertEqual(response.status_code,409);packet=json.loads(response.body);self.assertEqual(packet['error']['code'],'settings_changed');self.assertNotIn('items',packet)
if __name__=='__main__':unittest.main()
