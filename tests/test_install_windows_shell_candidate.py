from pathlib import Path
import tempfile,unittest
from unittest.mock import patch
from tools import install_windows_shell_candidate as update

class WindowsShellTransactionTests(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory();self.addCleanup(temp.cleanup);self.root=Path(temp.name);self.app=self.root/'app'
        for name,data in {'app/Somnus.exe':b'product','app/resources/app.asar':b'old-core','app/resources/somnus/desktop-tray.cjs':b'old-tray',
            'app/resources/backend/SomnusBackend.exe':b'unchanged-backend','app/resources/backend/.env':b'PRIVATE_SYNTHETIC',
            'app/resources/bundles/somnus-documents/dist/client.js':b'unchanged-documents','candidate.asar':b'new-core',
            'tray.cjs':b'new-tray','tray-source.cjs':b'new-tray','source.tsx':b'approved source'}.items():
            path=self.root/name;path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(data)
        update.save(self.root/'asar.json',dict(before_sha256=update.sha(self.app/'resources/app.asar'),staged_sha256=update.sha(self.root/'candidate.asar'),
            preserved_entries_verified=True,source_hashes={str(self.root/'source.tsx'):update.sha(self.root/'source.tsx')},
            modules={'dsh/node_modules/@deepseek-ai/dsh-client-ui-plugin-manager/lib/client.js':'0'*64,'lib/task-notifications.mjs':'1'*64}))
    def plan(self):return update.plan(self.app,self.root/'transaction',self.root/'candidate.asar',self.root/'asar.json',self.root/'tray.cjs',self.root/'tray-source.cjs')
    def test_two_file_apply_and_verified_rollback_preserve_backend_config_plugins(self):
        plan=self.plan();self.assertEqual(len(plan['files']),2);protected=dict(plan['protected_files']);update.apply(plan)
        self.assertEqual((self.app/'resources/app.asar').read_bytes(),b'new-core');self.assertEqual((self.app/'resources/somnus/desktop-tray.cjs').read_bytes(),b'new-tray')
        self.assertEqual(update.snapshot(self.app,{item['relative'] for item in plan['files']},plan['protected_backend_paths']),protected)
        update.rollback(plan);self.assertEqual((self.app/'resources/app.asar').read_bytes(),b'old-core');self.assertEqual((self.app/'resources/somnus/desktop-tray.cjs').read_bytes(),b'old-tray')
    def test_second_replace_failure_rolls_back_first_resource(self):
        plan=self.plan();original=update.os.replace
        def replace(source,destination):
            if '.candidate-' in str(source) and Path(destination).name=='desktop-tray.cjs':raise OSError('synthetic locked tray')
            return original(source,destination)
        with patch.object(update.os,'replace',side_effect=replace):
            with self.assertRaises(OSError):update.apply(plan)
        self.assertEqual((self.app/'resources/app.asar').read_bytes(),b'old-core');self.assertEqual((self.app/'resources/somnus/desktop-tray.cjs').read_bytes(),b'old-tray')
    def test_stale_source_or_candidate_refused_before_backup(self):
        plan=self.plan();(self.root/'source.tsx').write_bytes(b'concurrent edit')
        with self.assertRaisesRegex(ValueError,'source changed'):update.apply(plan)
        self.assertFalse((self.root/'transaction/backup').exists())
    def test_protected_plugin_change_refused(self):
        plan=self.plan();(self.app/'resources/bundles/somnus-documents/dist/client.js').write_bytes(b'later plugin change')
        with self.assertRaisesRegex(ValueError,'Protected'):update.apply(plan)
        self.assertEqual((self.app/'resources/app.asar').read_bytes(),b'old-core')
    def test_target_allowlist_rejects_other_somnus_backend_config_and_escape(self):
        for relative in ('resources/somnus/backend.cjs','resources/somnus/desktop-tray.cjs.bak','resources/backend/.env','resources/bundles/a.js','../outside'):
            with self.assertRaises(ValueError):update.target(self.app,relative)
    def test_fresh_version_verified_backend_joins_same_transaction_and_rollback(self):
        import json
        backend=self.root/'backend';backend.mkdir();(backend/'SomnusBackend.exe').write_bytes(b'new-version-backend')
        update.save(self.root/'backend-manifest.json',{'SomnusBackend.exe':update.sha(backend/'SomnusBackend.exe')})
        update.save(self.root/'backend-receipt.json',dict(backend=str(backend),fresh_build=True,frozen_code_matches_current_source=True,verified_modules=sorted(update.REQUIRED_BACKEND),verified_backend_files=1,exe_sha256=update.sha(backend/'SomnusBackend.exe'),source_hashes={}))
        plan=update.plan(self.app,self.root/'transaction',self.root/'candidate.asar',self.root/'asar.json',self.root/'tray.cjs',self.root/'tray-source.cjs',self.root/'backend-receipt.json',self.root/'backend-manifest.json')
        self.assertEqual(len(plan['files']),3);update.apply(plan)
        self.assertEqual((self.app/'resources/backend/SomnusBackend.exe').read_bytes(),b'new-version-backend')
        update.rollback(plan);self.assertEqual((self.app/'resources/backend/SomnusBackend.exe').read_bytes(),b'unchanged-backend')
    def test_undeclared_backend_write_is_refused_for_apply_and_rollback(self):
        plan=self.plan();plan['files'].append(dict(relative='resources/backend/undeclared.txt',source=str(self.root/'tray.cjs'),sha256=update.sha(self.root/'tray.cjs'),before_sha256=None))
        with self.assertRaisesRegex(ValueError,'declared'):update.apply(plan)
        with self.assertRaisesRegex(ValueError,'declared'):update.rollback(plan)

    def test_exact_native_chrome_update_shares_verified_backup_and_rollback(self):
        (self.root/'chrome.cjs').write_bytes(b'new-native-menu');(self.root/'chrome-source.cjs').write_bytes(b'new-native-menu')
        target=self.app/'resources/somnus/somnus-native-chrome.cjs';target.write_bytes(b'old-native-menu')
        plan=update.plan(self.app,self.root/'transaction',self.root/'candidate.asar',self.root/'asar.json',self.root/'tray.cjs',self.root/'tray-source.cjs',native_chrome=self.root/'chrome.cjs',native_chrome_source=self.root/'chrome-source.cjs')
        self.assertEqual(len(plan['files']),3);update.apply(plan);self.assertEqual(target.read_bytes(),b'new-native-menu')
        update.rollback(plan);self.assertEqual(target.read_bytes(),b'old-native-menu')
        for name in ('resources/somnus/somnus-native-chrome.cjs.extra','resources/somnus/anything.cjs'):
            with self.assertRaises(ValueError):update.target(self.app,name)

    def test_shell_lock_blocks_before_writes(self):
        plan=self.plan();real=Path.open;shell=self.app/'Somnus.exe'
        def open_file(path,mode='r',*args,**kwargs):
            if path==shell and mode=='r+b':raise PermissionError('synthetic running shell')
            return real(path,mode,*args,**kwargs)
        with patch.object(Path,'open',open_file):
            with self.assertRaises(PermissionError):update.apply(plan)
        self.assertFalse((self.root/'transaction/backup').exists());self.assertEqual((self.app/'resources/app.asar').read_bytes(),b'old-core')

if __name__=='__main__':unittest.main()
