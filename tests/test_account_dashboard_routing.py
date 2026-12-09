import copy
import io
import json
import ssl
import subprocess
from pathlib import Path
from datetime import datetime
import unittest
from unittest.mock import patch
from urllib.error import HTTPError,URLError

from server.business_connection import NoRedirect
from server.remote_data import AccountSqlError,AccountDashboardRemoteData,dashboard_projection
from tests.test_business_connection import Reply


def dashboard_fixture():
    metric=lambda value:dict(value=value,previous=None,trend=[None,0],unit='人',label='公开统计',private_user_id='PRIVATE')
    return dict(schema_version=1,source={'mode':'live','connected':True,'label':'PRIVATE_DB_HOST'},
        generated_at='2026-12-03T10:00:00+08:00',period={'start_date':'2026-11-26','end_date':'2026-12-02',
            'kpi_date':'2026-12-02','time_zone':'Asia/Shanghai','date_basis':'上一日统计'},
        model_scope=['all'],model_options=[{'value':'all','label':'全部','password':'PRIVATE'}],
        kpis={'active_users':metric(0),'treatment_hours':metric(1.5),'reported_events':metric(0),'online_rate':metric(None)},
        daily=[{'date':'2026-12-02','active_users':0,'treatment_hours':1.5,'event_count':None,'online_rate':None,'userid':'PRIVATE'}],
        fleet={'online':None,'total':0,'in_therapy':None,'offline':None,'latency_seconds':None},
        data_quality={'expected_records':None,'received_records':0,'lost_records':None,'loss_rate':None,'unit':'records','basis':'公开统计'},
        constraints=['无原始患者明细'],insights=[{'kind':'summary','title':'统计概览','text':'公开汇总','evidence':['总数为零'],'raw':'PRIVATE'}],
        home={'metrics':[{'label':'总数','value':0,'unit':'个','digits':0,'userid':'PRIVATE'},
                         {'label':'未知项','value':None,'unit':'个'}],
              'charts':[{'label':'数量趋势','unit':'个','points':[{'date':'2026-12-01','value':None},
                        {'date':'2026-12-02','value':0,'raw':'PRIVATE'}]}],'patients':'PRIVATE'},
        users=[{'id':'PRIVATE_USER','phone':'PRIVATE_PHONE'}],alerts=[{'device_id':'PRIVATE_DEVICE','recording_ref':'PRIVATE'}],
        alert_distribution=[{'name':'PRIVATE','value':999}],database_url='PRIVATE_DSN',account_token='PRIVATE_TOKEN')


class AccountDashboardRoutingTests(unittest.TestCase):
    def setUp(self):
        from tests.test_account_sql_routing import AccountSqlRoutingTests
        self.fixture=AccountSqlRoutingTests();self.fixture.setUp();self.addCleanup(self.fixture.doCleanups)
        self.store,self.gate=self.fixture.store,self.fixture.gate
        self.dashboard=self.fixture.remote.account_dashboard
        self.payload=dashboard_fixture();self.fail=None;self.after_send=None;self.calls=[]
        case=self
        def opener(*handlers):
            self.assertEqual(handlers[0].proxies,{})
            self.assertTrue(handlers[1]._context.check_hostname)
            self.assertEqual(handlers[1]._context.verify_mode,ssl.CERT_REQUIRED)
            self.assertIsInstance(handlers[2],NoRedirect)
            class Open:
                def open(self,request,timeout):
                    case.assertEqual(timeout,90);case.assertEqual(request.get_method(),'GET')
                    case.calls.append(request)
                    if case.after_send:case.after_send()
                    if case.fail:raise case.fail
                    return Reply(json.dumps(case.payload).encode())
            return Open()
        self.store.opener=opener

    def drive(self,request):
        async def direct(function,*args,**kwargs):return function(*args,**kwargs)
        task=self.dashboard.relay(request)
        with patch('server.remote_data.run_in_threadpool',direct):
            try:task.send(None)
            except StopIteration as result:return result.value
        self.fail('Unexpected event-loop dependency')

    def test_live_dashboard_uses_personal_gateway_and_preserves_zero_and_unknown_separately(self):
        result=self.dashboard.request_dashboard({'source':'live','model':'YA70B30/YA70Pro'})
        self.assertEqual(self.calls[0].full_url,'https://gateway.example/api/workbench?source=live&model=YA70B30%2FYA70Pro')
        self.assertTrue(self.calls[0].get_header('Authorization').startswith('Bearer acct_'))
        self.assertEqual(result['kpis']['active_users']['value'],0)
        self.assertIsNone(result['kpis']['online_rate']['value'])
        self.assertEqual(result['home']['metrics'][0]['value'],0);self.assertIsNone(result['home']['metrics'][1]['value'])
        self.assertIsNone(result['home']['charts'][0]['points'][0]['value'])
        self.assertEqual(result['home']['charts'][0]['points'][1]['value'],0)
        self.assertEqual(result['source'],dict(mode='live',connected=True,label='服务器数据',origin='business-server'))

    def test_public_projector_strips_personal_records_private_keys_and_connection_metadata(self):
        result=self.dashboard.request_dashboard({})
        self.assertEqual(result['users'],[]);self.assertEqual(result['alerts'],[]);self.assertEqual(result['alert_distribution'],[])
        self.assertNotIn('PRIVATE',json.dumps(result))
        self.assertNotIn('database_url',result);self.assertNotIn('account_token',result)
        self.assertNotIn('private_user_id',result['kpis']['active_users'])

    def test_get_route_query_is_closed_and_demo_unknown_duplicates_or_detail_paths_never_relay(self):
        for path,method,query in [('/api/workbench','POST',b'source=live'),('/api/workbench/users/a','GET',b'source=live'),
                ('/api/sql/schema','GET',b''),('/api/workbench','GET',b'source=demo'),
                ('/api/workbench','GET',b'source=live&source=live'),('/api/workbench','GET',b'source=live&date_from=2026-01-01'),
                ('/api/workbench','GET',b'model=all&url=https%3A%2F%2Fevil.example'),
                ('/api/workbench','GET',b'model=%0d%0aHost%3aevil')]:
            with self.subTest(path=path,query=query):
                response=self.drive(self.fixture.request(path,method,query=query))
                self.assertEqual(response.status_code,400)
        self.assertEqual(self.calls,[])
        with self.assertRaises(AccountSqlError):self.dashboard.request_tool_data('/api/sql/schema','GET')

    def test_default_source_is_live_and_model_is_bounded(self):
        self.dashboard.request_dashboard({})
        self.assertTrue(self.calls[0].full_url.endswith('source=live&model=all'))
        for params in ({'model':'x'*65},{'model':''},{'model':'a\0b'},{'source':'unconfigured'}):
            with self.assertRaises(AccountSqlError):self.dashboard.request_dashboard(params)
        self.assertEqual(len(self.calls),1)

    def test_range_is_bounded_and_forwarded_without_accepting_old_server_period(self):
        from server.remote_data import dashboard_query
        for invalid in ('0','8','31','07','',True,14,None):
            with self.subTest(days=invalid),self.assertRaises(AccountSqlError):dashboard_query({'days':invalid})
        response=self.drive(self.fixture.request('/api/workbench',query=b'days=14&days=30'))
        self.assertEqual(response.status_code,400)
        with patch.object(self.dashboard,'_failure') as failure:
            with self.assertRaises(AccountSqlError) as caught:self.dashboard.request_dashboard({'days':'14'})
            self.assertEqual(caught.exception.code,'feature_upgrade_required');failure.assert_not_called()
        self.assertTrue(self.calls[-1].full_url.endswith('days=14'))
        self.payload['period']['start_date']='2026-11-03'
        packet=self.dashboard.request_dashboard({'days':'30'})
        self.assertEqual(packet['period']['start_date'],'2026-11-03')

    def test_old_server_range_rejection_does_not_invalidate_account_or_dashboard(self):
        for status in (400,409,422):
            self.fail=HTTPError('https://gateway.example/api/workbench',status,'PRIVATE',{},io.BytesIO(b'PRIVATE'))
            with patch.object(self.dashboard,'_failure') as failure:
                response=self.drive(self.fixture.request('/api/workbench',query=b'days=14'))
                self.assertEqual(response.status_code,409)
                self.assertEqual(json.loads(response.body)['error']['code'],'feature_upgrade_required')
                failure.assert_not_called()
            self.assertTrue(self.gate.status()['authenticated'])

    def test_http_errors_never_fall_back_to_local_database_or_demo(self):
        for status in (403,404,503):
            self.fail=HTTPError('https://gateway.example/api/workbench',status,'PRIVATE',{},io.BytesIO(b'PRIVATE_DSN'))
            with patch('agent_core.workbench.dashboard',side_effect=AssertionError('No local/demo fallback')):
                response=self.drive(self.fixture.request('/api/workbench',query=b'source=live&model=all'))
            self.assertEqual(response.status_code,status)
            self.assertNotIn('PRIVATE',response.body.decode());self.assertTrue(self.gate.status()['authenticated'])
            self.assertIs(self.fixture.remote.dashboard_remote_data,self.dashboard)

    def test_nonlive_upstream_and_nan_metrics_fail_without_fabricating_zero(self):
        for source in ({'mode':'demo','connected':False},{'mode':'unconfigured','connected':False}):
            self.payload['source']=source
            with self.assertRaises(AccountSqlError) as caught:self.dashboard.request_dashboard({'source':'live'})
            self.assertEqual(caught.exception.code,'dashboard_unavailable')
        self.payload=dashboard_fixture();self.payload['home']['metrics'][0]['value']=float('nan')
        with self.assertRaisesRegex(AccountSqlError,'不符合要求'):self.dashboard.request_dashboard({'source':'live'})

    def test_late_old_account_result_or_401_cannot_escape_or_log_out_new_member(self):
        self.after_send=self.fixture.change_account
        self.fail=HTTPError('https://gateway.example/api/workbench',401,'PRIVATE',{},io.BytesIO(b'PRIVATE'))
        with self.assertRaises(AccountSqlError) as caught:self.dashboard.request_dashboard({'source':'live'})
        self.assertEqual(caught.exception.code,'settings_changed');self.assertTrue(self.gate.status()['authenticated'])
        self.assertEqual(self.store.status()['account']['user']['username'],'other')

    def test_changed_preference_discards_result_without_touching_login(self):
        self.after_send=lambda:self.store._write_routing(False)
        with self.assertRaises(AccountSqlError) as caught:self.dashboard.request_dashboard({'source':'live'})
        self.assertEqual(caught.exception.code,'settings_changed');self.assertTrue(self.gate.status()['authenticated'])
        self.assertIs(self.fixture.remote.dashboard_remote_data,self.fixture.base)

    def test_current_401_and_tls_revoke_but_temporary_outage_preserves_bounded_login(self):
        self.fail=URLError('PRIVATE_NETWORK')
        with self.assertRaises(AccountSqlError):self.dashboard.request_dashboard({'source':'live'})
        self.assertTrue(self.gate.status()['authenticated'])
        self.fail=ssl.SSLError('PRIVATE_CERT')
        with self.assertRaises(AccountSqlError):self.dashboard.request_dashboard({'source':'live'})
        self.assertFalse(self.gate.status()['authenticated'])

    def test_dashboard_capability_observation_does_not_enable_sql_or_revoke_login(self):
        revision=self.store.revision;value=self.store._read()
        self.store.record_data_probe(value,sql_enabled=True,sql_proposal_enabled=False,code='ready')
        self.dashboard.request_dashboard({'source':'live'})
        observed=self.store.status()['data_routing']
        self.assertTrue(observed['dashboard_enabled']);self.assertTrue(observed['sql_enabled'])
        self.assertFalse(observed['sql_proposal_enabled'])
        self.assertEqual(self.store.revision,revision);self.assertTrue(self.gate.status()['authenticated'])
        self.fail=HTTPError('https://gateway.example/api/workbench',403,'PRIVATE',{},io.BytesIO(b'PRIVATE'))
        with self.assertRaises(AccountSqlError):self.dashboard.request_dashboard({'source':'live'})
        observed=self.store.status()['data_routing']
        self.assertFalse(observed['dashboard_enabled']);self.assertTrue(observed['sql_enabled'])

    def test_base_deep_and_sql_sources_remain_separate_from_dashboard(self):
        self.assertEqual(self.fixture.remote.mode,self.fixture.base.mode)
        self.assertIs(self.fixture.remote.sql_remote_data,self.fixture.sql)
        self.assertIsNot(self.fixture.remote.sql_remote_data,self.fixture.remote.dashboard_remote_data)
        self.assertEqual(self.fixture.remote.status(),self.fixture.base.status())

    def test_legacy_dashboard_fixture_shape_projects_without_returning_synthetic_user_records(self):
        from agent_core.workbench import dashboard
        sample=dashboard({'source':['demo'],'model':['all']})
        sample['source']={'mode':'live','connected':True,'label':'fixture only'}
        projected=dashboard_projection(sample)
        self.assertEqual(projected['kpis'],sample['kpis']);self.assertEqual(projected['daily'],sample['daily'])
        self.assertEqual(projected['users'],[]);self.assertEqual(projected['alerts'],[])

    def test_real_aggregate_dashboard_four_products_pass_guard_proxy_and_frontend_contract(self):
        from agent_core.workbench import dashboard,SHANGHAI
        from agent_core.sql_access import SqlSettings
        root=Path(__file__).resolve().parents[1]
        tables=tuple((root/'deploy/gateway-linux/database-v1/templates/sql-tables.txt').read_text().splitlines())
        settings=SqlSettings('mysql://unused',allowed_tables=tables)
        executed=[]
        class Cursor:
            def __enter__(self):return self
            def __exit__(self,*args):pass
            def execute(self,sql,params=()):self.sql=sql;executed.append((sql,params))
            def fetchall(self):
                if 'information_schema.columns' in self.sql:
                    return [('record_date','varchar'),('userid','varchar'),('deviceid','varchar'),('snore_count','int'),('success_count','int')]
                if 'GROUP BY' in self.sql:return []
                return [(0,)]
        class Connection:
            def cursor(self):return Cursor()
            def close(self):pass
        projected=[]
        # Only the transport is fake: every product uses the real aggregate
        # dashboard, its existing SQL templates and the actual _rows AST guard.
        with patch('agent_core.live_dashboard.connect',side_effect=lambda _settings:Connection()):
            for model in ('all','YA50','YA43','YA46'):
                actual=dashboard({'source':['live'],'model':[model]},datetime(2026,12,2,tzinfo=SHANGHAI),
                                 settings=settings,aggregate_only=True)
                self.assertEqual(actual['source']['mode'],'live',model)
                self.payload=actual
                result=self.dashboard.request_dashboard({'source':'live','model':model})
                self.assertEqual(result['users'],[]);self.assertEqual(result['alerts'],[])
                self.assertEqual(result['kpis'],actual['kpis'],model)
                self.assertEqual(result.get('home'),actual.get('home'),model)
                projected.append(result)
        self.assertFalse(any('GROUP BY userid ORDER BY ahi' in sql for sql,_ in executed))
        script="import {validateDashboard} from './page_design/frontend/src/shared/logic.mjs';let input='';for await(const chunk of process.stdin)input+=chunk;for(const dashboard of JSON.parse(input))validateDashboard(dashboard,'live');process.stdout.write('FOUR_REAL_AGGREGATE_CONTRACTS_OK');"
        checked=subprocess.run(['node','--input-type=module','-e',script],input=json.dumps(projected),text=True,
                               capture_output=True,cwd=root,check=True)
        self.assertEqual(checked.stdout,'FOUR_REAL_AGGREGATE_CONTRACTS_OK')


if __name__=='__main__':unittest.main()
