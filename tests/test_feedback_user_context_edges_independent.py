"""Actual adapter dirty-row boundaries; synthetic only, no real contacts or network."""
import unittest
from agent_core.sql_access import SqlSettings
from server.feedback_user_context import read_context,ContextError
from server.remote_data import _sql_projection,AccountSqlError
from tests.test_feedback_user_context_independent import SyntheticSql,U,V,P,Q
class ContextEdgeIndependent(unittest.TestCase):
 def setUp(self):
  self.sql=SyntheticSql();self.addCleanup(self.sql.db.close);self.sql.db.execute('UPDATE product_info SET fw_version=? WHERE id=?',(b'v2.0',Q));self.sql.db.commit()
 def read(self):return read_context(self.sql,{'uids':[U,V]},'synthetic-scope')
 def test_null_binding_proid_or_id_is_local_incomplete_not_whole_batch_failure(self):
  for column in ('proid','ID'):
   with self.subTest(column=column):
    self.sql.db.execute('INSERT INTO device_binding VALUES(?,?,?,?,?)',('3' if column!='ID' else None,U,None if column=='proid' else P,None,None));self.sql.db.commit()
    result=self.read();a,b=result['items'];self.assertTrue(a['contacts']['can_view_full']);self.assertTrue(b['contacts']['can_view_full']);self.assertFalse(a['devices']['complete']);self.assertTrue(b['devices']['complete'])
    self.sql.db.execute('DELETE FROM device_binding WHERE ID=? OR ID IS NULL',('3',));self.sql.db.commit()
 def test_actual_gateway_clamped_limit_never_reports_existing_omitted_user_not_found(self):
  self.sql.settings=SqlSettings('mysql://synthetic@localhost/synthetic',allowed_tables=('app_user','device_binding','product_info'),max_rows=1,audit_path=None)
  result=self.read();self.assertTrue(result['truncated']);self.assertFalse(result['complete']);self.assertNotEqual(result['items'][1]['reason'],'not_found');self.assertFalse(result['items'][1]['devices']['complete'])
 def test_bad_contact_field_does_not_drop_another_user_or_reveal_bad_value_as_known_absence(self):
  for column,value in [('email','x\ny@example.invalid'),('phone','1'*201),('email','a'*201+'@example.invalid')]:
   with self.subTest(column=column,boundary='control' if '\n' in value else 'long'):
    self.sql.db.execute('UPDATE app_user SET '+column+'=? WHERE ID=?',(value,U));self.sql.db.commit();result=self.read();a,b=result['items'];self.assertEqual(a['contacts']['state'],'partial');self.assertIsNone(a['contacts'][column]);self.assertTrue(b['contacts']['can_view_full'])
    self.sql.db.execute('UPDATE app_user SET email=?,phone=? WHERE ID=?',('PRIVATE-SYNTHETIC@example.invalid','12345678900',U));self.sql.db.commit()
 def test_null_dates_empty_contacts_and_binary_failures_remain_separate(self):
  self.sql.db.execute('UPDATE device_binding SET binding_date=NULL WHERE ID=?',('1',));self.sql.db.execute('UPDATE app_user SET email=NULL,phone=? WHERE ID=?',('',V));self.sql.db.execute('UPDATE product_info SET fw_version=? WHERE id=?',(b'v1\x00',P));self.sql.db.commit()
  a,b=self.read()['items'];self.assertEqual(a['devices']['items'][0]['firmware_state'],'decode_error');self.assertIsNone(a['devices']['items'][0]['bound_at']);self.assertFalse(a['devices']['complete']);self.assertTrue(b['contacts']['can_view_full']);self.assertIsNone(b['contacts']['email'])
 def test_bad_device_display_is_scoped_but_non_null_malformed_keys_still_reject(self):
  self.sql.db.execute('UPDATE product_info SET device_serial=? WHERE id=?',('Product\x00Bad',P));self.sql.db.execute('UPDATE device_binding SET binding_date=? WHERE ID=?',('2026\nBAD','1'));self.sql.db.commit()
  a,b=self.read()['items'];self.assertTrue(a['contacts']['can_view_full']);self.assertTrue(b['contacts']['can_view_full']);self.assertFalse(a['devices']['complete']);device=next(x for x in a['devices']['items'] if x['product_id']==P);self.assertIsNone(device['display_model']);self.assertIsNone(device['bound_at']);self.assertEqual(a['devices']['state'],'partial')
  self.sql.db.execute('UPDATE device_binding SET ID=? WHERE ID=?',('not-a-decimal-key','1'));self.sql.db.commit()
  with self.assertRaises(ContextError):self.read()
 def test_three_accounts_one_bad_two_good_and_real_missing_account_remain_distinct(self):
  third='9007199254740997';missing='9007199254740999'
  self.sql.db.execute('INSERT INTO app_user VALUES(?,?,?,?,?,?,?)',(third,'third-synthetic@example.invalid','99900011122',3,'THIRD-PASS','THIRD-KEY','THIRD-OPEN'))
  self.sql.db.execute('UPDATE app_user SET email=? WHERE ID=?',('Bad\nContact',U));self.sql.db.commit()
  result=read_context(self.sql,{'uids':[U,V,third]},'synthetic-scope');items={x['uid']:x for x in result['items']}
  self.assertEqual(set(items),{U,V,third});self.assertEqual(items[U]['contacts']['state'],'partial');self.assertIsNone(items[U]['contacts']['email'])
  for uid in (V,third):self.assertEqual(items[uid]['contacts']['state'],'ready');self.assertTrue(items[uid]['contacts']['can_view_full'])
  self.assertEqual(items[third]['contacts']['email'],'third-synthetic@example.invalid')
  absent=read_context(self.sql,{'uids':[missing]},'synthetic-scope')['items'][0];self.assertEqual(absent['reason'],'not_found');self.assertFalse(absent['contacts']['can_view_full']);self.assertEqual(absent['devices']['items'],[])
 def test_global_protocol_and_foreign_identity_remain_fail_closed(self):
  with self.assertRaises(AccountSqlError):_sql_projection('/api/sql/query',dict(columns=['uid'],rows=[[U]],truncated=False,elapsed_ms=0))
  original=self.sql._request
  def foreign(*args,**kwargs):
   packet=original(*args,**kwargs)
   if packet['columns'][0]=='uid':packet['rows'][0][0]='9999999999999999999'
   return packet
  self.sql._request=foreign
  with self.assertRaises(ContextError):self.read()
 def test_native_features_cannot_shadow_the_shared_tls_transport_policy(self):
  import ast,inspect
  from server.business_connection import BusinessConnection
  tree=ast.parse(inspect.getsource(BusinessConnection))
  methods=[node.name for node in tree.body[0].body if isinstance(node,ast.FunctionDef)]
  self.assertEqual(methods.count('tls_context'),1)
if __name__=='__main__':unittest.main()
