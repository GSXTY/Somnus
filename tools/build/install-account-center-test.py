"""Guarded app-test-only account manager ASAR patch. Default prepares/checks only."""
import argparse
from datetime import datetime,timezone
import hashlib,json,os,shutil,stat,struct,uuid
from pathlib import Path

ENTRY='dsh/node_modules/@deepseek-ai/dsh-client-ui-plugin-manager/lib/client.js'
BASE_ASAR='7a05500809bae143dc806473f2a23f64f44f533956b8ba675dddbe2145dd49bd'
FORMAL=('Somnus.exe','resources/backend/SomnusBackend.exe','resources/app.asar','resources/bundles/somnus-feedback/dist/client.js','resources/bundles/somnus-home/dist/client.js')
TEST_GUARDS={'resources/backend/SomnusBackend.exe':'7aabe4197743b76af8879303eb13788bb814bb94ea60246fb89b8d5dae476a66','resources/somnus/dsh-next-host-adapter.mjs':'30faa85e9af5b9990e362df28032ca639962603ac0cea37a4c59be7950a6821e','resources/bundles/somnus-feedback/dist/client.js':'0c82f34321fd07c7dac204cc3d71b057a8cf93c60ca9adb50ffb5cddbaa8fc73','Start-Somnus-Test.cmd':'75414faab2656b4e040d4ea0e2c1db11948038d3b9bc389a1bd3dc5e2a055b82'}
TEST_GUARDS.update({'Somnus.exe':'186def88f0fe15461370a124eb1c53c3c4287bf3fd6de793be3c1a28ef257a80','resources/backend/somnus-backend-build.json':'5d975aeaa8d367f06a87ea1596da142d67907ea53fed7597cc789ebd83a90e5c','\u542f\u52a8 Somnus \u4f53\u9a8c\u7248.cmd':'75414faab2656b4e040d4ea0e2c1db11948038d3b9bc389a1bd3dc5e2a055b82','\u542f\u52a8\u6d4b\u8bd5\u5b9e\u4f8b.cmd':'75414faab2656b4e040d4ea0e2c1db11948038d3b9bc389a1bd3dc5e2a055b82'})
class PatchError(ValueError):pass

def physical(path,file=False):
 p=Path(path).absolute()
 for q in (p,*p.parents):
  if q.exists() or q.is_symlink():
   st=q.lstat()
   if q.is_symlink() or getattr(st,'st_file_attributes',0)&0x400:raise PatchError('Linked/reparse path refused')
 if file and not p.is_file():raise PatchError('Existing ordinary file required')
 return p.resolve()
def sha(path):
 with physical(path,True).open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def bh(data):return hashlib.sha256(data).hexdigest()
def header(path):
 with physical(path,True).open('rb') as f:
  b=f.read(16)
  if len(b)!=16:raise PatchError('Invalid ASAR')
  s,h,p,n=struct.unpack('<IIII',b)
  if s!=4 or h<8 or h>64*1024*1024 or p!=h-4 or n>p-4:raise PatchError('Invalid ASAR header')
  return json.loads(f.read(n)),8+h
def records(tree,prefix=''):
 for name,row in tree.get('files',{}).items():
  key=prefix+name
  if 'files' in row:yield from records(row,key+'/')
  else:yield key,row
def extract(path,name):
 tree,start=header(path);r=dict(records(tree)).get(name)
 if not r or any(k in r for k in ('link','unpacked','files')):raise PatchError('Packed manager required')
 with Path(path).open('rb') as f:f.seek(start+int(r['offset']));data=f.read(r['size'])
 if len(data)!=r['size']:raise PatchError('Truncated ASAR entry')
 return data
def overlay(source,out,data):
 tree,start=header(source);node=tree
 for p in ENTRY.split('/')[:-1]:node=node['files'][p]
 old=node['files'][ENTRY.split('/')[-1]];offset=Path(source).stat().st_size-start;block=4*1024*1024
 node['files'][ENTRY.split('/')[-1]]=dict(old,size=len(data),offset=str(offset),integrity=dict(algorithm='SHA256',hash=bh(data),blockSize=block,blocks=[bh(data[x:x+block]) for x in range(0,len(data),block)]))
 raw=json.dumps(tree,ensure_ascii=False,separators=(',',':')).encode();payload=struct.pack('<I',len(raw))+raw;payload+=b'\0'*((-len(payload))%4);pickle=struct.pack('<I',len(payload))+payload
 with physical(out).open('xb') as dest,Path(source).open('rb') as src:
  dest.write(struct.pack('<II',4,len(pickle)));dest.write(pickle);src.seek(start);shutil.copyfileobj(src,dest);dest.write(data)
 if extract(out,ENTRY)!=data:raise PatchError('Candidate manager verification failed')
 return verify_archive_preserved(source,out)
def verify_archive_preserved(old,new):
 a,sa=header(old);b,sb=header(new);ra=dict(records(a));rb=dict(records(b))
 if set(ra)!=set(rb) or any(ra[k]!=rb[k] for k in ra if k!=ENTRY):raise PatchError('Unrelated ASAR records changed')
 length=Path(old).stat().st_size-sa
 with Path(old).open('rb') as x,Path(new).open('rb') as y:
  x.seek(sa);y.seek(sb)
  while length:
   size=min(length,4*1024*1024)
   if x.read(size)!=y.read(size):raise PatchError('Original ASAR body changed')
   length-=size
 return dict(unrelatedEntryRecordsPreserved=len(ra)-1,originalPackedBodyByteIdentical=True)
def units(text):return text.encode('utf-16-le')
def verify_segments(old,new,receipt):
 a=units(old);b=units(new);oc=nc=0
 for span in receipt['spans']:
  if any(type(span.get(k)) is not int for k in ('start','end','newLength')) or not 0<=span['start']<span['end']<=len(a)//2 or span['start']*2<oc or span['newLength']<0:raise PatchError('Invalid patch span bounds')
  start,end=span['start']*2,span['end']*2;size=span['newLength']*2;segment=a[oc:start]
  if b[nc:nc+len(segment)]!=segment:raise PatchError('Unrelated manager segment changed')
  if bh(a[start:end].decode('utf-16-le').encode())!=span['oldSha256']:raise PatchError('Old patch span mismatch')
  ns=nc+len(segment)
  if bh(b[ns:ns+size].decode('utf-16-le').encode())!=span['newSha256']:raise PatchError('New patch span mismatch')
  oc=end;nc=ns+size
 if a[oc:]!=b[nc:]:raise PatchError('Unrelated manager suffix changed')
 if [s['kind'] for s in receipt['spans']]!=['account-function','scoped-style']:raise PatchError('Unexpected patch scope')
 return True
def snapshot(project,guards=TEST_GUARDS):
 project=physical(project);formal=physical(project/'app');test=physical(project/'app-test')
 if test==formal or test.is_relative_to(formal) or formal.is_relative_to(test):raise PatchError('Separate physical test installation required')
 result={'formal':{p:sha(formal/p) for p in FORMAL},'test':{p:sha(test/p) for p in guards}}
 if result['test']!=guards:raise PatchError('Test startup/UI baseline changed')
 return result
def save(path,data):
 path=physical(path);tmp=path.with_name('.receipt-'+uuid.uuid4().hex[:8]);tmp.write_text(json.dumps(data,indent=2)+'\n',encoding='utf-8');os.replace(tmp,path)
def acl(path):
 if os.name!='nt':return None
 import ctypes
 from ctypes import wintypes
 api=ctypes.WinDLL('advapi32',use_last_error=True);get=api.GetFileSecurityW;get.argtypes=[wintypes.LPCWSTR,wintypes.DWORD,ctypes.c_void_p,wintypes.DWORD,ctypes.POINTER(wintypes.DWORD)];get.restype=wintypes.BOOL
 n=wintypes.DWORD();get(str(path),4,None,0,ctypes.byref(n))
 if not n.value:raise PatchError('Cannot read target permissions')
 buf=ctypes.create_string_buffer(n.value)
 if not get(str(path),4,buf,n.value,ctypes.byref(n)):raise PatchError('Cannot read target permissions')
 return bytes(buf.raw)
def set_acl(path,descriptor):
 if descriptor is None:return
 import ctypes
 from ctypes import wintypes
 api=ctypes.WinDLL('advapi32',use_last_error=True);fn=api.SetFileSecurityW;fn.argtypes=[wintypes.LPCWSTR,wintypes.DWORD,ctypes.c_void_p];fn.restype=wintypes.BOOL
 buf=ctypes.create_string_buffer(descriptor)
 if not fn(str(path),4,buf):raise PatchError('Cannot preserve target permissions')
def replace(path,data):
 path=physical(path,True);st=path.stat();descriptor=acl(path);tmp=path.parent/('.account-pending-'+uuid.uuid4().hex[:8])
 try:
  with tmp.open('xb') as f:f.write(data);f.flush();os.fsync(f.fileno())
  os.chmod(tmp,stat.S_IMODE(st.st_mode));set_acl(tmp,descriptor);os.replace(tmp,path)
 finally:
  if tmp.exists():tmp.unlink()
def prepare(project,candidate,storage,receipt_sha,*,expected_archive=BASE_ASAR,guards=TEST_GUARDS):
 project=physical(project);candidate=physical(candidate);storage=physical(storage)
 if storage==project or storage.is_relative_to(project) or candidate==project or candidate.is_relative_to(project):raise PatchError('Candidate and backups must be outside project')
 receipt_file=physical(candidate/'account-patch-build-receipt.json',True)
 if sha(receipt_file)!=receipt_sha:raise PatchError('Build receipt checksum mismatch')
 r=json.loads(receipt_file.read_text());before=snapshot(project,guards);archive=project/'app-test/resources/app.asar'
 if sha(archive)!=expected_archive or r.get('archiveBefore')!=expected_archive or r.get('entry')!=ENTRY or r.get('kind')!='native-account-center-only-patch':raise PatchError('Archive/build identity mismatch')
 if r.get('previewMocksIncluded') is not False or r.get('antdDuplicated') is not False:raise PatchError('Unreviewed component build refused')
 manager=(candidate/'manager.candidate.js').read_bytes();old=extract(archive,ENTRY)
 if bh(manager)!=r['managerAfter'] or bh(old)!=r['managerBefore']:raise PatchError('Manager checksum mismatch')
 if sha(candidate/'account.component.cjs')!=r['componentCodeSha256'] or sha(candidate/'account.component.css')!=r['componentStyleSha256']:raise PatchError('Component artifact checksum mismatch')
 verify_segments(old.decode(),manager.decode(),r)
 storage.mkdir(parents=True,exist_ok=True);work=storage/('account-'+datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ'));work.mkdir();out=work/'candidate.asar';preserved=overlay(archive,out,manager)
 return dict(project=project,source=archive,candidate=out,work=work,before=before,old=expected_archive,new=sha(out),manager=r['managerAfter'],receipt_file=receipt_file,receipt_sha=receipt_sha,guards=guards,preserved=preserved)
def apply(plan):
 if snapshot(plan['project'],plan['guards'])!=plan['before'] or sha(plan['source'])!=plan['old'] or sha(plan['receipt_file'])!=plan['receipt_sha'] or sha(plan['candidate'])!=plan['new']:raise PatchError('Installed state changed after preflight')
 backup=plan['work']/'app.previous.asar';shutil.copy2(plan['source'],backup)
 if sha(backup)!=plan['old']:raise PatchError('Backup verification failed')
 shutil.copy2(plan['receipt_file'],plan['work']/'build-receipt.json')
 receipt=dict(kind='test-account-manager-asar-only',project=str(plan['project']),target=str(plan['source']),backup=str(backup),oldSha256=plan['old'],newSha256=plan['new'],managerSha256=plan['manager'],before=plan['before'],after=None,preserved=plan['preserved'],profilesModified=False,serverModified=False,feedbackModified=False,state='prepared',rollbackCommand='python -B '+str(Path(__file__).resolve())+' --rollback '+str(plan['work']/'install-receipt.json'))
 out=plan['work']/'install-receipt.json';save(out,receipt);written=False
 try:
  if sha(plan['source'])!=plan['old']:raise PatchError('Archive changed before atomic replacement')
  written=True;replace(plan['source'],plan['candidate'].read_bytes())
  if sha(plan['source'])!=plan['new'] or bh(extract(plan['source'],ENTRY))!=plan['manager']:raise PatchError('Installed ASAR checksum mismatch')
  receipt['after']=snapshot(plan['project'],plan['guards'])
  if receipt['after']!=plan['before']:raise PatchError('Protected resources changed')
  receipt['state']='installed';save(out,receipt)
 except BaseException:
  if written and sha(plan['source'])==plan['new']:replace(plan['source'],backup.read_bytes());receipt['state']='rolled_back_after_failure'
  elif written:receipt['state']='rollback_blocked_by_external_change'
  receipt['after']=snapshot(plan['project'],plan['guards']);save(out,receipt);raise
 return out,receipt
def rollback(path):
 path=physical(path,True);r=json.loads(path.read_text());project=physical(r['project']);target=physical(project/'app-test/resources/app.asar',True);backup=physical(r['backup'],True)
 if r.get('kind')!='test-account-manager-asar-only' or str(target)!=r['target'] or backup.parent!=path.parent:raise PatchError('Rollback identity mismatch')
 if snapshot(project,r['before']['test'])!=r['before'] or sha(target)!=r['newSha256'] or sha(backup)!=r['oldSha256']:raise PatchError('Later update or bad backup prevents rollback')
 replace(target,backup.read_bytes());r.update(state='rolled_back',after=snapshot(project,r['before']['test']));save(path,r);return r
if __name__=='__main__':
 parser=argparse.ArgumentParser();parser.add_argument('--project',type=Path);parser.add_argument('--candidate',type=Path);parser.add_argument('--storage',type=Path);parser.add_argument('--receipt-sha');parser.add_argument('--apply',action='store_true');parser.add_argument('--rollback',type=Path);args=parser.parse_args()
 try:
  if args.rollback:print(json.dumps(rollback(args.rollback)))
  else:
   if not all((args.project,args.candidate,args.storage,args.receipt_sha)):parser.error('Explicit project/candidate/storage/receipt-sha required')
   p=prepare(args.project,args.candidate,args.storage,args.receipt_sha)
   if args.apply:
    out,r=apply(p);print(json.dumps(dict(receipt=str(out),**r)))
   else:print(json.dumps(dict(check=True,candidateArchive=str(p['candidate']),candidateSha256=p['new'],protected=p['before'],**p['preserved'])))
 except Exception as error:print(json.dumps(dict(check=False,error=str(error))));raise SystemExit(1)
