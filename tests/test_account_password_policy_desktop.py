import unittest
from tests import test_business_accounts_desktop as fixture
from server.business_connection import AccountError
class PasswordPolicyDesktopTests(unittest.TestCase):
 setUp=fixture.AccountDesktopTests.setUp
 def test_six_character_password_crosses_all_validated_proxy_paths(self):
  secret='aB12!z'
  self.store.account_login({'username':'admin','password':secret})
  self.store.account_member({'action':'create','username':'newmember','display_name':'New','password':secret,'role':'member'})
  self.store.account_member({'action':'password','id':'b'*32,'password':secret})
  self.store.account_login({'username':'admin','password':secret})
  self.store.account_password({'current_password':secret,'new_password':secret})
  self.assertEqual([path for path,_,_ in self.calls],['login','members','members/'+'b'*32+'/password','login','password'])
 def test_unicode_six_codepoints_accepted_five_rejected_before_transport(self):
  self.store.account_login({'username':'admin','password':'\U0001f600'*6})
  before=len(self.calls)
  with self.assertRaises(AccountError):self.store.account_login({'username':'admin','password':'\U0001f600'*5})
  self.assertEqual(len(self.calls),before)
 def test_five_and_129_characters_are_rejected_without_sending_credentials(self):
  self.store.account_login({'username':'admin','password':'aB12!z'})
  for secret in ('12345','x'*129):
   operations=[lambda:self.store.account_login({'username':'admin','password':secret}),lambda:self.store.account_member({'action':'create','username':'newmember','display_name':'New','password':secret,'role':'member'}),lambda:self.store.account_member({'action':'password','id':'b'*32,'password':secret}),lambda:self.store.account_password({'current_password':'aB12!z','new_password':secret})]
   for operation in operations:
    before=len(self.calls)
    with self.assertRaises(AccountError):operation()
    self.assertEqual(len(self.calls),before)
if __name__=='__main__':unittest.main()
