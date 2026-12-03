import json, tempfile, unittest
from pathlib import Path
from unittest.mock import patch
from tools.local_resource_update import plan_update, apply_update, rollback, sha

class LocalResourceUpdateTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name);self.app=self.root/'app';self.backend=self.root/'frozen';self.stage=self.root/'receipt'
        (self.app/'resources/backend').mkdir(parents=True);self.backend.mkdir()
        (self.backend/'SomnusBackend.exe').write_bytes(b'new frozen exe')
        (self.backend/'new.dll').write_bytes(b'new library')
        (self.app/'resources/backend/SomnusBackend.exe').write_bytes(b'old exe')
        (self.app/'resources/backend/.env').write_bytes(b'SYNTHETIC_PRIVATE_KEEP')
    def test_all_files_verified_env_preserved_and_explicit_rollback_removes_only_new_files(self):
        plan=plan_update(self.app,self.backend,{},self.stage)
        apply_update(plan)
        self.assertEqual((self.app/'resources/backend/SomnusBackend.exe').read_bytes(),b'new frozen exe')
        self.assertTrue((self.stage/'receipt.json').is_file())
        self.assertEqual((self.app/'resources/backend/.env').read_bytes(),b'SYNTHETIC_PRIVATE_KEEP')
        rollback(plan)
        self.assertEqual((self.app/'resources/backend/SomnusBackend.exe').read_bytes(),b'old exe')
        self.assertFalse((self.app/'resources/backend/new.dll').exists())
    def test_partial_copy_failure_restores_verified_old_bytes(self):
        plan=plan_update(self.app,self.backend,{},self.stage)
        import shutil
        real=shutil.copy2
        def copy(src,dst,*args,**kwargs):
            if Path(src)==self.backend/'new.dll':raise OSError('synthetic copy failure')
            return real(src,dst,*args,**kwargs)
        with patch('tools.local_resource_update.shutil.copy2',side_effect=copy):
            with self.assertRaises(OSError):apply_update(plan)
        self.assertEqual((self.app/'resources/backend/SomnusBackend.exe').read_bytes(),b'old exe')
        self.assertFalse((self.app/'resources/backend/new.dll').exists())
        self.assertTrue(json.loads((self.stage/'rollback.json').read_text())['complete'])
    def test_stale_source_or_installed_resource_stops_before_writes(self):
        plan=plan_update(self.app,self.backend,{},self.stage)
        (self.backend/'new.dll').write_bytes(b'changed after verify')
        with self.assertRaises(ValueError):apply_update(plan)
        self.assertFalse((self.stage/'backup').exists())
        self.assertEqual((self.app/'resources/backend/SomnusBackend.exe').read_bytes(),b'old exe')
    def test_lock_probe_blocks_before_backup_or_copy(self):
        plan=plan_update(self.app,self.backend,{},self.stage)
        target=self.app/'resources/backend/SomnusBackend.exe'
        real_open=Path.open
        def open_file(path,mode='r',*args,**kwargs):
            if path==target and mode=='r+b':raise PermissionError('synthetic loaded executable')
            return real_open(path,mode,*args,**kwargs)
        with patch.object(Path,'open',open_file):
            with self.assertRaises(RuntimeError):apply_update(plan)
        self.assertEqual(target.read_bytes(),b'old exe')
        self.assertFalse((self.stage/'backup').exists())
        self.assertEqual(json.loads((self.stage/'blocked.json').read_text())['locked_files'],['resources/backend/SomnusBackend.exe'])

    def test_running_shell_probe_blocks_even_without_backend_lock(self):
        shell=self.app/'Somnus.exe';shell.write_bytes(b'synthetic shell')
        plan=plan_update(self.app,self.backend,{},self.stage)
        real_open=Path.open
        def open_file(path,mode='r',*args,**kwargs):
            if path==shell and mode=='r+b':raise PermissionError('synthetic running shell')
            return real_open(path,mode,*args,**kwargs)
        with patch.object(Path,'open',open_file):
            with self.assertRaises(RuntimeError):apply_update(plan)
        self.assertEqual(json.loads((self.stage/'blocked.json').read_text())['locked_files'],['Somnus.exe'])
        self.assertFalse((self.stage/'backup').exists())

    def test_documents_only_plan_contains_runtime_and_notices_without_backend_update(self):
        plugin=self.root/'documents-build';(plugin/'dist').mkdir(parents=True)
        runtime=('package.json','index.js','cordis.patch.yml','icon.svg','dist/client.js','dist/THIRD_PARTY_NOTICES.txt')
        for name in runtime:(plugin/name).write_text('synthetic '+name)
        plan=plan_update(self.app,None,{'somnus-documents':plugin},self.stage)
        self.assertEqual(len(plan['files']),6)
        self.assertTrue(all(item['relative'].startswith('resources/bundles/somnus-documents/') for item in plan['files']))
        before=(self.app/'resources/backend/SomnusBackend.exe').read_bytes()
        apply_update(plan)
        self.assertEqual((self.app/'resources/backend/SomnusBackend.exe').read_bytes(),before)
        self.assertEqual((self.app/'resources/backend/.env').read_bytes(),b'SYNTHETIC_PRIVATE_KEEP')
        self.assertEqual((self.app/'resources/bundles/somnus-documents/dist/THIRD_PARTY_NOTICES.txt').read_text(),'synthetic dist/THIRD_PARTY_NOTICES.txt')

    def test_workspace_exceptions_allow_only_exact_approved_build_and_deploy_paths(self):
        from tools.freeze_local_backend import ROOT, approved_workspace_stage
        from tools.local_resource_update import approved_workspace_deploy
        for name in ('fai1','wai1'):
            base=ROOT/'storage/runtime-stage'/name
            self.assertEqual(approved_workspace_stage(base),base.resolve())
            self.assertTrue(approved_workspace_deploy(base/'deploy'))
            self.assertFalse(approved_workspace_deploy(base))
        self.assertEqual(approved_workspace_stage(ROOT/'storage/runtime-stage/windows-notify1'),(ROOT/'storage/runtime-stage/windows-notify1').resolve())
        self.assertTrue(approved_workspace_deploy(ROOT/'storage/runtime-stage/docs1/deploy'))
        with self.assertRaises(ValueError):approved_workspace_stage(ROOT/'storage/runtime-stage/docs1')
        for path in (ROOT/'build',ROOT/'storage/runtime-stage/wai2',ROOT/'storage/runtime-stage/wai1/b',ROOT/'storage/runtime-stage/wai1/../other'):
            with self.assertRaises(ValueError):approved_workspace_stage(path)
            self.assertFalse(approved_workspace_deploy(path))

    def test_link_free_path_and_private_build_inputs_rejected(self):
        (self.backend/'.env').write_bytes(b'NEVER PACKAGE')
        with self.assertRaises(ValueError):plan_update(self.app,self.backend,{},self.stage)
        self.assertFalse(self.stage.exists())

if __name__=='__main__':unittest.main()
