"""Synthetic upgrade guards and graceful timer preservation; no actual systemd."""
from contextlib import ExitStack,closing
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
import upgrade as u

class Contracts(unittest.TestCase):
    def test_real_systemd_duration_formats_and_unknown_rejection(self):
        self.assertEqual(u.duration('7min'),420);self.assertEqual(u.duration('420s'),420)
        self.assertEqual(u.duration('1h 2min 3s'),3723);self.assertEqual(u.duration('infinity'),float('inf'))
        for value in ('','420','unknown','-1s','420seconds'):
            with self.assertRaises(u.DeploymentError):u.duration(value)
    def test_worker_accepts_420_and_infinity_rejects_short_or_unknown(self):
        facts=dict(worker_service='pipeline.service',worker_timer='pipeline.timer',code_root='/opt/somnus-gateway/app',python='/opt/somnus-gateway/venv/bin/python',env_file='/etc/somnus-gateway/gateway.env',service_user='somnus')
        command='{ path=/opt/somnus-gateway/venv/bin/python ; argv[]=/opt/somnus-gateway/venv/bin/python -B -m data_gateway.app_feedback_pipeline --config /etc/somnus-gateway/gateway.env run-once ; ignore_errors=no ; }'
        values={'LoadState':'loaded','WorkingDirectory':facts['code_root'],'ExecStart':command,'User':'somnus','TimeoutStartUSec':'7min','RuntimeMaxUSec':'infinity'}
        with patch.object(u,'unit_property',lambda name,prop:values[prop]):u.worker_contract(facts)
        for prop,bad in [('TimeoutStartUSec','3min'),('RuntimeMaxUSec','60s'),('TimeoutStartUSec','unrecognized')]:
            saved=values[prop];values[prop]=bad
            with patch.object(u,'unit_property',lambda name,key:values[key]),self.assertRaises(u.DeploymentError):u.worker_contract(facts)
            values[prop]=saved
    def test_wait_only_stops_timer_never_processing_worker(self):
        calls=[];states=iter([True,True,False]);clock=[0]
        with patch.object(u,'worker_running',lambda facts:next(states)),patch.object(u,'run',lambda args,**kw:calls.append(args)):
            u.wait_naturally(dict(worker_timer='timer'),True,_clock=lambda:clock[0],_sleep=lambda seconds:clock.__setitem__(0,clock[0]+seconds))
        self.assertEqual(calls,[['systemctl','stop','timer']]);self.assertEqual(clock[0],2)
    def test_timer_stop_timeout_also_restores_original_active_timer(self):
        calls=[]
        def run(args,**kwargs):
            calls.append(args)
            if args==['systemctl','stop','timer']:raise TimeoutError('stop timed out after taking effect')
        with patch.object(u,'run',run),self.assertRaises(TimeoutError):u.wait_naturally(dict(worker_timer='timer'),True)
        self.assertEqual(calls,[['systemctl','stop','timer'],['systemctl','start','timer']])
    def test_wait_timeout_restores_timer_without_killing_worker(self):
        calls=[];clock=[0]
        with patch.object(u,'worker_running',lambda facts:True),patch.object(u,'run',lambda args,**kw:calls.append(args)),self.assertRaises(u.DeploymentError):
            u.wait_naturally(dict(worker_timer='timer'),True,timeout=2,_clock=lambda:clock[0],_sleep=lambda seconds:clock.__setitem__(0,clock[0]+seconds))
        self.assertEqual(calls,[['systemctl','stop','timer'],['systemctl','start','timer']])

class Deployment(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);self.root=Path(self.tmp.name)
        self.app=self.root/'app';self.target=self.app/u.TARGET;self.target.parent.mkdir(parents=True);self.target.write_bytes(b'old-worker')
        self.payload=self.root/'payload';path=self.payload/u.TARGET;path.parent.mkdir(parents=True);path.write_bytes(b'new-worker')
        pipeline=self.root/'pipeline.sqlite3';sidecar=self.root/'pipeline.display-zh.sqlite3'
        with closing(sqlite3.connect(sidecar)) as db,db:
            db.executescript('CREATE TABLE translation_meta(key TEXT,value_json TEXT);CREATE TABLE translation_jobs(id INTEGER,state TEXT);PRAGMA user_version=1;')
            db.execute('INSERT INTO translation_meta VALUES (?,?)',('budget',json.dumps(dict(approved_total=30,attempts_total=3))))
            db.executemany('INSERT INTO translation_jobs VALUES (?,?)',[(i,'processing' if i==0 else 'ready' if i<3 else 'queued') for i in range(29)])
        self.sidecar=sidecar;self.facts=dict(code_root=str(self.app),backup_root=str(self.root/'backups'),pipeline_db=str(pipeline),worker_timer='timer')
        self.plan=dict(installed=False,old=u.disk(self.target),new=u.disk(path));self.calls=[]
    def atomic(self,path,data,mode=0o644):Path(path).parent.mkdir(parents=True,exist_ok=True);Path(path).write_bytes(data)
    def mocks(self):
        stack=ExitStack();self.addCleanup(stack.close)
        for name,value in [('HERE',self.payload),('atomic_write',self.atomic),('save_json',lambda path,value:self.atomic(path,json.dumps(value).encode())),('unit_active',lambda name:True),('wait_naturally',lambda *args:None),('worker_contract',lambda facts:None),('source_contract',lambda facts:False),('run',lambda args,**kwargs:self.calls.append(args))]:stack.enter_context(patch.object(u,name,value))
    def test_apply_and_rollback_touch_only_worker_preserve_queue_and_budget(self):
        self.mocks();before=self.sidecar.read_bytes();out=u.apply(self.facts,self.plan)
        self.assertEqual(out['budget'],dict(approved_total=30,attempts_total=3));self.assertEqual(out['counts'],dict(processing=1,ready=2,queued=26))
        self.assertEqual(self.target.read_bytes(),b'new-worker');self.assertEqual(before,self.sidecar.read_bytes())
        restored=u.rollback(self.facts,Path(out['backup']));self.assertTrue(restored['rolled_back']);self.assertEqual(self.target.read_bytes(),b'old-worker');self.assertEqual(before,self.sidecar.read_bytes())
        self.assertTrue(all(call==['systemctl','start','timer'] for call in self.calls))
    def test_failure_after_replace_restores_worker_and_timer(self):
        self.mocks();calls=[]
        def flaky(path,data,mode=0o644):
            self.atomic(path,data,mode);calls.append(data)
            if len(calls)==1:raise OSError('synthetic post-replace failure')
        with patch.object(u,'atomic_write',flaky),self.assertRaises(OSError):u.apply(self.facts,self.plan)
        self.assertEqual(self.target.read_bytes(),b'old-worker');self.assertIn(['systemctl','start','timer'],self.calls)
    def test_failure_does_not_overwrite_external_modification(self):
        self.mocks()
        def changed(path,data,mode=0o644):
            self.atomic(path,b'external-concurrent-change',mode)
            raise OSError('failure after another operator changed source')
        with patch.object(u,'atomic_write',changed),self.assertRaisesRegex(u.DeploymentError,'External worker'):
            u.apply(self.facts,self.plan)
        self.assertEqual(self.target.read_bytes(),b'external-concurrent-change')
        receipt=next((self.root/'backups').glob('*/receipt.json'))
        self.assertEqual(json.loads(receipt.read_text())['state'],'rollback_blocked_by_external_change')
        self.assertIn(['systemctl','start','timer'],self.calls)
    def test_changed_source_before_write_is_not_overwritten(self):
        self.mocks();self.target.write_bytes(b'another-change')
        with self.assertRaises(u.DeploymentError):u.apply(self.facts,self.plan)
        self.assertEqual(self.target.read_bytes(),b'another-change');self.assertFalse((self.root/'backups').exists())
    def test_later_update_and_corrupt_backup_block_rollback(self):
        self.mocks();out=u.apply(self.facts,self.plan);folder=Path(out['backup']);self.target.write_bytes(b'later-update')
        with self.assertRaises(u.DeploymentError):u.rollback(self.facts,folder)
        self.target.write_bytes(b'new-worker');(folder/'translation.py').write_bytes(b'corrupt')
        with self.assertRaises(u.DeploymentError):u.rollback(self.facts,folder)
    def test_already_applied_is_noop_and_retains_budget(self):
        self.mocks();self.plan['installed']=True;before=self.sidecar.read_bytes();out=u.apply(self.facts,self.plan)
        self.assertTrue(out['already_applied']);self.assertEqual(self.calls,[]);self.assertEqual(before,self.sidecar.read_bytes())

if __name__=='__main__':unittest.main()
