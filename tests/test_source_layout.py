"""Moving the layout contract must preserve fail-closed source checks."""
from contextlib import redirect_stdout
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from tools import check_source_layout


class SourceLayoutTests(unittest.TestCase):
    def inspect(self, *, missing=False, duplicate=False, unresolved=False, retired=False):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            target = root / 'page_design/frontend/src/feature/View.tsx'
            target.parent.mkdir(parents=True)
            (root / 'tools').mkdir()
            (root / 'tools/source-layout.json').write_text(json.dumps({'moves': {
                'page_design/frontend/src/View.tsx': 'page_design/frontend/src/feature/View.tsx'}, 'retired': ['legacy.py']}))
            if retired:
                (root / 'legacy.py').write_text('pass')
            if not missing:
                target.write_text("import './missing';" if unresolved else 'export const View = 1;')
            if duplicate:
                (target.parent.parent / 'View.tsx').write_text('export const old = 1;')
            output = io.StringIO()
            with patch.object(check_source_layout, 'ROOT', root), redirect_stdout(output):
                code = check_source_layout.check()
            return code, json.loads(output.getvalue())

    def test_missing_relocated_source_is_rejected(self):
        code, result = self.inspect(missing=True)
        self.assertEqual(code, 1)
        self.assertTrue(any('Missing relocated source:' in error for error in result['errors']))

    def test_old_flat_duplicate_is_rejected(self):
        code, result = self.inspect(duplicate=True)
        self.assertEqual(code, 1)
        self.assertTrue(any('Duplicate old flat source:' in error for error in result['errors']))

    def test_retired_entry_point_cannot_be_reintroduced(self):
        code, result = self.inspect(retired=True)
        self.assertEqual(code, 1)
        self.assertTrue(any('Retired entry point reintroduced:' in error for error in result['errors']))

    def test_unresolved_feature_import_is_rejected(self):
        code, result = self.inspect(unresolved=True)
        self.assertEqual(code, 1)
        self.assertTrue(any('Unresolved import' in error for error in result['errors']))


if __name__ == '__main__':
    unittest.main()
