"""Synthetic deployment tests; no service, network, real account or model access."""
from contextlib import ExitStack,closing
import ast
import hashlib
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
import upgrade as u
from source_patch import recipe,patched,PatchError

class Contracts(unittest.TestCase):
    def test_nginx_only_adds_exact_route_and_idempotent(self):
        source='server {\n    location / { return 503; }\n}\n'
        result=u.nginx_plan(source)
        self.assertEqual(result.count('location = /api/app-feedback/v1/operation-records'),1)
        self.assertEqual(u.nginx_plan(result),result)
        self.assertEqual(result.replace('    location = /api/app-feedback/v1/operation-records { include /etc/nginx/snippets/somnus-feedback-upstream.conf; }\n',''),source)
    def test_nginx_unknown_or_conflicting_layout_fails(self):
        for value in ['server {}','#    location / { return 503; }','    location / { return 503; }\n'*2,'location /api/app-feedback/v1/operation-records { return 200; }']:
            with self.subTest(value=value),self.assertRaises(u.DeploymentError):u.nginx_plan(value)
    def test_upstream_rejects_disabled_tls_and_duplicate_auth(self):
        facts=dict(nginx_snippet='/etc/nginx/snippets/somnus-feedback-upstream.conf',port=8443,certificate='/etc/somnus-gateway/tls/server.crt')
        good='\n'.join(['proxy_pass https://127.0.0.1:8443;','proxy_set_header Authorization $http_authorization;','proxy_ssl_verify on;','proxy_ssl_name localhost;','proxy_ssl_trusted_certificate /etc/somnus-gateway/tls/server.crt;'])
        class Source:
            def __init__(self,text):self.text=text
            def read_text(self,**kwargs):return self.text
        with patch.object(u,'physical',lambda *args,**kw:Source(good)):u.upstream_contract(facts)
        for bad in [good.replace('proxy_ssl_verify on;','proxy_ssl_verify off;'),good+'\nproxy_set_header Authorization replaced;',good+'\nproxy_pass http://127.0.0.1:8888;']:
            with patch.object(u,'physical',lambda *args,**kw:Source(bad)),self.assertRaises(u.DeploymentError):u.upstream_contract(facts)
    def test_source_patch_preserves_unrelated_installed_hook(self):
        before='class PipelineService:\n    def read_db(self):return 1\n    def unrelated(self):return "existing"\n'
        after=before+'    def operation_records(self):return 2\n'
        plan=recipe(before,after)
        plan['guards']=[g for g in plan['guards'] if g.get('header') is not None or g['key']=='FunctionDef:read_db']
        custom=before.replace('"existing"','"server-custom"')
        result=patched(custom,plan)
        self.assertIn('"server-custom"',result)
        self.assertIn('def operation_records',result)
        self.assertEqual(patched(result,plan),result)
        with self.assertRaises(PatchError):patched(custom.replace('return 1','return 7'),plan)
    def test_no_alternate_target_paths(self):
        with self.assertRaises(u.DeploymentError):u.target_path({'code_root':'/tmp'},'../../config')
    def test_package_checksum_tamper_detected(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder)
            names={'upgrade.py','deployment_support.py','source_patch.py','unit_contract.py','patches.json','baseline-contracts.json','README.md','test_package.py',*u.ADDED}
            files={name:b'# synthetic package\n' for name in names}
            for name,data in files.items():
                target=root/name;target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(data)
            manifest=dict(release=u.RELEASE,purpose=u.PURPOSE,targets=list(u.TARGETS),files={name:hashlib.sha256(data).hexdigest() for name,data in files.items()})
            (root/'manifest.json').write_text(json.dumps(manifest))
            with patch.object(u,'HERE',root):
                self.assertEqual(u.integrity()['release'],u.RELEASE)
                (root/u.ADDED[0]).write_bytes(b'# tampered payload\n')
                with self.assertRaisesRegex(u.DeploymentError,'checksum'):u.integrity()
    def test_readonly_database_contract_never_creates_missing_file(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);missing=root/'missing.sqlite3'
            facts={key:str(missing) for key in ('pipeline_db','handling_db','accounts_db','feedback_db')}
            with self.assertRaises(u.DeploymentError):u.database_contract(facts)
            self.assertFalse(missing.exists())

class Installation(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name);self.code=self.root/'app';self.code.mkdir()
        self.site=self.root/'nginx-site';self.site.write_bytes(b'old-nginx')
        self.config=self.root/'gateway.env';self.config.write_bytes(b'PRIVATE=value\n')
        self.facts=dict(code_root=str(self.code),nginx_site=str(self.site),backup_root=str(self.root/'backups'),service='somnus-gateway.service',worker_timer='pipeline.timer',worker_service='pipeline.service')
        self.before={};self.targets={}
        for name in u.TARGETS:
            target=u.target_path(self.facts,name)
            target.parent.mkdir(parents=True,exist_ok=True)
            if name not in u.ADDED:
                target.write_bytes(('old:'+name).encode());self.before[name]=target.read_bytes()
            else:self.before[name]=None
            self.targets[name]=('new:'+name).encode()
        self.plan=dict(targets=self.targets,configs=[str(self.config)],expected={str(u.target_path(self.facts,n)):u.disk_hash(u.target_path(self.facts,n)) for n in u.TARGETS},already_applied=False)
        self.commands=[]
    def atomic(self,path,data,mode=0o644):
        path=Path(path);path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(data)
    def mocks(self,health=None):
        stack=ExitStack();self.addCleanup(stack.close)
        for name,value in [('atomic_write',self.atomic),('save_json',lambda p,v:self.atomic(p,(json.dumps(v)+'\n').encode())),('run',lambda args,**kw:self.commands.append(args)),('unit_active',lambda unit:True),('quiesce',lambda *args:None),('snapshot_databases',lambda *args:None),('verify_operation_route',lambda facts:None),('health',health or (lambda facts:None))]:
            stack.enter_context(patch.object(u,name,value))
        return stack
    def assert_original(self):
        for name,data in self.before.items():
            path=u.target_path(self.facts,name)
            self.assertEqual(path.read_bytes() if path.exists() else None,data)
        self.assertEqual(self.config.read_bytes(),b'PRIVATE=value\n')
    def test_apply_backup_hashes_and_explicit_rollback(self):
        self.mocks();result=u.apply(self.facts,self.plan)
        backup=Path(result['backup']);receipt=json.loads((backup/'receipt.json').read_text())
        self.assertEqual(receipt['state'],'installed')
        for name,data in self.targets.items():self.assertEqual(u.target_path(self.facts,name).read_bytes(),data)
        self.assertIn(['nginx','-t'],self.commands)
        self.assertIn(['systemctl','reload','nginx'],self.commands)
        self.assertTrue(u.rollback(self.facts,backup)['rolled_back']);self.assert_original()
    def test_failed_health_automatically_restores_code_route_and_new_file(self):
        calls=[]
        def health(facts):
            calls.append(1)
            if len(calls)==1:raise u.DeploymentError('simulated health failure')
        self.mocks(health)
        with self.assertRaises(u.DeploymentError):u.apply(self.facts,self.plan)
        self.assert_original()
        receipt=next((self.root/'backups').glob('*/receipt.json'))
        self.assertEqual(json.loads(receipt.read_text())['state'],'code_restored')
    def test_failed_operation_route_restores_old_service_without_requiring_new_route(self):
        self.mocks()
        with patch.object(u,'verify_operation_route',side_effect=u.DeploymentError('route failed')):
            with self.assertRaises(u.DeploymentError):u.apply(self.facts,self.plan)
        self.assert_original()
        receipt=next((self.root/'backups').glob('*/receipt.json'))
        self.assertEqual(json.loads(receipt.read_text())['state'],'code_restored')
    def test_changed_after_preflight_stops_before_backup_or_service_stop(self):
        self.mocks();u.target_path(self.facts,u.PATCHED[0]).write_bytes(b'concurrent')
        with self.assertRaises(u.DeploymentError):u.apply(self.facts,self.plan)
        self.assertFalse((self.root/'backups').exists());self.assertEqual(self.commands,[])
    def test_rollback_refuses_to_overwrite_later_version(self):
        self.mocks();result=u.apply(self.facts,self.plan);backup=Path(result['backup'])
        u.target_path(self.facts,u.PATCHED[0]).write_bytes(b'later-version')
        with self.assertRaises(u.DeploymentError):u.rollback(self.facts,backup)
        self.assertEqual(u.target_path(self.facts,u.PATCHED[0]).read_bytes(),b'later-version')
    def test_rollback_refuses_corrupted_backup(self):
        self.mocks();result=u.apply(self.facts,self.plan);backup=Path(result['backup'])
        receipt=json.loads((backup/'receipt.json').read_text());saved=backup/receipt['files'][u.PATCHED[0]]['saved'];saved.write_bytes(b'corrupt')
        with self.assertRaises(u.DeploymentError):u.rollback(self.facts,backup)
    def test_idempotent_apply_does_not_restart_or_backup(self):
        self.mocks();self.plan['already_applied']=True
        self.assertTrue(u.apply(self.facts,self.plan)['already_applied'])
        self.assertEqual(self.commands,[]);self.assertFalse((self.root/'backups').exists())
    def test_db_snapshots_do_not_modify_live_database(self):
        backup=self.root/'snapshot';backup.mkdir()
        for key in ('accounts_db','feedback_db','pipeline_db','handling_db'):
            path=self.root/(key+'.sqlite3');self.facts[key]=str(path)
            with closing(sqlite3.connect(path)) as db:
                db.execute('CREATE TABLE history(value TEXT)');db.execute('INSERT INTO history VALUES (?)',('synthetic evidence',));db.commit()
        hashes={key:u.sha(self.facts[key]) for key in ('accounts_db','feedback_db','pipeline_db','handling_db')}
        u.snapshot_databases(self.facts,self.plan,backup)
        self.assertEqual(hashes,{key:u.sha(self.facts[key]) for key in hashes})
        for path in backup.glob('*.sqlite3'):
            with closing(sqlite3.connect(path)) as db:self.assertEqual(db.execute('SELECT value FROM history').fetchone()[0],'synthetic evidence')

if __name__=='__main__':unittest.main()
