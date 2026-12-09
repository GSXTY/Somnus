"""Six-to-128-character policy; no migration or rotation of existing credentials."""
from contextlib import closing
from pathlib import Path
import sqlite3
import tempfile
import unittest

from data_gateway.accounts import Accounts,AccountError,password_bytes


class AccountPasswordPolicyTests(unittest.TestCase):
    def setUp(self):
        temporary=tempfile.TemporaryDirectory();self.addCleanup(temporary.cleanup)
        self.database=Path(temporary.name)/'synthetic-accounts.sqlite3'
        self.accounts=Accounts(self.database,clock=lambda:100000)
        self.admin=self.accounts.initialize_admin('admin','Admin','abc123')
        self.token=self.accounts.login('admin','abc123','synthetic-loopback')['token']

    def rejected(self,function,*args):
        with self.assertRaises(AccountError) as caught:function(*args)
        self.assertEqual(caught.exception.code,'invalid_request')

    def test_six_character_admin_member_creation_and_login(self):
        member=self.accounts.create(self.token,dict(username='member',password='xyz789'))
        self.assertEqual(self.accounts.login('member','xyz789','synthetic-loopback')['user']['id'],member['id'])
        self.rejected(self.accounts.create,self.token,dict(username='shortmember',password='abc12'))
        self.assertNotIn(b'abc123',self.database.read_bytes())
        self.assertNotIn(b'xyz789',self.database.read_bytes())

    def test_six_character_change_preserves_verification_and_revokes_old_sessions(self):
        self.accounts.create(self.token,dict(username='member',password='xyz789'))
        session=self.accounts.login('member','xyz789','synthetic-loopback')['token']
        self.rejected(self.accounts.change_password,session,'xyz789','abc12')
        self.assertEqual(self.accounts.me(session)['username'],'member')
        self.accounts.change_password(session,'xyz789','new123')
        with self.assertRaises(AccountError) as caught:self.accounts.me(session)
        self.assertEqual(caught.exception.code,'unauthorized')
        self.assertEqual(self.accounts.login('member','new123','synthetic-loopback')['user']['username'],'member')

    def test_admin_reset_accepts_six_rejects_five_and_old_session_stays_revoked(self):
        member=self.accounts.create(self.token,dict(username='member',password='xyz789'))
        session=self.accounts.login('member','xyz789','synthetic-loopback')['token']
        self.rejected(self.accounts.reset_password,self.token,member['id'],'abc12')
        self.accounts.reset_password(self.token,member['id'],'reset6')
        with self.assertRaises(AccountError):self.accounts.me(session)
        self.assertEqual(self.accounts.login('member','reset6','synthetic-loopback')['user']['id'],member['id'])

    def test_128_characters_allowed_129_and_invalid_types_rejected(self):
        maximum='a'*128
        member=self.accounts.create(self.token,dict(username='boundary',password=maximum))
        self.assertEqual(self.accounts.login('boundary',maximum,'synthetic-loopback')['user']['id'],member['id'])
        for invalid in ('a'*5,'a'*129,None,123456):self.rejected(password_bytes,invalid)
        self.assertEqual(len(password_bytes('界'*128)),384)

    def test_unicode_policy_counts_codepoints_not_utf16_units(self):
        secret='\U0001f600'*6
        self.assertEqual(password_bytes(secret),secret.encode('utf-8'))
        self.rejected(password_bytes,'\U0001f600'*5)
        self.assertEqual(len(password_bytes('\U0001f600'*128)),512)
        self.rejected(password_bytes,'\U0001f600'*129)

    def test_existing_long_password_hash_and_session_unchanged_after_reload(self):
        old='Existing-password-before-policy-change!'
        member=self.accounts.create(self.token,dict(username='existing',password=old))
        session=self.accounts.login('existing',old,'synthetic-loopback')['token']
        with closing(sqlite3.connect(self.database)) as db:before=db.execute('SELECT password_hash FROM account_users WHERE id=?',(member['id'],)).fetchone()[0]
        restored=Accounts(self.database,clock=lambda:100000)
        self.assertEqual(restored.me(session),member)
        self.assertEqual(restored.login('existing',old,'synthetic-loopback')['user']['id'],member['id'])
        with closing(sqlite3.connect(self.database)) as db:after=db.execute('SELECT password_hash FROM account_users WHERE id=?',(member['id'],)).fetchone()[0]
        self.assertEqual(before,after)


if __name__=='__main__':unittest.main()
