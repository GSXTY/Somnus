import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile,writeFile,readdir,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {createInternalBetaUpdater,selectRelease,checksumText,RELEASE_API,RELEASE_ROOT,RELEASE_ATOM,selectAtomRelease,UpdateError,openReleaseStream,boundedBytes,createElectronReleaseRequest,installerShellCommand,markInternetFile} from './internal-beta-updater.mjs';
import {createBetaUpdateController} from './beta-update-controller.mjs';
const version='0.3.0-beta.11',current='0.3.0-beta.10',tag='v'+version,name='Somnus-Setup-'+version+'-windows-x64.exe';
function fixture(changes={}){
 const bytes=Buffer.concat([Buffer.from('MZ'),Buffer.from('Synthetic installer fixture. Not executable.\n'.repeat(4096))]);
 const sha=createHash('sha256').update(bytes).digest('hex');
 const url=RELEASE_ROOT+tag+'/'+name;
 const metadata={schema_version:1,app_id:'com.vvfly.somnusnext',version,arch:'x64',install_contract:'wait-parent-pid-v1',installer:{name,size:bytes.length,sha256:sha}};
 const text=Buffer.from(JSON.stringify(metadata)),sidecar=Buffer.from(sha+'  '+name+'\n'),metaName='Somnus-Update-'+version+'-windows-x64.json';
 const release={draft:false,prerelease:true,tag_name:tag,assets:[
  {name,state:'uploaded',size:bytes.length,digest:'sha256:'+sha,browser_download_url:url},
  {name:metaName,state:'uploaded',size:text.length,browser_download_url:RELEASE_ROOT+tag+'/'+metaName},
  {name:name+'.sha256',state:'uploaded',size:sidecar.length,browser_download_url:url+'.sha256'}]};
 Object.assign(release,changes);
 const calls=[];
 const request=async target=>{
  calls.push(target);
  const data=target===RELEASE_API?Buffer.from(JSON.stringify([release])):target===url?bytes:target===url+'.sha256'?sidecar:target===RELEASE_ROOT+tag+'/'+metaName?text:null;
  assert.ok(data,'No unknown URL accepted: '+target);
  return {headers:{'content-length':String(data.length)},body:Readable.from([data.subarray(0,71),data.subarray(71)])};
 };
 return {bytes,sha,url,release,request,calls,metadata};
}
async function updater(options={}){
 const folder=await mkdtemp(join(tmpdir(),'somnus-updater-fixture-'));
 const f=fixture(),launched=[],quits=[];
 const api=createInternalBetaUpdater({currentVersion:current,cacheDir:join(folder,'updates'),request:f.request,launch:async file=>{launched.push(file);},quit:()=>quits.push(true),...options});
 return {api,...f,folder,launched,quits};
}
test('fixed GitHub fixture downloads actual bytes, verifies SHA and launches only after explicit install',async()=>{
 const f=await updater();
 assert.equal((await f.api.check()).phase,'available');assert.equal(f.calls.includes(f.url),false);
 assert.equal((await f.api.download()).phase,'downloaded');assert.equal(f.launched.length,0);
 assert.equal((await f.api.install()).phase,'installing');assert.equal(f.launched.length,1);assert.equal(f.quits.length,1);
 const actual=await readFile(f.launched[0]);assert.deepEqual(actual,f.bytes);assert.equal(createHash('sha256').update(actual).digest('hex'),f.sha);
 assert.ok(f.calls.every(url=>url===RELEASE_API||url.startsWith(RELEASE_ROOT+tag+'/')));
});
test('install execution rehash rejects cache tampering and never quits',async()=>{
 const f=await updater();await f.api.check();await f.api.download();
 const root=join(f.folder,'updates'),[folder]=await readdir(root),file=join(root,folder,name);
 await writeFile(file,Buffer.from('MZtampered'));
 const result=await f.api.install();assert.equal(result.phase,'error');assert.equal(result.code,'checksum_mismatch');
 assert.equal(f.launched.length,0);assert.equal(f.quits.length,0);
});
test('spawn failure keeps application running, no preemptive shutdown',async()=>{
 const f=await updater({launch:async()=>{throw new UpdateError('install_failed');}});
 await f.api.check();await f.api.download();const result=await f.api.install();
 assert.equal(result.code,'install_failed');assert.equal(f.quits.length,0);
});
test('missing wait-parent protocol metadata and wrong asset URL are errors rather than current',async()=>{
 for(const change of [
  release=>release.assets.splice(1,1),
  release=>{release.assets[0].browser_download_url='https://evil.invalid/program.exe';},
  release=>{release.assets[0].name='different.exe';},
  release=>{release.assets[0].size=1024*1024*1024+1;}
 ]){
  const f=fixture();change(f.release);
  assert.throws(()=>selectRelease([f.release],current),UpdateError);
 }
 const f=await updater({request:async()=>{throw new Error('private network detail');}});
 assert.deepEqual(await f.api.check(),{phase:'error',currentVersion:current,code:'update_failed'});
});
test('bad SHA, sidecar filename and protocol claims cannot become installable',async()=>{
 const f=fixture();f.release.assets[0].digest='sha256:'+'0'.repeat(64);
 const app=await updater({request:f.request});const result=await app.api.check();
 assert.equal(result.code,'checksum_mismatch');assert.equal(f.calls.includes(f.url),false);
 assert.throws(()=>checksumText(Buffer.from(f.sha+'  other.exe'),name),UpdateError);
});
test('truncated installer fails without leaving an installable cached path',async()=>{
 const f=fixture();
 const instance=await updater({request:async url=>{
  if(url===f.url)return {headers:{},body:Readable.from([f.bytes.subarray(0,100)])};
  return f.request(url);
 }});
 await instance.api.check();const result=await instance.api.download();
 assert.equal(result.code,'checksum_mismatch');assert.equal(instance.launched.length,0);
 assert.equal((await instance.api.install()).phase,'error');
});
test('same or older versions and empty release list stay distinct, no downgrade',async()=>{
 const f=fixture();assert.equal(selectRelease([f.release],version),null);
 const parent=await mkdtemp(join(tmpdir(),'somnus-updater-empty-'));
 const service=createInternalBetaUpdater({currentVersion:current,cacheDir:join(parent,'cache'),request:async()=>({body:Readable.from([Buffer.from('[]')])})});
 assert.equal((await service.check()).phase,'no-release');
});
test('parallel checks coalesce work and parallel downloads cannot execute twice',async()=>{
 const f=fixture();let release;const held=new Promise(resolve=>{release=resolve;});
 const service=await updater({request:async url=>{if(url===RELEASE_API)await held;return f.request(url);}});
 const first=service.api.check();assert.equal((await service.api.check()).phase,'checking');
 release();await first;assert.equal(f.calls.filter(url=>url===RELEASE_API).length,1);
 await Promise.all([service.api.download(),service.api.download()]);await service.api.install();await service.api.install();
 assert.equal(service.launched.length,1);
});
function controller(f,answers=[]){
 const dialogs=[],quits=[],launched=[];
 const api=createBetaUpdateController({app:{getVersion:()=>current,getPath:()=>f.folder,quit:()=>quits.push(true)},platform:'win32',
  dialog:{async showMessageBox(options){dialogs.push(options);return {response:answers.shift()??1};}},request:f.request,launch:async file=>launched.push(file)});
 return {api,dialogs,quits,launched};
}
test('quiet startup check never displays dialogs, downloads or installs',async()=>{
 const f=await updater(),c=controller(f);
 await c.api.checkForUpdates({interactive:false});
 assert.equal(c.api.getState().phase,'available');assert.equal(c.dialogs.length,0);assert.equal(c.launched.length,0);assert.ok(!f.calls.includes(f.url));
});
test('native download and install require separate affirmative confirmations with unsigned warning',async()=>{
 const f=await updater(),c=controller(f,[0,1]);
 await c.api.checkForUpdates();assert.equal(c.api.getState().phase,'downloaded');assert.equal(c.dialogs.length,2);
 assert.match(c.dialogs[0].detail,/SHA-256/);assert.match(c.dialogs[0].detail,/未进行企业代码签名/);
 assert.equal(c.quits.length,0);assert.equal(c.launched.length,0);
 await c.api.checkForUpdates();assert.equal(c.quits.length,0);
 const other=await updater(),approved=controller(other,[0,0]);
 await approved.api.checkForUpdates();assert.equal(approved.launched.length,1);assert.equal(approved.quits.length,1);
});

test('stable clients do not silently enter the beta channel',()=>{
 const f=fixture();assert.equal(selectRelease([f.release],'0.3.0'),null);
 assert.equal(selectRelease([f.release],'0.3.0-beta.10').version,version);
});
test('metadata body has a total deadline and unsafe protocols/redirect authorities never open',async()=>{
 const body=new Readable({read(){}});
 await assert.rejects(boundedBytes({body},4096,20),error=>error.code==='network_error');
 assert.equal(body.destroyed,true);
 for(const url of ['http://github.com/a','https://github.com.evil.invalid/a','https://user:pass@github.com/a','https://github.com:444/a','https://github.com/a#fragment']){
  await assert.rejects(openReleaseStream(url),error=>error.code==='invalid_release');
 }
});
test('cache injection is not resumed and unknown residual files block download safely',async()=>{
 const f=await updater();await f.api.check();
 const root=join(f.folder,'updates');await mkdir(root);
 const residual=join(root,'beta-0.3.0-beta.10-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
 await mkdir(residual);await writeFile(join(residual,'unrecognized.exe'),Buffer.from('MZinjection'));
 assert.equal((await f.api.download()).code,'unsafe_cache');assert.equal(f.calls.includes(f.url),false);
 assert.equal(f.launched.length,0);assert.equal(f.quits.length,0);
});

test('Electron transport keeps system proxy support without cookies, arbitrary redirects or response.url trust',async()=>{
 const calls=[];
 const redirected='https://release-assets.githubusercontent.com/github-production-release-asset/fixture?fixed=1';
 const request=createElectronReleaseRequest(async(url,options)=>{
  calls.push({url,options});
  return url===RELEASE_API?new Response(null,{status:302,headers:{location:redirected}}):new Response('synthetic-json',{status:200});
 });
 const bytes=await boundedBytes(await request(RELEASE_API,{timeout:100,totalTimeout:1000}),4096);
 assert.equal(bytes.toString(),'synthetic-json');assert.equal(calls.length,2);
 for(const {options} of calls){assert.equal(options.redirect,'manual');assert.equal(options.credentials,'omit');assert.equal(options.bypassCustomProtocolHandlers,true);assert.equal(options.headers.Authorization,undefined);}
 const bad=createElectronReleaseRequest(async()=>new Response(null,{status:302,headers:{location:'https://evil.invalid/exe'}}));
 await assert.rejects(bad(RELEASE_API),error=>error.code==='invalid_release');
});
test('Windows shell template escapes literal paths and only admits a numeric parent PID',()=>{
 const file=["C:","Users","O\'Brien $cache","back"+String.fromCharCode(96)+"tick","Somnus.exe"].join(String.fromCharCode(92));
 const script=installerShellCommand(file,1234);
 assert.ok(script.includes("O''Brien $cache"));
 assert.ok(script.includes('-Verb Open'));assert.ok(script.includes('--somnus-wait-pid=1234'));
 assert.ok(!script.includes('-Verb RunAs'));assert.ok(!script.includes('ExecutionPolicy'));
 assert.throws(()=>installerShellCommand(file,'12;malicious'),UpdateError);
});
test('MOTW failure prevents an installable state and cancellation never quits',async()=>{
 const f=await updater({mark:async()=>{throw new UpdateError('windows_security_unavailable');}});
 await f.api.check();assert.equal((await f.api.download()).code,'windows_security_unavailable');
 assert.equal(f.launched.length,0);assert.equal(f.quits.length,0);
});
test('downloaded Windows fixture retains a real internet zone marker',async()=>{
 if(process.platform!=='win32')return;
 const f=await updater();await f.api.check();await f.api.download();
 const root=join(f.folder,'updates'),[folder]=await readdir(root);
 const marker=await readFile(join(root,folder,name)+':Zone.Identifier','utf8');
 assert.ok(marker.includes(String.fromCharCode(13,10)+'ZoneId=3'+String.fromCharCode(13,10)));
 assert.ok(marker.includes('HostUrl='+f.url));
});

function atomFeed(tags=[tag]){return Buffer.from('<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><id>tag:github.com,2008:https://github.com/GSXTY/Somnus-Releases/releases</id>'+tags.map(t=>'<entry><id>tag:github.com,2008:Repository/1458474107/'+t+'</id><link rel="alternate" type="text/html" href="https://github.com/GSXTY/Somnus-Releases/releases/tag/'+t+'"/></entry>').join('')+'</feed>');}
test('explicit API rate limit uses official Atom then same-tag manifest and checksum, actual download still verifies',async()=>{
 const f=fixture(),calls=[],folder=await mkdtemp(join(tmpdir(),'somnus-rate-'));
 const core=createInternalBetaUpdater({currentVersion:current,cacheDir:join(folder,'cache'),mark:async()=>{},request:async(url,options)=>{
  calls.push(url);if(url===RELEASE_API)throw new UpdateError('api_rate_limited');
  if(url===RELEASE_ATOM)return {body:Readable.from([atomFeed()])};return f.request(url,options);
 }});
 assert.equal((await core.check()).phase,'available');assert.deepEqual(calls.slice(0,2),[RELEASE_API,RELEASE_ATOM]);
 assert.equal(calls.filter(u=>u===f.url).length,0);assert.equal((await core.download()).phase,'downloaded');
});
test('generic API failure does not fall back, failed checks are never cached',async()=>{
 let calls=0;const core=createInternalBetaUpdater({currentVersion:current,request:async url=>{assert.equal(url,RELEASE_API);calls++;throw new UpdateError('network_error');}});
 assert.equal((await core.check()).code,'network_error');await core.check();assert.equal(calls,2);
});
test('successful checks are cached briefly without extending expiry; rate-limit fallback failure remains explicit',async()=>{
 const f=fixture();let clock=1000;const core=createInternalBetaUpdater({currentVersion:current,request:f.request,now:()=>clock});
 await core.check();const count=f.calls.length;clock+=299999;await core.check();assert.equal(f.calls.length,count);clock++;await core.check();assert.equal(f.calls.length,count*2);
 const failed=createInternalBetaUpdater({currentVersion:current,request:async url=>{throw new UpdateError(url===RELEASE_API?'api_rate_limited':'network_error');}});
 assert.equal((await failed.check()).code,'api_rate_limited');
});
test('Atom rejects spoofed repo, declarations, duplicate tags and foreign links; stable channel stays stable',()=>{
 assert.equal(selectAtomRelease(atomFeed(['v0.3.0-beta.9']),current).release,null);
 assert.equal(selectAtomRelease(atomFeed(['v0.3.1-beta.1']),'0.3.0').release,null);
 for(const data of [atomFeed().toString().replace('Repository/1458474107','Repository/9'),atomFeed().toString().replace('<feed','<!DOCTYPE x><feed'),atomFeed([tag,tag]),atomFeed().toString().replace('/releases/tag/','/evil/tag/')])assert.throws(()=>selectAtomRelease(Buffer.from(data),current));
});
test('Electron transport only classifies API 403 remaining zero or 429 as rate limits',async()=>{
 for(const [url,status,remaining,expected] of [[RELEASE_API,403,'0','api_rate_limited'],[RELEASE_API,429,null,'api_rate_limited'],[RELEASE_API,403,'1','network_error'],[RELEASE_ATOM,403,'0','network_error']]){
  const request=createElectronReleaseRequest(async()=>new Response('denied',{status,headers:remaining===null?{}:{'x-ratelimit-remaining':remaining}}));
  await assert.rejects(request(url),e=>e.code===expected);
 }
});

test('Atom discovery cannot bypass cross-version protocol or sidecar hash mismatch',async()=>{
 for(const bad of ['version','checksum']){
  const f=fixture();const core=createInternalBetaUpdater({currentVersion:current,request:async(url,options)=>{
   if(url===RELEASE_API)throw new UpdateError('api_rate_limited');
   if(url===RELEASE_ATOM)return {body:Readable.from([atomFeed()])};
   if(bad==='version'&&url.endsWith('.json'))return {body:Readable.from([JSON.stringify({...f.metadata,version:'0.3.0-beta.12'})])};
   if(bad==='checksum'&&url.endsWith('.sha256'))return {body:Readable.from(['0'.repeat(64)+'  '+name+'\n'])};
   return f.request(url,options);
  }});
  assert.equal((await core.check()).code,bad==='version'?'release_not_ready':'checksum_mismatch');
 }
});
