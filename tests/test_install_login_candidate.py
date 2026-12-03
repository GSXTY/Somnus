from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from tools import install_login_candidate as update


class CandidateTransactionTests(unittest.TestCase):
    def setUp(self):
        temporary=tempfile.TemporaryDirectory();self.addCleanup(temporary.cleanup)
        self.root=Path(temporary.name);self.app=self.root/'app';self.backend=self.root/'candidate-backend'
        for path,data in {'app/Somnus.exe':b'product','app/resources/app.asar':b'old-archive',
                'app/resources/backend/SomnusBackend.exe':b'old-backend','app/resources/backend/.env':b'SYNTHETIC_PRIVATE_CONFIG',
                'app/resources/bundles/somnus-home/dist/client.js':b'protected-home',
                'candidate-backend/SomnusBackend.exe':b'new-backend','candidate.asar':b'new-archive','source.py':b'# synthetic source'}.items():
            target=self.root/path;target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(data)
        update.save(self.root/'backend.json',{'backend':str(self.backend),'fresh_build':True,
            'frozen_code_matches_current_source':True,'verified_modules':sorted(update.REQUIRED),
            'source_hashes':{str(self.root/'source.py'):update.sha(self.root/'source.py')}})
        update.save(self.root/'manifest.json',{'SomnusBackend.exe':update.sha(self.backend/'SomnusBackend.exe')})
        update.save(self.root/'asar.json',{'source_hashes':{},'staged_sha256':update.sha(self.root/'candidate.asar'),
            'before_sha256':update.sha(self.app/'resources/app.asar')})

    def plan(self):
        return update.plan(self.app,self.root/'transaction',self.root/'backend.json',self.root/'manifest.json',
                           self.root/'candidate.asar',self.root/'asar.json')

    def test_apply_and_explicit_rollback_only_change_verified_files(self):
        plan=self.plan();self.assertEqual(len(plan['files']),2)
        protected=dict(plan['protected_files']);update.apply(plan)
        self.assertEqual((self.app/'resources/app.asar').read_bytes(),b'new-archive')
        self.assertEqual(update.snapshot(self.app,{item['relative'] for item in plan['files']},plan['protected_backend_paths']),protected)
        update.rollback(plan)
        self.assertEqual((self.app/'resources/app.asar').read_bytes(),b'old-archive')
        self.assertEqual((self.app/'resources/backend/SomnusBackend.exe').read_bytes(),b'old-backend')

    def test_source_or_protected_file_change_aborts_before_replacement(self):
        plan=self.plan();(self.root/'source.py').write_bytes(b'# changed source')
        with self.assertRaisesRegex(ValueError,'source changed'):
            update.apply(plan)
        self.assertEqual((self.app/'resources/app.asar').read_bytes(),b'old-archive')

    def test_partial_install_failure_rolls_back_both_backend_and_archive(self):
        plan=self.plan();original=update.os.replace
        def fail_archive(source,destination):
            if str(source).find('.candidate-')>=0 and Path(destination).name=='app.asar':
                raise OSError('synthetic locked archive')
            return original(source,destination)
        with patch.object(update.os,'replace',side_effect=fail_archive):
            with self.assertRaises(OSError):update.apply(plan)
        self.assertEqual((self.app/'resources/backend/SomnusBackend.exe').read_bytes(),b'old-backend')
        self.assertEqual((self.app/'resources/app.asar').read_bytes(),b'old-archive')

    def test_targets_cannot_modify_config_plugins_or_escape_app(self):
        for value in ('../outside','resources/backend/.env','resources/bundles/somnus-home/dist/client.js'):
            with self.assertRaises(ValueError):update.target(self.app,value)

    def test_overlapping_candidate_source_hashes_must_agree(self):
        receipt=self.root/'asar.json'
        import json
        value=json.loads(receipt.read_text())
        value['source_hashes']={str(self.root/'source.py'):'0'*64}
        update.save(receipt,value)
        with self.assertRaisesRegex(ValueError,'receipts disagree'):self.plan()

    def test_bounded_protection_preserves_plugins_config_and_backend_without_runtime_enumeration(self):
        runtime=self.app/'resources/runtime/primary-runtime/large-dependency.bin'
        runtime.parent.mkdir(parents=True);runtime.write_bytes(b'untouched dependency')
        plan=self.plan()
        self.assertEqual(plan['protection_policy']['version'],2)
        self.assertIn('resources/backend/.env',plan['protected_files'])
        self.assertIn('resources/bundles/somnus-home/dist/client.js',plan['protected_files'])
        self.assertNotIn(runtime.relative_to(self.app).as_posix(),plan['protected_files'])
        with self.assertRaises(ValueError):update.target(self.app,runtime.relative_to(self.app))
        update.apply(plan);self.assertEqual(runtime.read_bytes(),b'untouched dependency')


if __name__=='__main__':unittest.main()
