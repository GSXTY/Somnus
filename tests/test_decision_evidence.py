import copy
import csv
import json
from pathlib import Path
import tempfile
import unittest
from server.decision_evidence import project


class DecisionEvidenceTests(unittest.TestCase):
    def test_projection_preserves_identity_zero_false_and_separates_metrics(self):
        audit = {'source_sha256': 'same', 'decisions': [{
            'candidate_id': 'Q1', 'source_candidate_id': 'Q1', 'source_candidate_ids': ['Q1', 'Q2'],
            'published_candidate_id': 'R1', 'status': 'uncertain', 'event_status': 'rejected',
            'start_s': 0, 'end_s': 12, 'formal_timing': {'valid': False, 'duration_lower_bound_s': 0},
            'final_metrics': {'flow_p95_minus_p5': 0},
            'source_candidate': {'candidate_id': 'Q1', 'start_s': 0, 'end_s': 12},
            'verification': {'verdict': 'uncertain', 'code': 'not_enough', 'evidence': {
                'reference': {'before': {'peak_median': 0, 'reference_quality_passed': False, 'lobes': [dict(secret='not needed')]}, 'after': None},
                'metrics': {'ac_rms': {'value': 0, 'remaining_fraction': 0, 'reference': 2}},
                'previous_verification': {'many': ['not needed']}, 'observed_core_duration_s': 0,
                'measured_weak_lobes': [{'start_s': 0, 'end_s': 1, 'excursion': 0, 'area': 99}],
            }}
        }], 'candidate_duration_admission': {'checks': [{
            'source_candidate_id': 'Q0', 'admitted': False, 'duration_lower_bound_s': 0,
            'screening_bounds_s': [0, 5], 'measurement_diagnostics': [{'route': 'raw', 'code': 'short', 'local_subject_supported': False, 'huge_tree': [1, 2]}],
            'measurements': [{'measurement_kind': 'raw', 'evidence': {'remaining_fractions': [0, .2]}}]
        }]}}
        original = copy.deepcopy(audit)
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'review_audit.json'
            path.write_text(json.dumps(audit), encoding='utf-8')
            before = path.read_bytes()
            packet = project(Path(folder), 'same')
            self.assertEqual(path.read_bytes(), before)
        self.assertEqual(audit, original)
        self.assertEqual(packet['decision_evidence_version'], 1)
        decision, screen = packet['decision_evidence']
        self.assertEqual(decision['published_candidate_id'], 'R1')
        self.assertEqual(decision['source_candidate_ids'], ['Q1', 'Q2'])
        self.assertIs(decision['formal_timing']['valid'], False)
        self.assertEqual(decision['final_metrics']['flow_p95_minus_p5'], 0)
        evidence = decision['verification']['evidence']
        self.assertIs(evidence['reference']['before']['reference_quality_passed'], False)
        self.assertNotIn('lobes', evidence['reference']['before'])
        self.assertNotIn('previous_verification', evidence)
        self.assertEqual(evidence['measured_weak_lobes'], [{'start_s': 0, 'end_s': 1, 'excursion': 0}])
        self.assertIs(screen['admitted'], False)
        self.assertEqual(screen['duration_lower_bound_s'], 0)
        self.assertNotIn('huge_tree', screen['measurement_diagnostics'][0])

    def test_old_csv_only_report_remains_available_without_fabricated_review(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'candidate_duration_screen.csv'
            with path.open('w', newline='', encoding='utf-8') as stream:
                writer = csv.DictWriter(stream, fieldnames=['source_candidate_id', 'admitted', 'observed_duration_s', 'screening_start_s', 'screening_end_s'])
                writer.writeheader()
                writer.writerow(dict(source_candidate_id='Q0', admitted=False, observed_duration_s=0, screening_start_s=0, screening_end_s=5))
            packet = project(Path(folder))
        self.assertEqual(packet['decision_evidence'][0]['admitted'], 'False')
        self.assertEqual(packet['decision_evidence'][0]['observed_duration_s'], '0')
        self.assertEqual(packet['decision_evidence'][0]['stage'], 'screening')

    def test_digest_mismatch_never_cross_associates_audit(self):
        with tempfile.TemporaryDirectory() as folder:
            (Path(folder) / 'review_audit.json').write_text(json.dumps({'source_sha256': 'other', 'decisions': [{'candidate_id': 'Q1'}]}), encoding='utf-8')
            self.assertEqual(project(Path(folder), 'same')['decision_evidence'], [])


if __name__ == '__main__':
    unittest.main()
