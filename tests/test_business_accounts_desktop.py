import io,json,tempfile,time,threading,unittest
from unittest.mock import patch
from urllib.error import HTTPError
from server.business_connection import BusinessConnection,AccountError
from server.business_defaults import BusinessDefaults
from tests.test_business_connection import protect,Reply,TOKEN
USER={'id':'a'*32,'username':'admin','display_name':'Admin','role':'admin','active':True}
SESSION='acct_'+'s'*64
PASSWORD='synthetic_password_123'
class AccountDesktopTests(unittest.TestCase):
 def setUp(self):
  self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
  self.store=BusinessConnection(self.temp.name,protect=protect);self.store.save({'url':'https://gateway.example','token':TOKEN})
  self.calls=[];self.user=dict(USER);self.remote_failure=None;self.last_error=None
  def opener(*handlers):
   self.assertEqual(handlers[0].proxies,{});self.assertTrue(handlers[1]._context.check_hostname)
   case=self
   class Open:
    def open(self,request,timeout):
     case.assertEqual(timeout,5);path=request.full_url.partition('/api/accounts/')[2];body=json.loads(request.data) if request.data else None
     case.calls.append((path,request.get_header('Authorization'),body))
     if case.remote_failure:
      code,payload=case.remote_failure;stream=io.BytesIO(json.dumps(payload).encode());case.last_error=stream
      raise HTTPError(request.full_url,code,'DO_NOT_ECHO_PASSWORD',{},stream)
     if path=='login':payload={'token':SESSION,'expires_at':int(time.time())+28800,'user':case.user}
     elif path=='logout':payload={'ok':True}
     elif path=='password':payload={'changed':True}
     elif path=='members' and body is None:payload={'members':[case.user]}
     else:payload={'user':case.user}
     return Reply(json.dumps(payload).encode())
   return Open()
  self.store.opener=opener
 def login(self):return self.store.account_login({'username':'admin','password':PASSWORD})
 def test_login_is_encrypted_masked_preserves_legacy_and_me_authoritatively_refreshes(self):
  result=self.login();self.assertTrue(result['account']['authenticated']);self.assertTrue(result['token_saved'])
  raw=self.store.file.read_text();self.assertNotIn(SESSION,raw);self.assertNotIn(PASSWORD,raw);self.assertNotIn(SESSION,json.dumps(result))
  self.user['role']='member';self.assertEqual(self.store.account_me()['account']['user']['role'],'member')
  with self.assertRaisesRegex(AccountError,'forbidden'):self.store.account_members()
  self.assertFalse(any(path=='members' for path,_,_ in self.calls))
 def test_admin_create_and_list_have_distinct_contracts_and_paths_are_validated(self):
  self.login();self.assertEqual(self.store.account_members(),{'members':[USER]})
  created=self.store.account_member({'action':'create','username':'newmember','display_name':'New','password':PASSWORD,'role':'member'})
  self.assertEqual(created,{'user':USER})
  for body in ({'action':'status','id':'../private','active':True},{'action':'status','id':'a'*32,'active':1},{'action':'create','username':'abc','display_name':'x'*81,'password':PASSWORD,'role':'member'}):
   with self.assertRaises(AccountError):self.store.account_member(body)
 def test_401_invalidates_only_account_and_logout_failure_still_clears_local(self):
  self.login();self.remote_failure=(401,{'error':{'code':'unauthorized'}})
  with self.assertRaisesRegex(AccountError,'session_expired'):self.store.account_me()
  self.assertTrue(self.last_error.closed);self.assertFalse(self.store.status()['account']['authenticated']);self.assertTrue(self.store.status()['token_saved'])
  self.remote_failure=None;self.login();self.remote_failure=(503,{})
  result=self.store.account_logout();self.assertFalse(result['logout_remote_confirmed']);self.assertFalse(result['account']['authenticated']);self.assertTrue(result['token_saved'])
 def test_self_password_and_self_admin_reset_revoke_local_session(self):
  self.login();result=self.store.account_password({'current_password':PASSWORD,'new_password':PASSWORD+'2'});self.assertFalse(result['account']['authenticated'])
  self.login();self.store.account_member({'action':'password','id':USER['id'],'password':PASSWORD+'3'});self.assertFalse(self.store.status()['account']['authenticated'])
 def test_wrong_current_password_retains_session_but_remote_error_is_closed_and_sanitized(self):
  self.login();self.remote_failure=(400,{'error':{'code':'invalid_current_password','message':'SECRET'}})
  with self.assertRaisesRegex(AccountError,'invalid_current_password'):self.store.account_password({'current_password':PASSWORD,'new_password':PASSWORD+'2'})
  self.assertTrue(self.store.status()['account']['authenticated']);self.assertTrue(self.last_error.closed)
 def test_url_switch_drops_old_auth_preserves_certificate_and_old_login_cannot_commit(self):
  self.login();self.store.import_certificate({'pem':BusinessDefaults().certificate_pem(),'name':'synthetic.crt'})
  self.store.save({'url':'https://different.example','auth_mode':'account','token':''})
  status=self.store.status();self.assertFalse(status['account']['authenticated']);self.assertFalse(status['token_saved']);self.assertEqual(status['certificate_name'],'synthetic.crt')
  entered,release=threading.Event(),threading.Event();old=self.store._remote_account;errors=[]
  def blocked(*a,**kw):
   if a[1]=='login':entered.set();release.wait(3)
   return old(*a,**kw)
  self.store._remote_account=blocked
  def worker():
   try:self.login()
   except Exception as error:errors.append(str(error))
  thread=threading.Thread(target=worker);thread.start();self.assertTrue(entered.wait(3));self.store.clear();release.set();thread.join(3)
  self.assertEqual(errors,['settings_changed']);self.assertFalse(self.store.status()['account']['authenticated']);self.assertTrue(any(p=='logout' for p,_,_ in self.calls))
 def test_probe_unauthorized_clears_account_not_legacy_and_failure_keeps_old_legacy(self):
  self.login()
  with patch.object(self.store,'_probe',return_value={'online':False,'code':'unauthorized'}):result=self.store.probe()
  self.assertEqual(result['last_test']['code'],'session_expired');self.assertFalse(result['account']['authenticated']);self.assertTrue(result['token_saved'])
  self.remote_failure=(404,{})
  with self.assertRaisesRegex(AccountError,'account_api_unavailable'):self.login()
  self.assertTrue(self.store.status()['token_saved']);self.assertTrue(self.last_error.closed)
 def test_login_rejects_legacy_master_token_in_account_response(self):
  original=self.store._remote_account
  def remote(value,path,**kwargs):
   result=original(value,path,**kwargs)
   if path=='login':result['token']=TOKEN
   return result
  self.store._remote_account=remote
  with self.assertRaisesRegex(AccountError,'invalid_account_response'):self.login()
  self.assertFalse(self.store.status()['account']['authenticated'])
 def test_login_secure_storage_failure_revokes_new_session_and_does_not_replace_legacy(self):
  self.store.protect=lambda *a,**kw:(_ for _ in ()).throw(ValueError('secret detail'))
  with self.assertRaisesRegex(AccountError,'secure_storage_unavailable'):self.login()
  self.assertTrue(any(p=='logout' for p,_,_ in self.calls));self.assertTrue(self.store.status()['token_saved'])
if __name__=='__main__':unittest.main()
