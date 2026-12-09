"""Report absence, product semantics, and old/new aggregate gateway contracts."""
from datetime import datetime
import unittest
from unittest.mock import patch

from agent_core.analytics import SHANGHAI
from agent_core.live_dashboard import snapshot, ya50_snapshot, snore_product_snapshot
from agent_core.sql_access import SqlSettings
from agent_core.workbench import dashboard
from server.remote_data import AccountSqlError, dashboard_projection
from tests.test_account_dashboard_routing import dashboard_fixture


NOW = datetime(2026, 12, 7, tzinfo=SHANGHAI)
SETTINGS = SqlSettings('mysql://unused', allowed_tables=(
    'resp_statistics_ya70', 'resp_statistics', 'statistics_ya43', 'statistics_ya46'))


class ProductSemanticsTests(unittest.TestCase):
    def ya70(self, daily):
        queries = []
        def rows(settings, sql, params=()):
            queries.append(sql)
            if 'GROUP BY recorde_date' in sql:
                return daily
            return [(0,)]
        with patch('agent_core.live_dashboard._rows', side_effect=rows):
            result = snapshot(SETTINGS, NOW, aggregate_only=True)
        return result, queries

    def test_missing_report_day_is_unknown_not_zero_usage(self):
        result, queries = self.ya70([])
        self.assertIsNone(result['kpis']['active_users']['value'])
        self.assertIsNone(result['kpis']['treatment_hours']['value'])
        self.assertIsNone(result['kpis']['reported_events']['value'])
        self.assertIsNone(result['active_change'])
        self.assertTrue(all(row['active_users'] is None for row in result['daily']))
        self.assertTrue(any('COUNT(DISTINCT userid)' in sql for sql in queries))
        self.assertTrue(any('AVG(ahi)' in sql for sql in queries))

    def test_returned_zero_is_kept_distinct_from_absent_day(self):
        result, _ = self.ya70([('2026-12-06', 0, 0.0, 0)])
        self.assertEqual(result['daily'][-1]['active_users'], 0)
        self.assertEqual(result['kpis']['active_users']['value'], 0)
        self.assertIsNone(result['daily'][-2]['active_users'])

    def test_ya50_keeps_existing_user_day_algorithm_and_unknown_gaps(self):
        queries = []
        def rows(settings, sql, params=()):
            queries.append(sql)
            return [('2026-12-06', 2, 4.0, 1.2)] if 'AS report_days' in sql else []
        with patch('agent_core.live_dashboard._rows', side_effect=rows):
            result = ya50_snapshot(SETTINGS, NOW)
        self.assertEqual(result['kpis']['active_users']['value'], 2)
        self.assertIsNone(result['daily'][0]['active_users'])
        self.assertIn('呼吸事件指数', result['kpis']['avg_ahi']['label'])
        self.assertTrue(any('MAX(treat_time)' in sql and 'treat_time >= 1' in sql for sql in queries))

    def test_snore_products_have_their_own_units_not_ahi_and_keep_missing_unknown(self):
        def rows(settings, sql, params=()):
            if 'information_schema' in sql:
                return [('record_date', 'varchar'), ('userid', 'varchar'),
                        ('deviceid', 'varchar'), ('snore_count', 'int'), ('success_count', 'int')]
            return []
        with patch('agent_core.live_dashboard._rows', side_effect=rows):
            for model in ('YA43', 'YA46'):
                result = snore_product_snapshot(SETTINGS, NOW, model)
                self.assertTrue(all(metric['value'] is None for metric in result['home']['metrics']))
                self.assertTrue(all(point['value'] is None for chart in result['home']['charts'] for point in chart['points']))
                self.assertFalse(any('AHI' in metric['label'] for metric in result['home']['metrics']))
                self.assertEqual(any('成功次数' in metric['label'] for metric in result['home']['metrics']), model == 'YA43')

    def test_missing_local_summary_still_returns_truthful_live_metadata(self):
        def rows(settings, sql, params=()):
            if 'GROUP BY' in sql:
                return []
            return [(0,)]
        with patch('agent_core.live_dashboard._rows', side_effect=rows):
            result = dashboard({'source': ['live'], 'model': ['all']}, NOW, settings=SETTINGS, aggregate_only=True)
        self.assertEqual(result['product']['family'], 'ya70')
        self.assertEqual(result['metric_basis']['active_users'], 'reported_users')
        self.assertEqual(result['reporting']['completeness'], 'unknown')
        self.assertIsNone(result['reporting']['source_updated_at'])
        self.assertIsNone(result['kpis']['active_users']['value'])
        self.assertEqual(result['users'], [])

    def test_old_gateway_is_not_upgraded_to_an_unproven_basis_or_completeness(self):
        old = dashboard_fixture()
        result = dashboard_projection(old)
        for key in ('product', 'reporting', 'metric_basis'):
            self.assertNotIn(key, result)
        self.assertEqual(result['daily'][0]['active_users'], 0)
        self.assertNotIn('userid', result['daily'][0])

    def test_new_gateway_meta_is_allowlisted_and_unknown_gaps_survive(self):
        new = dashboard_fixture()
        new.update(product={'family': 'ya50', 'label': 'YA50', 'private': 'SECRET'},
                   reporting={'completeness': 'unknown', 'source_updated_at': None, 'missing_days': 'unknown'},
                   metric_basis={'active_users': 'users_with_usage', 'treatment_hours': 'user_day_max_minutes',
                                 'avg_ahi': 'user_day_mean_breath_event_index'})
        new['daily'][0]['active_users'] = None
        result = dashboard_projection(new)
        self.assertIsNone(result['daily'][0]['active_users'])
        self.assertEqual(result['product'], {'family': 'ya50', 'label': 'YA50'})
        self.assertEqual(result['metric_basis'], new['metric_basis'])
        self.assertNotIn('SECRET', str(result))

    def test_unrecognized_meta_cannot_claim_verified_completeness_or_clinical_basis(self):
        for key, value in [('product', {'family': 'other', 'label': 'Other'}),
                           ('reporting', {'completeness': 'complete', 'source_updated_at': None, 'missing_days': 'unknown'}),
                           ('metric_basis', {'avg_ahi': 'clinical_ahi'})]:
            new = dashboard_fixture()
            new[key] = value
            with self.assertRaises(AccountSqlError):
                dashboard_projection(new)


if __name__ == '__main__':
    unittest.main()
