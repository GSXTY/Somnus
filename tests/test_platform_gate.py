import hashlib
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from tools import platform_gate


class PlatformGateTests(unittest.TestCase):
    def test_real_frontend_producer_matches_gate_and_tampering_is_rejected(self):
        with tempfile.TemporaryDirectory(prefix='somnus-provenance-') as directory:
            root = Path(directory)
            frontend, output = root / 'page_design/frontend', root / 'page_design/web'
            names = ['package.json', 'pnpm-lock.yaml', 'tsconfig.json', 'vite.config.ts',
                     'build-manifest.mjs', 'index.html', 'login.html', 'scripts/make-embed.mjs',
                     'src/main.tsx', 'src/analysis/AnalysisView.tsx', 'public/brand.txt']
            for name in names:
                target = frontend / name
                target.parent.mkdir(parents=True, exist_ok=True)
                # Hash actual bytes: Windows line endings must not be normalized.
                target.write_bytes((name + '\r\nsource fixture\r\n').encode())
            (output / 'assets').mkdir(parents=True)
            (output / 'assets/main.js').write_bytes(b'console.log("fixture");\n')
            (output / 'index.html').write_text(
                '<html><head><script src="/workbench-assets/assets/main.js"></script></head><body></body></html>',
                encoding='utf-8')
            (output / 'login.html').write_text('<html><body>login fixture</body></html>', encoding='utf-8')
            producer = (platform_gate.ROOT / 'page_design/frontend/build-manifest.mjs').as_uri()
            subprocess.run(['node', '--input-type=module', '-e',
                            'const {frontendBuildManifest}=await import(process.argv[1]);'
                            'const plugin=frontendBuildManifest();'
                            'plugin.configResolved({root:process.argv[2],build:{outDir:process.argv[3]}});'
                            'await plugin.writeBundle();', producer, str(frontend), str(output)],
                           check=True, capture_output=True, text=True, encoding='utf-8', timeout=30)
            desktop = root / 'desktop/dsh_next'
            desktop.mkdir(parents=True)
            (desktop / 'upstream.json').write_text(json.dumps({'commit': 'a' * 40}), encoding='utf-8')
            (desktop / 'next-release.json').write_text(json.dumps({
                'commit': 'b' * 40, 'windowsInstallerSha256': 'c' * 64}), encoding='utf-8')
            manifest_file = output / 'build-manifest.json'
            manifest_bytes = manifest_file.read_bytes()
            manifest = json.loads(manifest_bytes)
            self.assertEqual([row['path'] for row in manifest['source_files']], sorted(names))
            with patch.object(platform_gate, 'ROOT', root):
                result = platform_gate.validate_assets()
                self.assertEqual(result['frontend_source_fingerprint'], manifest['source_fingerprint'])
                with self.subTest('login source changes require rebuilding'):
                    original = (frontend / 'login.html').read_bytes()
                    (frontend / 'login.html').write_bytes(original + b'changed')
                    with self.assertRaisesRegex(ValueError, 'does not match current source'):
                        platform_gate.validate_assets()
                    (frontend / 'login.html').write_bytes(original)
                with self.subTest('omitting login provenance cannot bypass the gate'):
                    rows = [row for row in manifest['source_files'] if row['path'] != 'login.html']
                    forged = dict(manifest, source_files=rows, source_fingerprint=hashlib.sha256(
                        ''.join(row['path'] + chr(0) + row['sha256'] + '\n' for row in rows).encode()).hexdigest())
                    manifest_file.write_text(json.dumps(forged), encoding='utf-8')
                    with self.assertRaisesRegex(ValueError, 'does not match current source'):
                        platform_gate.validate_assets()
                    manifest_file.write_bytes(manifest_bytes)
                with self.subTest('built asset changes are still rejected'):
                    (output / 'assets/main.js').write_bytes(b'altered asset')
                    with self.assertRaisesRegex(ValueError, 'assets changed or are incomplete'):
                        platform_gate.validate_assets()

    def test_current_source_and_complete_groups_are_mandatory(self):
        report = {'schema_version': 1, 'ok': True, 'fingerprint': 'current',
                  'checks': [{'id': suite[0], 'ok': True} for suite in platform_gate.SUITES]}
        with patch.object(platform_gate, 'fingerprint', return_value=('current', {})), patch.object(platform_gate, 'validate_assets', return_value={}):
            self.assertTrue(platform_gate.verify(report))
            with self.assertRaises(ValueError):
                platform_gate.verify(dict(report, checks=[]))
        with patch.object(platform_gate, 'fingerprint', return_value=('changed', {})), patch.object(platform_gate, 'validate_assets', return_value={}):
            with self.assertRaises(ValueError):
                platform_gate.verify(report)

    def test_assets_are_checked_not_only_manifest_presence(self):
        with patch.object(platform_gate, 'validate_assets', side_effect=ValueError('changed assets')):
            report = {'schema_version': 1, 'ok': True, 'fingerprint': 'current',
                      'checks': [{'id': suite[0], 'ok': True} for suite in platform_gate.SUITES]}
            with self.assertRaisesRegex(ValueError, 'changed assets'):
                platform_gate.verify(report)
