"""Deployment defaults stay profile-owned and fail closed without weakening TLS."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import ssl
import tempfile
import time
import unittest
from unittest.mock import patch

from server.business_connection import BusinessConnection
from server.business_defaults import BusinessDefaults, ORIGIN, SHA256, VERSION, RESOURCE_ROOT


class BusinessDefaultsTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.profile = Path(self.tmp.name) / 'profile'
        self.defaults = BusinessDefaults()
        self.connection = BusinessConnection(self.profile, defaults=self.defaults)

    def legacy(self, value):
        self.connection.folder.mkdir(parents=True)
        self.connection.file.write_text(json.dumps(value), encoding='utf-8')

    def test_public_certificate_identity_san_and_validity(self):
        pem = self.defaults.certificate_pem()
        self.assertEqual(hashlib.sha256(ssl.PEM_cert_to_DER_cert(pem)).hexdigest(), SHA256)
        decoded = ssl._ssl._test_decode_cert(str(RESOURCE_ROOT / 'business-server-v1.pem'))
        self.assertIn(('IP Address', '47.107.87.88'), decoded['subjectAltName'])
        self.assertLess(ssl.cert_time_to_seconds(decoded['notBefore']), time.time())
        self.assertGreater(ssl.cert_time_to_seconds(decoded['notAfter']), time.time())
        self.assertNotIn('PRIVATE KEY', pem)

    def test_first_profile_receives_account_origin_but_no_credentials_or_pem(self):
        value = self.connection.status()
        self.assertEqual(value['url'], ORIGIN)
        self.assertEqual(value['auth_mode'], 'account')
        self.assertEqual(value['certificate_sha256'], SHA256)
        self.assertFalse(value['token_saved'])
        self.assertFalse(value['account']['authenticated'])
        raw = json.loads(self.connection.file.read_text())
        self.assertEqual(raw['default_trust_version'], VERSION)
        self.assertNotIn('certificate_pem', raw)
        self.assertNotIn('token_encrypted', raw)
        self.assertEqual(BusinessConnection(self.profile, defaults=self.defaults).status()['url'], ORIGIN)
        self.assertEqual(BusinessConnection(self.profile / 'plain').status()['url'], '')

    def test_old_custom_configuration_is_not_rewritten(self):
        value = dict(version=1, url='https://custom.example:9443', auth_mode='account')
        self.legacy(value)
        before = self.connection.file.read_bytes()
        self.assertEqual(self.connection.status()['url'], value['url'])
        self.assertEqual(self.connection.file.read_bytes(), before)
        self.assertEqual(self.connection.status()['certificate_sha256'], '')
        self.assertNotIn('default_trust_version', self.connection._read())

    def test_same_origin_upgrade_uses_builtin_trust_but_imported_certificate_wins(self):
        self.legacy(dict(version=1, url=ORIGIN, auth_mode='account'))
        self.assertEqual(self.connection.status()['certificate_sha256'], SHA256)
        self.connection.import_certificate(dict(pem=self.defaults.certificate_pem(), name='user-selected.pem'))
        self.assertNotIn('default_trust_version', self.connection._read())
        with patch.object(self.defaults, 'certificate_pem', side_effect=AssertionError('must not load default')):
            self.assertEqual(self.connection.status()['certificate_name'], 'user-selected.pem')
            self.connection.tls_context(self.connection._read())

    def test_clear_delete_and_corruption_are_not_silently_reinitialized(self):
        self.connection.status()
        self.connection.clear()
        self.assertEqual(self.connection.status()['url'], '')
        self.assertEqual(BusinessConnection(self.profile, defaults=self.defaults).status()['url'], '')
        self.connection.file.unlink()
        with self.assertRaisesRegex(ValueError, 'configuration_unavailable'):
            self.connection.status()
        self.connection.file.write_text('{broken')
        with self.assertRaisesRegex(ValueError, 'configuration_unavailable'):
            self.connection.status()
        shutil.rmtree(self.connection.folder)
        with self.assertRaisesRegex(ValueError, 'configuration_unavailable'):
            self.connection.status()

    def test_invalid_legacy_config_is_preserved_without_bootstrap_marker(self):
        self.legacy(dict(version=1, url='http://47.107.87.88'))
        before = self.connection.file.read_bytes()
        with self.assertRaisesRegex(ValueError, 'configuration_unavailable'):
            self.connection.status()
        self.assertEqual(self.connection.file.read_bytes(), before)
        self.assertFalse(self.connection.bootstrap_file.exists())

    def test_failed_initial_write_leaves_marker_and_requires_explicit_repair(self):
        with patch.object(self.connection, '_write', side_effect=OSError('synthetic write failure')):
            with self.assertRaisesRegex(ValueError, 'configuration_unavailable'):
                self.connection.status()
        self.assertTrue(self.connection.bootstrap_file.exists())
        with self.assertRaisesRegex(ValueError, 'configuration_unavailable'):
            self.connection.status()

    def test_origin_switch_removes_builtin_trust_and_does_not_follow_redirects(self):
        self.connection.status()
        self.connection.save(dict(url='https://custom.example', auth_mode='account'))
        self.assertNotIn('default_trust_version', self.connection._read())
        self.assertEqual(self.connection.status()['certificate_sha256'], '')
        context = self.connection.tls_context(self.connection._read())
        self.assertNotIn(ssl.PEM_cert_to_DER_cert(self.defaults.certificate_pem()), context.get_ca_certs(binary_form=True))
        self.connection.save(dict(url=ORIGIN, auth_mode='account'))
        context = self.connection.tls_context(self.connection._read())
        self.assertIn(ssl.PEM_cert_to_DER_cert(self.defaults.certificate_pem()), context.get_ca_certs(binary_form=True))
        self.assertTrue(context.check_hostname)
        self.assertEqual(context.verify_mode, ssl.CERT_REQUIRED)
        with self.assertRaises(ssl.SSLError):
            self.connection.tls_context(dict(url='https://127.0.0.1', default_trust_version=VERSION))

    def test_missing_modified_or_wrong_version_resources_fail_closed(self):
        resources = Path(self.tmp.name) / 'resources'
        shutil.copytree(RESOURCE_ROOT, resources)
        defaults = BusinessDefaults(resources)
        defaults.certificate_pem()
        cert = resources / 'business-server-v1.pem'
        original = cert.read_text()
        cert.write_text(original.replace('MI', 'MA', 1))
        with self.assertRaisesRegex(ValueError, 'default_certificate_unavailable'):
            defaults.certificate_pem()
        cert.unlink()
        with self.assertRaisesRegex(ValueError, 'default_certificate_unavailable'):
            defaults.certificate_pem()
        cert.write_text(original)
        manifest = resources / 'business-server.json'
        value = json.loads(manifest.read_text()); value['origin'] = 'https://other.example'
        manifest.write_text(json.dumps(value))
        with self.assertRaisesRegex(ValueError, 'default_certificate_unavailable'):
            defaults.certificate_pem()

    def test_removed_or_damaged_custom_cert_is_not_replaced_with_default(self):
        self.legacy(dict(version=1, url=ORIGIN, certificate_name='custom.pem', certificate_sha256=SHA256))
        self.assertEqual(self.connection.status()['certificate_name'], 'custom.pem')
        self.assertNotIn('default_trust_version', self.connection._read())
        with self.assertRaises(ssl.SSLError):
            self.connection.tls_context(self.connection._read())

    def test_frozen_path_uses_module_relative_resources_and_spec_includes_both_files(self):
        root = Path(__file__).resolve().parents[1]
        frozen = Path(self.tmp.name) / '_internal/server/deployment'
        shutil.copytree(RESOURCE_ROOT, frozen)
        self.assertEqual(BusinessDefaults(frozen).metadata()['certificate_sha256'], SHA256)
        text = (root / 'desktop/electron_backend.spec').read_text(encoding='utf-8')
        self.assertIn("'server/deployment': ('business-server.json', 'business-server-v1.pem')", text)

    def test_only_the_managed_shared_windows_desktop_injects_the_deployment(self):
        from server.app import create_app
        with patch('server.app.sys.platform', 'win32'), patch.dict(os.environ, {'SHARE_MODE': ''}):
            app = create_app(data_dir=self.profile, session_mode='shared', managed_desktop=True, mcp_management=False)
            self.assertEqual(app.state.business_connection.status()['url'], ORIGIN)
            isolated = create_app(data_dir=self.profile / 'web', session_mode='isolated', managed_desktop=True, mcp_management=False)
            self.assertFalse(isolated.state.business_connection_enabled)
            self.assertFalse((self.profile / 'web/business-server-initialized.json').exists())


if __name__ == '__main__':
    unittest.main()
