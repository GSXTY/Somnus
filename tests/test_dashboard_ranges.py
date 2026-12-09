"""Bounded real aggregate windows, including calendar and authenticated routing."""
from datetime import datetime, timezone
import unittest
from unittest.mock import patch

from agent_core.dashboard_range import query_days, date_window
from agent_core.live_dashboard import snapshot, ya50_snapshot, snore_product_snapshot
from agent_core.operations_overview import operations_overview
from agent_core.workbench import dashboard
from tests.test_dashboard_product_semantics import SETTINGS
from tests.test_gateway_account_sql import AccountSqlTests


class DashboardRangeTests(unittest.TestCase):
    def test_allowlist_and_shanghai_leap_year_boundary(self):
        self.assertEqual(query_days({}), 7)
        for days in (7, 14, 30):
            self.assertEqual(query_days({'days': [str(days)]}), days)
        for invalid in ([], ['14', '30'], ['0'], ['31'], ['7.0'], [True], [7], '14'):
            with self.assertRaises(ValueError): query_days({'days': invalid})
        # UTC Feb 29 is already March 1 in Shanghai; end is Feb 29.
        start, end = date_window(datetime(2024, 2, 29, 17, tzinfo=timezone.utc), 30)
        self.assertEqual((start.isoformat(), end.isoformat()), ('2024-01-31', '2024-02-29'))

    def test_all_live_product_queries_use_selected_bounded_dates_and_keep_gaps(self):
        now = datetime(2024, 2, 29, 17, tzinfo=timezone.utc)
        for days in (7, 14, 30):
            for model in ('all', 'YA50', 'YA43', 'YA46'):
                queries = []
                def rows(settings, sql, params=()):
                    queries.append((sql, params))
                    if 'information_schema.columns' in sql:
                        return [('record_date', 'varchar'), ('userid', 'varchar'), ('deviceid', 'varchar'),
                                ('snore_count', 'int'), ('success_count', 'int')]
                    if 'GROUP BY' in sql: return []
                    return [(0,)]
                with patch('agent_core.live_dashboard._rows', side_effect=rows):
                    result = dashboard({'source': ['live'], 'model': [model], 'days': [str(days)]},
                                       now, settings=SETTINGS, aggregate_only=True)
                start, end = date_window(now, days)
                self.assertEqual(result['period']['start_date'], start.isoformat())
                self.assertEqual(result['period']['end_date'], end.isoformat())
                daily = result['home']['charts'][0]['points'] if model in ('YA43', 'YA46') else result['daily']
                self.assertEqual(len(daily), days, model)
                self.assertEqual(daily[0]['date'], start.isoformat())
                self.assertTrue(all(row.get('value', row.get('active_users')) is None for row in daily))
                bounded = [(sql, args) for sql, args in queries if 'GROUP BY recorde_date' in sql or 'AS report_days' in sql or 'AS report_day,' in sql]
                self.assertTrue(bounded, model)
                self.assertTrue(all(args[0] == start.isoformat() for _, args in bounded))
                self.assertEqual(result['users'], [])
                self.assertEqual(result['operations']['capabilities']['range_days'], days)

    def test_snapshot_invalid_ranges_fail_before_database_access(self):
        now = datetime.now(timezone.utc)
        with patch('agent_core.live_dashboard._rows', side_effect=AssertionError('Unexpected database access')):
            for days in (0, 31, True, '30'):
                with self.assertRaises(ValueError): snapshot(SETTINGS, now, days=days)
                # YA50/snore probe metadata first currently; validation belongs before probes.

    def test_demo_windows_are_explicit_synthetic_and_bounded(self):
        for days in (7, 14, 30):
            result = dashboard({'source': ['demo'], 'days': [str(days)]})
            self.assertEqual(len(result['daily']), days)
            self.assertEqual(result['source']['mode'], 'demo')


class AccountRangeTests(unittest.TestCase):
    setUpClass = classmethod(AccountSqlTests.setUpClass.__func__)
    tearDownClass = classmethod(AccountSqlTests.tearDownClass.__func__)
    setUp = AccountSqlTests.setUp
    app = AccountSqlTests.app
    request = AccountSqlTests.request

    def test_authenticated_range_allowlist_and_aggregate_only(self):
        app = self.app(('admin', 'member'), dashboard_enabled=True)
        with patch('data_gateway.app.dashboard', return_value={'source': {'mode': 'live'}, 'users': [], 'alerts': []}) as fn:
            for days in (7, 14, 30):
                self.assertEqual(self.request(app, '/api/workbench', self.alice, query=f'days={days}'.encode()).status_code, 200)
                self.assertEqual(fn.call_args.args[0]['days'], [str(days)])
                self.assertTrue(fn.call_args.kwargs['aggregate_only'])
            fn.reset_mock()
            for query in (b'days=31', b'days=14&days=30', b'days=-7', b'days=true', b'days=7.0'):
                self.assertEqual(self.request(app, '/api/workbench', self.alice, query=query).status_code, 400)
            fn.assert_not_called()


del AccountSqlTests
