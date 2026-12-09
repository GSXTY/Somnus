"""A failed backend freeze cannot leave an older build marked as current."""
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import build_electron
from server.business_defaults import BUILD_INPUTS


class BackendBuildReceiptTests(unittest.TestCase):
    def test_relocated_platform_builders_keep_the_repository_root(self):
        from tools.build import build_macos, build_windows
        root = Path(__file__).resolve().parents[1]
        self.assertEqual(build_electron.ROOT, root)
        self.assertEqual(build_macos.ROOT, root)
        self.assertEqual(build_windows.ROOT, root)
        self.assertIs(build_electron.copy_notices, build_macos.copy_notices)

    def test_success_records_the_source_version_and_failure_invalidates_an_old_receipt(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            frontend = root / 'page_design/web'
            frontend.mkdir(parents=True)
            (frontend / 'index.html').write_text('fixture')
            for name in BUILD_INPUTS:
                target = root / name
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes((build_electron.ROOT / name).read_bytes())
            build = root / 'artifacts/build/electron'
            backend = build / 'backend/SomnusBackend'
            backend.mkdir(parents=True)
            receipt = backend / 'somnus-backend-build.json'
            with patch.object(build_electron, 'ROOT', root), patch.object(build_electron, 'BUILD', build):
                with patch.object(build_electron.subprocess, 'run') as run:
                    build_electron.build_backend()
                    run.assert_called_once()
                record = json.loads(receipt.read_text())
                self.assertEqual(record['sourceVersion'], build_electron.APP_VERSION)
                self.assertEqual(record['producer'], 'SomnusNext PyInstaller')
                self.assertEqual(record['businessDefaultsHashes'], build_electron.business_default_input_hashes(root))
                with patch.object(build_electron.subprocess, 'run', side_effect=subprocess.CalledProcessError(1, 'PyInstaller')):
                    with self.assertRaises(subprocess.CalledProcessError):
                        build_electron.build_backend()
                self.assertFalse(receipt.exists())
                def change_source(*args, **kwargs):
                    (root / 'server/deployment/business-server.json').write_text('changed during freeze')
                with patch.object(build_electron.subprocess, 'run', side_effect=change_source):
                    with self.assertRaisesRegex(RuntimeError, 'changed during backend freeze'):
                        build_electron.build_backend()
                self.assertFalse(receipt.exists())


if __name__ == '__main__':
    unittest.main()
