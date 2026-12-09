from copy import deepcopy
import unittest

from agent_core.operations_overview import attach_operations, operations_overview


def sample():
    return dict(source=dict(mode='live', connected=True),
                period=dict(start_date='2026-12-01', end_date='2026-12-07'),
                daily=[dict(date='2026-12-01', active_users=2, treatment_hours=6),
                       dict(date='2026-12-02', active_users=2, treatment_hours=10),
                       dict(date='2026-12-03', active_users=8, treatment_hours=None),
                       dict(date='2026-12-04', active_users=None, treatment_hours=40)],
                users=[dict(id='PRIVATE_UID')],
                operations=dict(capabilities=dict(user_analysis=True), private='DO_NOT_TRUST'))


class OperationsOverviewTests(unittest.TestCase):
    def test_partial_totals_are_person_days_not_period_users(self):
        result = operations_overview(sample())
        metrics = {item['key']: item for item in result['summary']}
        self.assertEqual(metrics['reporting_person_days']['value'], 12)
        self.assertEqual(metrics['reporting_person_days']['unit'], '人日')
        self.assertEqual(metrics['reported_hours']['value'], 56)
        self.assertEqual(metrics['reported_hours']['known_days'], 3)
        self.assertFalse(result['coverage']['complete'])
        self.assertFalse(result['capabilities']['user_analysis'])

    def test_average_uses_exact_same_known_day_pairs(self):
        result = operations_overview(sample())
        mean = next(item for item in result['summary'] if item['key'] == 'mean_person_day_hours')
        self.assertEqual(mean['value'], 4)
        self.assertEqual(mean['known_days'], 2)
        self.assertEqual(mean['total_days'], 7)

    def test_incoherent_zero_users_with_positive_hours_blocks_period_average(self):
        packet = sample()
        packet['daily'] = [dict(date='2026-12-01', active_users=0, treatment_hours=10),
                           dict(date='2026-12-02', active_users=2, treatment_hours=4)]
        result = operations_overview(packet)
        self.assertIsNone(result['summary'][2]['value'])
        self.assertIn('人数为零', result['summary'][2]['note'])

    def test_confirmed_success_count_sums_but_success_rate_does_not(self):
        packet = sample()
        packet['home'] = dict(charts=[
            dict(label='设备上报成功次数', unit='次', points=[dict(date='2026-12-01', value=5)]),
            dict(label='设备上报成功率', unit='%', points=[dict(date='2026-12-01', value=98)])])
        result = operations_overview(packet)
        self.assertEqual(len(result['summary']), 1)
        self.assertEqual(result['summary'][0]['value'], 5)
        self.assertEqual(result['summary'][0]['unit'], '次')

    def test_missing_negative_zero_and_zero_denominator_are_distinct(self):
        packet = sample()
        packet['daily'] = [dict(date='2026-12-01', active_users=0, treatment_hours=0),
                           dict(date='2026-12-02', active_users=-1, treatment_hours=float('nan'))]
        result = operations_overview(packet)
        self.assertEqual(result['daily']['rows'][0]['values'], dict(active_users=0, treatment_hours=0, mean_hours=None))
        self.assertEqual(result['daily']['rows'][1]['values'], dict(active_users=None, treatment_hours=None, mean_hours=None))
        self.assertIsNone(result['daily']['rows'][2]['values']['active_users'])
        self.assertIsNone(result['summary'][2]['value'])

    def test_duplicate_dates_remain_unknown_not_double_counted(self):
        packet = sample()
        packet['daily'].append(deepcopy(packet['daily'][0]))
        result = operations_overview(packet)
        self.assertIsNone(result['daily']['rows'][0]['values']['active_users'])

    def test_product_specific_charts_keep_units_without_inventing_history(self):
        packet = sample()
        packet['home'] = dict(metrics=[dict(label='上报设备', value=9, unit='台')], charts=[
            dict(label='每日上报用户', unit='人', points=[dict(date='2026-12-01', value=3)]),
            dict(label='设备上报鼾声次数', unit='次', points=[dict(date='2026-12-01', value=16)]),
        ])
        result = operations_overview(packet)
        self.assertEqual([item['unit'] for item in result['summary']], ['人日', '次'])
        self.assertEqual(len(result['daily']['columns']), 2)
        self.assertFalse(any(item['unit'] == '台' for item in result['daily']['columns']))
        self.assertFalse(any('AHI' in item['label'] for item in result['daily']['columns']))

    def test_unavailable_and_demo_have_no_live_capability_extension(self):
        for source in (dict(mode='demo', connected=False), dict(mode='unconfigured', connected=False)):
            packet = dict(source=source)
            self.assertNotIn('operations', attach_operations(packet))

    def test_no_identifiers_or_upstream_capability_escalation_cross_projection(self):
        from server.remote_data import dashboard_projection
        from tests.test_account_dashboard_routing import dashboard_fixture
        packet = dashboard_fixture()
        packet['operations'] = dict(capabilities=dict(user_analysis=True), private='PRIVATE_UPSTREAM')
        result = dashboard_projection(packet)
        self.assertEqual(result['operations']['capabilities']['user_analysis'], False)
        self.assertNotIn('PRIVATE_UPSTREAM', str(result['operations']))
        self.assertEqual(result['users'], [])

    def test_only_declared_window_is_summarized_and_no_large_range_is_advertised(self):
        packet = sample()
        packet['daily'].append(dict(date='2026-11-30', active_users=99999, treatment_hours=99999))
        result = operations_overview(packet)
        self.assertNotIn('99999', str(result))
        packet['period']['start_date'] = '2026-10-01'
        result = operations_overview(packet)
        self.assertEqual(result['daily']['rows'], [])
        self.assertFalse(result['capabilities']['custom_date_range'])

    def test_invalid_dates_booleans_unknown_units_and_tied_peaks(self):
        packet = sample()
        packet['period']['start_date'] = 'not-a-date'
        self.assertEqual(operations_overview(packet)['coverage']['period_total_days'], 0)
        packet = sample()
        packet['daily'][0]['active_users'] = True
        self.assertIsNone(operations_overview(packet)['daily']['rows'][0]['values']['active_users'])
        packet['home'] = dict(charts=[dict(label='每日上报用户', unit='人', points=[
            dict(date='2026-12-01', value=3), dict(date='2026-12-02', value=3)]),
            dict(label='Unknown nonadditive', unit='%', points=[dict(date='2026-12-01', value=98)])])
        result = operations_overview(packet)
        self.assertEqual(len(result['summary']), 1)
        self.assertIn('并列', result['observations'][0]['text'])


if __name__ == '__main__':
    unittest.main()
