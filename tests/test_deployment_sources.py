"""Fresh-checkout deployment packaging: source only, no server, database or model access."""
import ast
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
DEPLOY = ROOT / 'deploy/gateway-linux'


def packager():
    spec = importlib.util.spec_from_file_location('gateway_packager', DEPLOY / 'prepare.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class DeploymentSourceTests(unittest.TestCase):
    def test_complete_current_source_closure_and_exact_hashes_without_private_files(self):
        builder = packager()
        with tempfile.TemporaryDirectory() as temporary:
            archive = builder.build(Path(temporary) / 'output')
            with zipfile.ZipFile(archive) as payload:
                names = set(payload.namelist())
                manifest = json.loads(payload.read('app/SOURCE_SHA256.json'))
                self.assertEqual(names, {'app/' + name for name in manifest} | {'app/SOURCE_SHA256.json'})
                for name, digest in manifest.items():
                    data = payload.read('app/' + name)
                    self.assertEqual(hashlib.sha256(data).hexdigest(), digest)
                    self.assertNotIn('.env', name.split('/'))
                    self.assertFalse(name.endswith(('.sqlite3', '.db', '.zip', '.key')))
                    if name.endswith('.py'):
                        ast.parse(data.decode('utf-8-sig'), feature_version=(3, 10))
                for module in ('accounts', 'account_routes', 'feedback', 'feedback_routes', 'feedback_images', 'feedback_ai', 'feedback_ai_routes'):
                    self.assertIn('app/data_gateway/' + module + '.py', names)
                for module in ('feedback_details', 'mobile_feedback', 'app_feedback_sync',
                               'app_feedback_ai', 'app_feedback_analysis', 'weekly_analysis',
                               'manual_feedback_workflow', 'direct_feedback_workflow',
                               'feedback_lifecycle', 'manual_feedback_deletion'):
                    self.assertIn('app/data_gateway/' + module + '.py', names)
                for module in ('__init__', '__main__', 'store', 'sync', 'classification', 'service', 'routes', 'handling',
                               'presentation', 'translation', 'translation_store'):
                    self.assertIn('app/data_gateway/app_feedback_pipeline/' + module + '.py', names)
                self.assertIn('app/agent_core/sql_cache.py', names)
                self.assertIn('app/agent_core/dashboard_range.py', names)
                self.assertIn('app/agent_core/operations_overview.py', names)
                self.assertIn(b'Pillow==12.3.0', payload.read('app/requirements-linux.txt'))
                payload.extractall(Path(temporary) / 'isolated')
            app = Path(temporary) / 'isolated/app'
            # Actual import and middleware proof from the ZIP, with synthetic settings.
            env = dict(os.environ, PYTHONDONTWRITEBYTECODE='1', PYTHONPATH=str(app))
            imports = subprocess.run([sys.executable, '-c', 'import data_gateway.__main__, data_gateway.accounts, data_gateway.feedback, data_gateway.feedback_ai, data_gateway.feedback_ai_routes, data_gateway.feedback_images, data_gateway.feedback_lifecycle, data_gateway.manual_feedback_deletion, data_gateway.app_feedback_pipeline.__main__, data_gateway.app_feedback_pipeline.routes, data_gateway.app_feedback_pipeline.presentation, data_gateway.app_feedback_pipeline.translation, data_gateway.app_feedback_pipeline.translation_store, agent_core.sql_cache, agent_core.dashboard_range, agent_core.operations_overview'], cwd=app, env=env, capture_output=True, text=True, timeout=30)
            self.assertEqual(imports.returncode, 0, imports.stderr)
            result = subprocess.run([sys.executable, 'smoke_check.py'], cwd=app, env=env, capture_output=True, text=True, timeout=30)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_output_cannot_replace_source_or_existing_artifact(self):
        builder = packager()
        with self.assertRaises(ValueError): builder.build(DEPLOY / 'generated')
        with self.assertRaises(ValueError): builder.build(ROOT.parent / 'uncreated' / '..' / ROOT.name / 'generated')
        with tempfile.TemporaryDirectory() as temporary:
            output = Path(temporary) / 'one'
            builder.build(output)
            with self.assertRaises(FileExistsError): builder.build(output)

    def test_linked_output_ancestor_is_rejected_before_resolution(self):
        builder = packager()
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            (base / 'real').mkdir()
            try:
                (base / 'alias').symlink_to(base / 'real', target_is_directory=True)
            except NotImplementedError:
                self.skipTest('This platform does not implement filesystem symlinks')
            except OSError as error:
                if os.name == 'nt' and getattr(error, 'winerror', None) == 1314:
                    self.skipTest('Windows runner lacks the symlink creation privilege (1314)')
                raise
            with self.assertRaises(ValueError): builder.build(base / 'alias' / 'output')
            self.assertFalse((base / 'real' / 'output').exists())

    def test_historical_builders_fail_before_writing_payload(self):
        for name in ('feedback', 'feedback-v2', 'feedback-v3', 'database-v1', 'dashboard-v1'):
            result = subprocess.run([sys.executable, '-B', str(DEPLOY / name / 'prepare.py')], capture_output=True, text=True, timeout=10)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('historical packager', result.stderr)
            self.assertFalse((DEPLOY / name / 'app').exists())

    def test_delta_payloads_keep_contract_and_write_only_fresh_external_output(self):
        for name, archive_name in (('feedback-ai-v1', 'somnus-feedback-ai-upgrade.zip'), ('weekly-ai-v1', 'somnus-weekly-ai-upgrade.zip')):
            with tempfile.TemporaryDirectory() as temporary:
                output = Path(temporary) / 'delta'
                result = subprocess.run([sys.executable, '-B', str(DEPLOY / name / 'prepare.py'), '--output', str(output)], cwd=ROOT, capture_output=True, text=True, timeout=15)
                self.assertEqual(result.returncode, 0, result.stderr)
                with zipfile.ZipFile(output / archive_name) as payload:
                    hashes = json.loads(payload.read('SHA256SUMS.json'))
                    for file, digest in hashes.items(): self.assertEqual(hashlib.sha256(payload.read(file)).hexdigest(), digest)
                    self.assertIn('README.md', payload.namelist())
                    self.assertFalse(any('.env' in file.split('/') for file in payload.namelist()))
                self.assertFalse((DEPLOY / name / archive_name).exists())


if __name__ == '__main__': unittest.main()
