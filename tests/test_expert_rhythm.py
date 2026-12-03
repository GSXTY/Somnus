"""Published report rhythm projection, without invoking Detector or modifying user data."""
import json
from pathlib import Path
from types import SimpleNamespace
import tempfile
import unittest
from unittest.mock import patch
from server import expert_runs


class ReportRhythmTests(unittest.TestCase):
    def packet(self, data):
        with tempfile.TemporaryDirectory() as temporary:
            report = Path(temporary) / 'comparison.html'
            report.write_text('<script id="data" type="application/json">' + json.dumps(data) + '</script>', encoding='utf-8')
            run = SimpleNamespace(report=report, id='synthetic', source_sha256='synthetic')
            with patch.object(expert_runs, 'get', return_value=run):
                return expert_runs.analysis('synthetic')

    def test_peak_cycle_fields_are_projected_without_reclassification(self):
        cycle = dict(candidate_cycle_id=1, segment=2, start_s=4, end_s=8, interval_s=4,
                     candidate_valid=True, unused='not needed')
        packet = self.packet(dict(peak_cycles=[cycle], features=[]))
        expected = {key: value for key, value in cycle.items() if key != 'unused'}
        self.assertEqual(packet['peak_cycles'], [expected])

    def test_absent_and_explicit_empty_remain_distinct(self):
        self.assertNotIn('peak_cycles', self.packet(dict(features=[])))
        self.assertEqual(self.packet(dict(peak_cycles=[], features=[]))['peak_cycles'], [])


if __name__ == '__main__':
    unittest.main()
