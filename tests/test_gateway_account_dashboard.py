import json, unittest
from unittest.mock import patch
from datetime import datetime
from tests.test_gateway_account_sql import AccountSqlTests
from agent_core.sql_access import SqlSettings, SqlAccessError
from agent_core.live_dashboard import _approved_query, _rows, snapshot
from agent_core.workbench import SHANGHAI

class AccountDashboardTests(unittest.TestCase):
    setUpClass=classmethod(AccountSqlTests.setUpClass.__func__)
    tearDownClass=classmethod(AccountSqlTests.tearDownClass.__func__)
    setUp=AccountSqlTests.setUp
    app=AccountSqlTests.app
    request=AccountSqlTests.request
    def test_account_flag_and_exact_get_only_permissions(self):
        closed=self.app(('admin','member'))
        self.assertEqual(self.request(closed,'/api/workbench',self.alice).status_code,403)
        app=self.app(('admin','member'),dashboard_enabled=True)
        with patch('data_gateway.app.dashboard',return_value={'source':{'mode':'live'},'users':[{'id':'private'}],'alerts':[{'user_id':'private'}]}) as fn:
            for token in (self.alice,self.admin):
                result=self.request(app,'/api/workbench',token)
                self.assertEqual(result.status_code,200)
                value=json.loads(result.body);self.assertEqual(value['users'],[]);self.assertEqual(value['alerts'],[])
            self.assertTrue(fn.call_args.kwargs['aggregate_only'])
            self.assertEqual(fn.call_args.kwargs['settings'].allowed_tables,('allowed',))
        for path,method in [('/api/workbench','POST'),('/api/workbench/users/123','GET')]:
            self.assertIn(self.request(app,path,self.alice,method=method).status_code,(403,404))
        health=json.loads(self.request(app,'/api/data-gateway/health',self.alice).body)
        self.assertTrue(health['dashboard_enabled'])
    def test_query_validation_and_live_failure_never_demo(self):
        app=self.app(('admin','member'),dashboard_enabled=True)
        with patch('data_gateway.app.dashboard',return_value={'source':{'mode':'unconfigured'}}) as fn:
            for query in (b'source=demo',b'source=live&source=demo',b'unknown=x',b'model=',b'model='+b'x'*65,b'date=2026-12-01'):
                self.assertEqual(self.request(app,'/api/workbench',self.alice,query=query).status_code,400)
            fn.assert_not_called()
            self.assertEqual(self.request(app,'/api/workbench',self.alice).status_code,503)
        with patch('data_gateway.app.dashboard',side_effect=RuntimeError('PRIVATE_DSN_HOST_PASSWORD')):
            response=self.request(app,'/api/workbench',self.alice)
            self.assertEqual(response.status_code,503);self.assertNotIn(b'PRIVATE',response.body)
    def test_table_guard_runs_before_connect_and_metadata_is_narrow(self):
        settings=SqlSettings('mysql://unused',allowed_tables=('resp_statistics_ya70','statistics_ya43'))
        with patch('agent_core.live_dashboard.connect',side_effect=AssertionError('No connection')) as connect:
            for query in ('SELECT * FROM app_user','SELECT * FROM private.resp_statistics_ya70','DELETE FROM resp_statistics_ya70'):
                with self.assertRaises(SqlAccessError):_rows(settings,query)
            connect.assert_not_called()
        _approved_query(settings,'SELECT COUNT(*) FROM resp_statistics_ya70 WHERE recorde_date=%s',('2026-12-01',))
        metadata='SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = %s ORDER BY ordinal_position'
        _approved_query(settings,metadata,('statistics_ya43',))
        with self.assertRaises(SqlAccessError):_approved_query(settings,metadata,('private',))
    def test_all_real_dashboard_sql_templates_pass_guard_with_fake_connection(self):
        from agent_core.workbench import dashboard
        from pathlib import Path
        tables=tuple((Path(__file__).resolve().parents[1]/'deploy/gateway-linux/database-v1/templates/sql-tables.txt').read_text().splitlines())
        settings=SqlSettings('mysql://unused',allowed_tables=tables)
        executed=[]
        class Cursor:
            def __enter__(self):return self
            def __exit__(self,*args):pass
            def execute(self,sql,params=()):self.sql=sql;executed.append((sql,params))
            def fetchall(self):
                sql=self.sql
                if 'information_schema.columns' in sql:
                    return [('record_date','varchar'),('userid','varchar'),('deviceid','varchar'),('snore_count','int'),('success_count','int')]
                if 'GROUP BY' in sql:return []
                return [(0,)]
        class Connection:
            def cursor(self):return Cursor()
            def close(self):pass
        with patch('agent_core.live_dashboard.connect',side_effect=lambda settings:Connection()):
            for model in ('all','YA50','YA43','YA46'):
                result=dashboard({'source':['live'],'model':[model]},datetime(2026,12,2,tzinfo=SHANGHAI),settings=settings,aggregate_only=True)
                self.assertEqual(result['source']['mode'],'live',model)
                self.assertEqual(result['users'],[])
        sqls=[sql for sql,params in executed]
        self.assertTrue(any('INTERVAL %s DAY' in sql for sql in sqls))
        self.assertTrue(any('AS report_days' in sql for sql in sqls))
        self.assertTrue(any('DATABASE()' in sql for sql in sqls))
        self.assertTrue(any('FROM `statistics_ya43`' in sql for sql in sqls))
        self.assertTrue(any('FROM `statistics_ya46`' in sql for sql in sqls))
        self.assertFalse(any('GROUP BY userid ORDER BY ahi' in sql for sql in sqls))

    def test_aggregate_snapshot_never_reads_user_rows_and_missing_optional_counts_unknown(self):
        queries=[]
        def rows(settings,sql,params=()):
            queries.append(sql)
            if 'GROUP BY recorde_date' in sql:return []
            return [(0,)]
        settings=SqlSettings('mysql://unused',allowed_tables=('resp_statistics_ya70',))
        with patch('agent_core.live_dashboard._rows',side_effect=rows):
            result=snapshot(settings,datetime(2026,12,2,tzinfo=SHANGHAI),aggregate_only=True)
        self.assertEqual(result['users'],[]);self.assertIsNone(result['users_total']);self.assertIsNone(result['devices_total'])
        self.assertFalse(any('GROUP BY userid' in sql or 'FROM app_user' in sql or 'FROM product_info' in sql for sql in queries))
        self.assertTrue(any('AVG(ahi)' in sql for sql in queries))

del AccountSqlTests
