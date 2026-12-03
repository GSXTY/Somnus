import base64
import json
import tempfile
import threading
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from starlette.requests import Request
from ai_assistant.project_access import DesktopAccess
from server.business_connection import BusinessConnection,AccountError,create_router
from server.desktop_login import PUBLIC_POST
from tests.test_business_connection import protect

PASSWORD='Synthetic-recent-password-123'
TOKEN='acct_'+'s'*64
def user(name='canonical',display='Display'):
 return dict(id='a'*32,username=name,display_name=display,role='member',active=True)

class RecentAccountsTests(unittest.TestCase):
 def setUp(self):
  self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
  self.store=BusinessConnection(self.temp.name,protect=protect)
  self.store.save(dict(url='https://one.example',auth_mode='account',token=''))
  self.remote_user=user()
  def remote(value,path,**kwargs):
   if path=='login':return dict(token=TOKEN,expires_at=time.time()+28800,user=dict(self.remote_user))
   return dict(ok=True)
  self.store._remote_account=remote
 def login(self,name='canonical',display='Display',typed='typed-name'):
  self.remote_user=user(name,display)
  return self.store.account_login(dict(username=typed,password=PASSWORD))
 def test_success_records_only_server_canonical_metadata_and_no_auth_revision_change(self):
  result=self.login()
  self.assertEqual(result['recent_accounts'],[dict(username='canonical',display_name='Display')])
  history=json.loads(self.store.recent_file.read_text())
  self.assertEqual(set(history),{'version','servers'})
  self.assertEqual(history['servers'],[dict(url='https://one.example',accounts=result['recent_accounts'])])
  for secret in (TOKEN,PASSWORD,'token_encrypted','role','active','typed-name','expires_at','owner_id'):
   self.assertNotIn(secret,self.store.recent_file.read_text())
  revision=self.store.revision;identity=self.store.account_identity(self.store._read())
  status=self.store.account_recent_remove(dict(username='canonical'))
  self.assertEqual(status['recent_accounts'],[])
  self.assertEqual(self.store.revision,revision)
  self.assertEqual(self.store.account_identity(self.store._read()),identity)
  self.assertTrue(status['account']['authenticated'])
 def test_three_mru_names_deduplicate_and_refresh_display(self):
  for name in ('alice','bravo','charlie','delta'):self.login(name,name.title())
  self.assertEqual([x['username'] for x in self.store.status()['recent_accounts']],['delta','charlie','bravo'])
  self.login('bravo','New Display')
  self.assertEqual(self.store.status()['recent_accounts'],[
   dict(username='bravo',display_name='New Display'),dict(username='delta',display_name='Delta'),dict(username='charlie',display_name='Charlie')])
 def test_servers_and_profiles_are_isolated_and_total_history_is_bounded(self):
  self.login('alice')
  for n in range(2,6):
   self.store.save(dict(url='https://server'+str(n)+'.example',auth_mode='account',token=''))
   self.assertEqual(self.store.status()['recent_accounts'],[])
   self.login('member'+str(n))
  history=json.loads(self.store.recent_file.read_text())
  self.assertEqual(len(history['servers']),3)
  self.assertLessEqual(sum(len(x['accounts']) for x in history['servers']),9)
  other=BusinessConnection(self.temp.name+'/other-profile',protect=protect)
  other.save(dict(url='https://server5.example',auth_mode='account',token=''))
  self.assertEqual(other.status()['recent_accounts'],[])
  self.store.save(dict(url='https://server4.example',auth_mode='account',token=''))
  self.assertEqual(self.store.status()['recent_accounts'],[dict(username='member4',display_name='Display')])
 def test_failed_invalid_or_secure_storage_failed_login_never_records(self):
  for operation in (
   lambda: self.store.account_login(dict(username='invalid name',password=PASSWORD)),
   lambda: self.store.account_login(dict(username='valid',password='short'))):
   with self.assertRaises(AccountError):operation()
  with patch.object(self.store,'_remote_account',side_effect=AccountError('invalid_credentials',401)):
   with self.assertRaises(AccountError):self.login()
  with patch.object(self.store,'protect',side_effect=ValueError('private')):
   with self.assertRaises(AccountError):self.login()
  self.assertFalse(self.store.recent_file.exists())
 def test_login_after_url_mutation_cannot_record_old_server_history(self):
  original=self.store._remote_account
  def remote(value,path,**kwargs):
   if path=='login':self.store.save(dict(url='https://new.example',auth_mode='account',token=''))
   return original(value,path,**kwargs)
  self.store._remote_account=remote
  with self.assertRaisesRegex(AccountError,'settings_changed'):self.login()
  self.assertFalse(self.store.recent_file.exists())
  self.assertEqual(self.store.status()['recent_accounts'],[])
 def test_history_io_failure_or_corruption_never_undoes_successful_authentication(self):
  with patch.object(self.store,'_write_recent',side_effect=OSError('private disk detail')):
   result=self.login()
  self.assertTrue(result['account']['authenticated'])
  self.store.recent_file.write_text('{"version":1,"servers":[{"url":"https://one.example","accounts":[{"username":"evil","display_name":"X","password":"PRIVATE"}]}]}')
  original=self.store.file.read_bytes()
  self.assertEqual(self.store.status()['recent_accounts'],[])
  self.assertEqual(self.store.file.read_bytes(),original)
  self.assertTrue(self.login('other')['account']['authenticated'])
  self.assertEqual(self.store.status()['recent_accounts'],[])
 def test_metadata_migration_is_readonly_and_removal_tombstone_survives_restart(self):
  value=self.store._read()
  value['account_session']=dict(url=value['url'],token_encrypted=base64.b64encode(protect(TOKEN.encode())).decode(),expires_at=time.time()+28800,user=user('legacy','Legacy Display'))
  self.store._write(value)
  self.assertEqual(self.store.status()['recent_accounts'],[dict(username='legacy',display_name='Legacy Display')])
  self.assertFalse(self.store.recent_file.exists())
  self.store.account_recent_remove(dict(username='legacy'))
  recovered=BusinessConnection(self.temp.name,protect=protect)
  self.assertEqual(recovered.status()['recent_accounts'],[])
  self.assertTrue(recovered.status()['account']['authenticated'])
  self.assertEqual(json.loads(self.store.recent_file.read_text())['servers'][0]['accounts'],[])
 def test_logout_keeps_metadata_and_invalid_remove_never_mutates_session(self):
  self.login()
  for body in ({},{'username':'../other'},{'username':'canonical','password':'PRIVATE'},{'username':[]},[]):
   with self.assertRaises(AccountError):self.store.account_recent_remove(body)
  self.assertTrue(self.store.status()['account']['authenticated'])
  self.store.account_logout()
  self.assertEqual(self.store.status()['recent_accounts'],[dict(username='canonical',display_name='Display')])
 def test_auth_storage_failure_and_fake_metadata_never_establish_saved_session(self):
  with patch.object(self.store,'_write',side_effect=OSError('synthetic write failure')):
   with self.assertRaises(OSError):self.login()
  self.assertFalse(self.store.recent_file.exists())
  self.store._write_recent(dict(version=1,servers=[dict(url='https://one.example',accounts=[dict(username='fake',display_name='Fake')])]))
  status=self.store.status()
  self.assertFalse(status['account']['authenticated'])
  self.assertFalse(status['account']['saved'])
  self.assertEqual(status['recent_accounts'],[dict(username='fake',display_name='Fake')])

 def request(self,native=True,body=None,origin=None,gate=None):
  access=DesktopAccess.__new__(DesktopAccess);access.native='a'*64
  state=SimpleNamespace(session_mode='shared',business_connection_enabled=True,business_connection=self.store,desktop_login_gate=gate)
  headers=[(b'host',b'127.0.0.1:8765'),(b'content-type',b'application/json')]
  if native:headers.append((b'x-data-agent-native',b'a'*64))
  if origin:headers.append((b'origin',origin.encode()))
  async def receive():return dict(type='http.request',body=json.dumps(body or {}).encode(),more_body=False)
  request=Request(dict(type='http',scheme='http',method='POST',path='/business-server/account/recent/remove',
      query_string=b'',headers=headers,client=('127.0.0.1',1),server=('127.0.0.1',8765),app=SimpleNamespace(state=state)),receive)
  endpoint=next(route.endpoint for route in create_router(access.allowed).routes if route.path=='/business-server/account/recent/remove')
  async def direct(function,*args):return function(*args)
  with patch('server.business_connection.anyio.to_thread.run_sync',direct):
   coroutine=endpoint(request)
   try:coroutine.send(None)
   except StopIteration as result:return result.value
   raise AssertionError('Unexpected asynchronous I/O')
 def test_remove_route_native_only_and_no_auth_gate_mutation(self):
  self.login()
  self.assertEqual(self.request(False,dict(username='canonical')).status_code,403)
  self.assertEqual(self.request(True,dict(username='canonical'),origin='https://attacker.example').status_code,403)
  class Gate:
   generation=7
   lock=threading.RLock()
   def begin_mutation(self):raise AssertionError('Metadata cannot mutate auth')
   def invalidate(self,*args):raise AssertionError('Metadata cannot revoke auth')
   def status(self):return dict(authenticated=False)
  self.assertEqual(self.request(True,dict(username='canonical'),gate=Gate()).status_code,200)
  self.assertIn('/api/assistant/business-server/account/recent/remove',PUBLIC_POST)
  self.assertNotIn('/api/assistant/business-server/account/recent/list',PUBLIC_POST)

if __name__=='__main__':unittest.main()
