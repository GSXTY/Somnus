import importlib.util,json,struct,tempfile,unittest
from pathlib import Path
spec=importlib.util.spec_from_file_location('account_install',Path(__file__).with_name('install-account-center-test.py'));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
def archive(path,entries):
 tree={'files':{}};body=b''
 for name,data in entries.items():
  item=tree
  for part in name.split('/')[:-1]:item=item['files'].setdefault(part,{'files':{}})
  item['files'][name.split('/')[-1]]={'size':len(data),'offset':str(len(body))};body+=data
 raw=json.dumps(tree,separators=(',',':')).encode();payload=struct.pack('<I',len(raw))+raw;payload+=b'\0'*((-len(payload))%4);pickle=struct.pack('<I',len(payload))+payload
 path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(struct.pack('<II',4,len(pickle))+pickle+body)
class InstallTests(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory(prefix='account-install-',dir=m.os.environ.get('SOMNUS_ACCOUNT_TEST_TEMP') or None);self.addCleanup(self.tmp.cleanup);self.root=Path(self.tmp.name);self.project=self.root/'project';self.candidate=self.root/'candidate';self.candidate.mkdir();self.storage=self.root/'backups'
  for name in m.FORMAL:
   p=self.project/'app'/name;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(('formal:'+name).encode())
  self.guards={'resources/backend/SomnusBackend.exe':m.bh(b'fake test backend')};p=self.project/'app-test/resources/backend/SomnusBackend.exe';p.parent.mkdir(parents=True);p.write_bytes(b'fake test backend')
  self.old='prefix\U0001f600OLD_FUNCTIONmiddleOLD_STYLEsuffix';self.new='prefix\U0001f600NEW_FUNCTIONmiddleNEW_STYLEsuffix'
  self.asar=self.project/'app-test/resources/app.asar';archive(self.asar,{m.ENTRY:self.old.encode(),'lib/keep.js':b'preserve unrelated module'})
  spans=[]
  for kind,a,b in [('account-function','OLD_FUNCTION','NEW_FUNCTION'),('scoped-style','OLD_STYLE','NEW_STYLE')]:
   i=self.old.index(a);spans.append(dict(start=len(m.units(self.old[:i]))//2,end=len(m.units(self.old[:i+a.__len__()]))//2,newLength=len(m.units(b))//2,oldSha256=m.bh(a.encode()),newSha256=m.bh(b.encode()),kind=kind))
  (self.candidate/'manager.candidate.js').write_text(self.new,encoding='utf-8');(self.candidate/'account.component.cjs').write_bytes(b'component');(self.candidate/'account.component.css').write_bytes(b'.somnus-account-center{}')
  self.receipt=self.candidate/'account-patch-build-receipt.json';self.receipt.write_text(json.dumps(dict(kind='native-account-center-only-patch',entry=m.ENTRY,archiveBefore=m.sha(self.asar),managerBefore=m.bh(self.old.encode()),managerAfter=m.bh(self.new.encode()),componentCodeSha256=m.sha(self.candidate/'account.component.cjs'),componentStyleSha256=m.sha(self.candidate/'account.component.css'),previewMocksIncluded=False,antdDuplicated=False,spans=spans)),encoding='utf-8')
  self.formal=m.snapshot(self.project,self.guards)['formal'];self.old_hash=m.sha(self.asar)
 def plan(self):return m.prepare(self.project,self.candidate,self.storage,m.sha(self.receipt),expected_archive=self.old_hash,guards=self.guards)
 def test_single_entry_install_and_rollback_preserve_original_body_and_formal(self):
  p=self.plan();self.assertTrue(p['preserved']['originalPackedBodyByteIdentical']);self.assertEqual(p['preserved']['unrelatedEntryRecordsPreserved'],1);out,r=m.apply(p);self.assertEqual(m.extract(self.asar,m.ENTRY).decode(),self.new);self.assertEqual(m.snapshot(self.project,self.guards)['formal'],self.formal);m.rollback(out);self.assertEqual(m.sha(self.asar),self.old_hash)
 def test_drift_stops_before_replace(self):
  p=self.plan();self.asar.write_bytes(b'external edit')
  with self.assertRaises(m.PatchError):m.apply(p)
  self.assertEqual(self.asar.read_bytes(),b'external edit')
 def test_unrelated_manager_change_refused(self):
  r=json.loads(self.receipt.read_text());new=self.new+'bad';(self.candidate/'manager.candidate.js').write_text(new);r['managerAfter']=m.bh(new.encode());self.receipt.write_text(json.dumps(r))
  with self.assertRaises(m.PatchError):self.plan()
 def test_bad_receipt_checksum_refused(self):
  with self.assertRaises(m.PatchError):m.prepare(self.project,self.candidate,self.storage,'0'*64,expected_archive=self.old_hash,guards=self.guards)
 def test_changed_backend_refused(self):
  (self.project/'app-test/resources/backend/SomnusBackend.exe').write_bytes(b'other')
  with self.assertRaises(m.PatchError):self.plan()
 def test_later_asar_edit_blocks_rollback(self):
  out,r=m.apply(self.plan());self.asar.write_bytes(b'later change')
  with self.assertRaises(m.PatchError):m.rollback(out)
  self.assertEqual(self.asar.read_bytes(),b'later change')
if __name__=='__main__':unittest.main()
