import {createHash,randomUUID} from 'node:crypto';
import https from 'node:https';
import {lstat,mkdir,open,realpath,rename,unlink,rmdir,readdir,writeFile,readFile} from 'node:fs/promises';
import {join,resolve,dirname,basename} from 'node:path';
import {execFile} from 'node:child_process';
import {Readable} from 'node:stream';

export const RELEASE_API='https://api.github.com/repos/GSXTY/Somnus-Releases/releases?per_page=30';
export const RELEASE_ATOM='https://github.com/GSXTY/Somnus-Releases/releases.atom';
export const RELEASE_ROOT='https://github.com/GSXTY/Somnus-Releases/releases/download/';
export const MAX_INSTALLER_BYTES=1024*1024*1024;
const VERSION=/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})(?:-beta\.(0|[1-9]\d{0,8}))?$/;
const REDIRECT_HOSTS=new Set(['github.com','api.github.com','release-assets.githubusercontent.com','objects.githubusercontent.com','github-releases.githubusercontent.com']);
export class UpdateError extends Error{constructor(code){super(code);this.code=code;}}
const fail=code=>new UpdateError(code);
export function parsedVersion(value){const match=typeof value==='string'&&VERSION.exec(value);return match?[Number(match[1]),Number(match[2]),Number(match[3]),match[4]===undefined?Infinity:Number(match[4])]:null;}
function compare(a,b){for(let i=0;i<4;i++)if(a[i]!==b[i])return a[i]>b[i]?1:-1;return 0;}
function safeHttps(value){
 let url;try{url=new URL(value);}catch{throw fail('invalid_release');}
 if(url.protocol!=='https:'||url.username||url.password||url.hash||(url.port&&url.port!=='443')||!REDIRECT_HOSTS.has(url.hostname)||value.length>8192)throw fail('invalid_release');
 return url;
}
export async function openReleaseStream(url,{accept='application/octet-stream',timeout=60000,totalTimeout=60*60*1000,deadline=Date.now()+totalTimeout,apiRequest=url===RELEASE_API}={},redirects=0){
 const target=safeHttps(url);if(redirects>5)throw fail('network_error');
 if(Date.now()>=deadline)throw fail('network_error');
 let responseRef;
 const response=await new Promise((resolveResponse,reject)=>{
  let timer;
  const request=https.get(target,{agent:new https.Agent({keepAlive:false}),rejectUnauthorized:true,
   headers:{'User-Agent':'SomnusNext-internal-beta-updater','Accept':accept},timeout},value=>{responseRef=value;value.once('close',()=>clearTimeout(timer));resolveResponse(value);});
  timer=setTimeout(()=>{const error=fail('network_error');responseRef?.destroy(error);request.destroy(error);},Math.max(1,deadline-Date.now()));
  timer.unref?.();
  request.once('timeout',()=>request.destroy(fail('network_error')));
  request.once('error',()=>{clearTimeout(timer);reject(fail('network_error'));});
 });
 if([301,302,303,307,308].includes(response.statusCode)){
  const location=response.headers.location;response.destroy();
  if(typeof location!=='string')throw fail('network_error');
  return openReleaseStream(new URL(location,target).href,{accept,timeout,totalTimeout,deadline,apiRequest},redirects+1);
 }
 if(response.statusCode!==200){const limited=apiRequest&&(response.statusCode===429||(response.statusCode===403&&String(response.headers['x-ratelimit-remaining']).trim()==='0'));response.destroy();throw fail(limited?'api_rate_limited':'network_error');}
 return {headers:response.headers,body:response};
}
export function createElectronReleaseRequest(fetch){
 return async function request(url,{accept='application/octet-stream',timeout=60000,totalTimeout=60*60*1000,deadline=Date.now()+totalTimeout,apiRequest=url===RELEASE_API}={},redirects=0){
  safeHttps(url);if(redirects>5||Date.now()>=deadline)throw fail('network_error');
  const control=new AbortController();
  const total=setTimeout(()=>control.abort(),Math.max(1,deadline-Date.now()));
  let idle;
  try{
   idle=setTimeout(()=>control.abort(),Math.min(timeout,Math.max(1,deadline-Date.now())));
   const response=await fetch(url,{method:'GET',redirect:'manual',credentials:'omit',cache:'no-store',bypassCustomProtocolHandlers:true,
    headers:{'User-Agent':'SomnusNext-internal-beta-updater',Accept:accept},signal:control.signal});
   clearTimeout(idle);
   if([301,302,303,307,308].includes(response.status)){
    const next=response.headers.get('location');await response.body?.cancel().catch(()=>{});clearTimeout(total);control.abort();
    if(typeof next!=='string')throw fail('network_error');
    return request(new URL(next,url).href,{accept,timeout,totalTimeout,deadline,apiRequest},redirects+1);
   }
   if(response.status!==200||!response.body){await response.body?.cancel().catch(()=>{});throw fail(apiRequest&&(response.status===429||(response.status===403&&response.headers.get('x-ratelimit-remaining')?.trim()==='0'))?'api_rate_limited':'network_error');}
   const source=Readable.fromWeb(response.body);
   const reset=()=>{clearTimeout(idle);idle=setTimeout(()=>control.abort(),timeout);};
   const body=Readable.from((async function*(){try{reset();for await(const part of source){reset();yield part;}}finally{clearTimeout(idle);clearTimeout(total);control.abort();source.destroy();}})());
   body.once('close',()=>{clearTimeout(idle);clearTimeout(total);control.abort();source.destroy();});
   const length=response.headers.get('content-length');
   return {headers:length===null?{}:{'content-length':length},body};
  }catch(error){clearTimeout(idle);clearTimeout(total);control.abort();throw error instanceof UpdateError?error:fail('network_error');}
 };
}

export async function boundedBytes(response,limit,totalTimeout=20000){
 const parts=[];let total=0,timer;
 const stopped=new Promise((_,reject)=>{timer=setTimeout(()=>{const error=fail('network_error');response.body.destroy?.();reject(error);},totalTimeout);});
 try{return await Promise.race([(async()=>{for await(const chunk of response.body){const data=Buffer.from(chunk);total+=data.length;if(total>limit)throw fail('invalid_release');parts.push(data);}return Buffer.concat(parts,total);})(),stopped]);}
 finally{clearTimeout(timer);response.body.destroy?.();}
}
function assetUrl(tag,name){return RELEASE_ROOT+encodeURIComponent(tag)+'/'+encodeURIComponent(name);}
function asset(release,name,max){
 const matches=release.assets.filter(item=>item?.name===name&&item.state==='uploaded');
 if(matches.length!==1)throw fail('release_not_ready');
 const item=matches[0];
 if(!Number.isSafeInteger(item.size)||item.size<1||item.size>max||item.browser_download_url!==assetUrl(release.tag_name,name))throw fail('invalid_release');
 return item;
}
export function selectRelease(releases,currentVersion){
 const current=parsedVersion(currentVersion);if(!current||!Array.isArray(releases)||releases.length>30)throw fail('invalid_release');
 let best;
 for(const item of releases){
  if(item?.draft!==false||typeof item.tag_name!=='string'||!item.tag_name.startsWith('v'))continue;
  const version=item.tag_name.slice(1),parsed=parsedVersion(version);
  if(!parsed||(current[3]===Infinity&&Number.isFinite(parsed[3]))||typeof item.prerelease!=='boolean'||item.prerelease!==Number.isFinite(parsed[3])||compare(parsed,current)<=0)continue;
  if(!best||compare(parsed,best.parsed)>0)best={release:item,parsed,version};
 }
 if(!best)return null;
 const {release,version}=best;if(compare(best.parsed,parsedVersion('0.3.0-beta.10'))<0)throw fail('release_not_ready');if(!Array.isArray(release.assets)||release.assets.length>100)throw fail('invalid_release');
 const name='Somnus-Setup-'+version+'-windows-x64.exe',file=asset(release,name,MAX_INSTALLER_BYTES);
 const metadata=asset(release,'Somnus-Update-'+version+'-windows-x64.json',16384);
 const digest=file.digest==null?null:/^sha256:([a-fA-F0-9]{64})$/.exec(file.digest)?.[1]?.toLowerCase();
 if(file.digest!=null&&!digest)throw fail('invalid_release');
 const sidecars=release.assets.filter(item=>item?.name===name+'.sha256'&&item.state==='uploaded');
 if(sidecars.length>1)throw fail('invalid_release');
 const sidecar=sidecars.length?asset(release,name+'.sha256',4096):null;
 if(!digest&&!sidecar)throw fail('unverified_release');
 return {version,tag:release.tag_name,name,size:file.size,url:file.browser_download_url,sha256:digest,metadata:{url:metadata.browser_download_url,size:metadata.size},sidecar:sidecar&&{url:sidecar.browser_download_url,size:sidecar.size}};
}

// Discovery only: release HTML/content is never interpreted or trusted as commands.
export function selectAtomRelease(raw,currentVersion){
 const text=raw.toString('utf8'),current=parsedVersion(currentVersion);
 if(!current||text.length>1024*1024||/<!|<\?(?!xml\s)/i.test(text))throw fail('invalid_release');
 const root=/^\s*(?:<\?xml[^?]*\?>\s*)?<feed\s+([^>]*)>([\s\S]*)<\/feed>\s*$/.exec(text);
 if(!root||!/(?:^|\s)xmlns="http:\/\/www\.w3\.org\/2005\/Atom"(?:\s|$)/.test(root[1]))throw fail('invalid_release');
 const body=root[2],head=body.split('<entry>')[0],ids=[...head.matchAll(/<id>([^<]*)<\/id>/g)];
 if(ids.length!==1||ids[0][1]!=='tag:github.com,2008:https://github.com/GSXTY/Somnus-Releases/releases')throw fail('invalid_release');
 const entries=[...body.matchAll(/<entry>([\s\S]*?)<\/entry>/g)];
 if(entries.length>100||(body.match(/<\/?entry\b/g)||[]).length!==entries.length*2)throw fail('invalid_release');
 let best=null;const seen=new Set();
 for(const [,entry] of entries){
  const ids=[...entry.matchAll(/<id>([^<]*)<\/id>/g)];
  const match=ids.length===1&&/^tag:github\.com,2008:Repository\/1458474107\/(v[^<]+)$/.exec(ids[0][1]);
  const tag=match?.[1],version=tag?.slice(1),parsed=parsedVersion(version);
  if(!parsed||seen.has(tag))throw fail('invalid_release');seen.add(tag);
  const links=[...entry.matchAll(/<link\s+([^<>]*)\/>/g)].map(([,attrs])=>{
   const pairs=[...attrs.matchAll(/([a-z]+)="([^"<>]*)"/g)],out={};
   if(pairs.map(m=>m[0]).join('')!==attrs.replace(/\s/g,'')||pairs.some(m=>Object.hasOwn(out,m[1])?true:!(out[m[1]]=m[2])))throw fail('invalid_release');return out;
  }).filter(link=>link.rel==='alternate');
  if(links.length!==1||links[0].type!=='text/html'||links[0].href!=='https://github.com/GSXTY/Somnus-Releases/releases/tag/'+tag)throw fail('invalid_release');
  if((current[3]===Infinity&&Number.isFinite(parsed[3]))||compare(parsed,current)<=0)continue;
  if(!best||compare(parsed,best.parsed)>0)best={tag,version,parsed};
 }
 if(best&&compare(best.parsed,parsedVersion('0.3.0-beta.10'))<0)throw fail('release_not_ready');
 return {release:best,count:entries.length};
}

export function checksumText(raw,filename){
 const text=raw.toString('utf8').trim();if(/^[a-fA-F0-9]{64}$/.test(text))return text.toLowerCase();
 const match=/^([a-fA-F0-9]{64})[ \t]+[*]?([^\r\n]+)$/.exec(text);
 if(!match||match[2]!==filename)throw fail('unverified_release');
 return match[1].toLowerCase();
}
export function validateInstallManifest(raw,release){
 const value=JSON.parse(raw.toString('utf8'));
 const exact=(object,keys)=>object&&typeof object==='object'&&!Array.isArray(object)&&Object.keys(object).length===keys.length&&keys.every(key=>Object.hasOwn(object,key));
 if(!exact(value,['schema_version','app_id','version','arch','install_contract','installer'])
    ||value.schema_version!==1||value.app_id!=='com.vvfly.somnusnext'||value.version!==release.version||value.arch!=='x64'
    ||value.install_contract!=='wait-parent-pid-v1'||!exact(value.installer,['name','size','sha256'])
    ||value.installer.name!==release.name||value.installer.size!==release.size
    ||typeof value.installer.sha256!=='string'||!/^[a-fA-F0-9]{64}$/.test(value.installer.sha256))throw fail('release_not_ready');
 return value.installer.sha256.toLowerCase();
}
async function ordinary(path,kind){
 const info=await lstat(path);if(info.isSymbolicLink()||!(kind==='directory'?info.isDirectory():info.isFile()))throw fail('unsafe_cache');return info;
}
async function secureCache(cache){
 const parent=await realpath(dirname(resolve(cache)));const target=join(parent,basename(cache));
 await mkdir(target,{mode:0o700}).catch(error=>{if(error.code!=='EEXIST')throw error;});
 await ordinary(target,'directory');if(await realpath(target)!==target)throw fail('unsafe_cache');
 return target;
}
async function clearOldCache(root){
 const rows=await readdir(root,{withFileTypes:true});if(rows.length>100)throw fail('cache_full');
 for(const row of rows){
  const match=/^beta-((?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})(?:-beta\.(?:0|[1-9]\d{0,8}))?)-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.exec(row.name);
  if(!match||!row.isDirectory()||row.isSymbolicLink())continue;
  const folder=join(root,row.name);if(await realpath(folder)!==folder)throw fail('unsafe_cache');
  const files=await readdir(folder);if(files.length>2||files.some(name=>!['download.partial','Somnus-Setup-'+match[1]+'-windows-x64.exe'].includes(name)))throw fail('unsafe_cache');
  for(const name of files){const file=join(folder,name);await ordinary(file,'file');await unlink(file).catch(error=>{if(!['EBUSY','EPERM','EACCES'].includes(error.code))throw error;});}
  await rmdir(folder).catch(()=>{});
 }
}
async function hashFile(file){
 await ordinary(file,'file');const handle=await open(file,'r');const digest=createHash('sha256');let total=0;const prefix=Buffer.alloc(2);
 try{await handle.read(prefix,0,2,0);for await(const chunk of handle.createReadStream({autoClose:false})){total+=chunk.length;if(total>MAX_INSTALLER_BYTES)throw fail('invalid_installer');digest.update(chunk);}}
 finally{await handle.close();}
 if(prefix.toString('ascii')!=='MZ')throw fail('invalid_installer');
 return {size:total,sha256:digest.digest('hex')};
}
export async function markInternetFile(file,url){
 if(process.platform!=='win32')return;
 try{
  const newline=String.fromCharCode(13,10);const data=['[ZoneTransfer]','ZoneId=3','ReferrerUrl=https://github.com/GSXTY/Somnus-Releases/releases','HostUrl='+url,''].join(newline);
  await writeFile(file+':Zone.Identifier',data,{encoding:'utf8',mode:0o600});
  if(await readFile(file+':Zone.Identifier','utf8')!==data)throw Error();
 }catch{throw fail('windows_security_unavailable');}
}
export function installerShellCommand(file,pid=process.pid){
 if(typeof file!=='string'||!Number.isInteger(pid)||pid<1||pid>2147483647)throw fail('install_failed');
 const literal=file.replace(/'/g,"''");
 return "try { $null = Start-Process -FilePath '"+literal+"' -ArgumentList '--somnus-wait-pid="+pid+"' -Verb Open -ErrorAction Stop; exit 0 } catch { exit 1 }";
}
export function spawnVerifiedInstaller(file,pid=process.pid){
 const script=installerShellCommand(file,pid);
 const systemRoot=process.env.SystemRoot||process.env.WINDIR||('C:'+String.fromCharCode(92)+'Windows');
 if(typeof systemRoot!=='string'||!/^[A-Za-z]$/.test(systemRoot[0])||systemRoot[1]!==':'||![47,92].includes(systemRoot.charCodeAt(2))||[...systemRoot].some(c=>c.charCodeAt(0)<32)||systemRoot.includes('..'))return Promise.reject(fail('install_failed'));
 const powershell=join(systemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
 return new Promise((resolveLaunch,reject)=>{
  execFile(powershell,['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],
   {shell:false,windowsHide:true,timeout:120000,maxBuffer:16384},error=>error?reject(fail('install_failed')):resolveLaunch());
 });
}
export function createInternalBetaUpdater({currentVersion,cacheDir,request=openReleaseStream,onState=()=>{},launch=spawnVerifiedInstaller,mark=markInternetFile,quit=()=>{},now=Date.now}){
 let state={phase:'idle',currentVersion},release=null,cached=null,busy=false,checkedAt=null;
 const set=(phase,extra={})=>{state={phase,currentVersion,...extra};try{onState({...state});}catch{}return state;};
 const errorState=error=>set('error',{code:error instanceof UpdateError?error.code:'update_failed'});
 return {
  getState:()=>({...state}),
  async check(){
   if(busy||state.phase==='downloaded'||state.phase==='installing')return {...state};
   if(checkedAt!==null&&now()>=checkedAt&&now()-checkedAt<300000&&['available','current','no-release'].includes(state.phase))return {...state};
   busy=true;checkedAt=null;set('checking');
   try{
    let releases,atom;
    try{const response=await request(RELEASE_API,{accept:'application/vnd.github+json',timeout:15000,totalTimeout:20000});
     releases=JSON.parse((await boundedBytes(response,1024*1024)).toString('utf8'));
    }catch(error){
     if(!(error instanceof UpdateError)||error.code!=='api_rate_limited')throw error;
     try{atom=selectAtomRelease(await boundedBytes(await request(RELEASE_ATOM,{accept:'application/atom+xml',timeout:15000,totalTimeout:20000}),1024*1024),currentVersion);}
     catch(fallback){throw fallback instanceof UpdateError&&fallback.code==='network_error'?fail('api_rate_limited'):fallback;}
    }
    cached=null;
    if(atom){
     if(!atom.release){checkedAt=now();return set(atom.count?'current':'no-release');}
     const {version,tag}=atom.release,name='Somnus-Setup-'+version+'-windows-x64.exe';
     const metadataUrl=assetUrl(tag,'Somnus-Update-'+version+'-windows-x64.json');
     const bytes=await boundedBytes(await request(metadataUrl,{timeout:15000,totalTimeout:20000}),16384);
     let manifest;try{manifest=JSON.parse(bytes.toString('utf8'));}catch{throw fail('release_not_ready');}
     const size=manifest?.installer?.size;if(!Number.isSafeInteger(size)||size<1||size>MAX_INSTALLER_BYTES)throw fail('invalid_release');
     release={version,tag,name,size,url:assetUrl(tag,name),sha256:null,metadata:{url:metadataUrl,size:bytes.length},sidecar:{url:assetUrl(tag,name+'.sha256'),size:null},manifestBytes:bytes};
    }else{release=selectRelease(releases,currentVersion);if(!release){checkedAt=now();return set(releases.length?'current':'no-release');}}
    const metadata=release.manifestBytes??await boundedBytes(await request(release.metadata.url,{timeout:15000,totalTimeout:20000}),16384);
    if(metadata.length!==release.metadata.size)throw fail('invalid_release');
    const manifestHash=validateInstallManifest(metadata,release);
    if(release.sha256&&release.sha256!==manifestHash)throw fail('checksum_mismatch');
    if(release.sidecar){
     const sidecar=await boundedBytes(await request(release.sidecar.url,{timeout:15000,totalTimeout:20000}),4096);
     if(release.sidecar.size!==null&&sidecar.length!==release.sidecar.size)throw fail('unverified_release');
     const checksum=checksumText(sidecar,release.name);
     if(release.sha256&&release.sha256!==checksum)throw fail('checksum_mismatch');
     if(checksum!==manifestHash)throw fail('checksum_mismatch');
     release.sha256=checksum;
    }
    release.sha256=manifestHash;
    checkedAt=now();return set('available',{version:release.version,size:release.size});
   }catch(error){release=null;return errorState(error);}
   finally{busy=false;}
  },
  async download(){
   if(busy||state.phase!=='available'||!release)return {...state};busy=true;const selected=release;
   let handle,folder,partial;set('downloading',{version:selected.version,percent:0});
   try{
    const root=await secureCache(cacheDir);await clearOldCache(root);folder=join(root,'beta-'+selected.version+'-'+randomUUID());
    await mkdir(folder,{mode:0o700});await ordinary(folder,'directory');
    partial=join(folder,'download.partial');handle=await open(partial,'wx',0o600);
    const response=await request(selected.url,{timeout:60000}),digest=createHash('sha256');let count=0,last=0;const started=Date.now();
    const declared=response.headers?.['content-length'];
    if(declared!==undefined&&Number(declared)!==selected.size){response.body.destroy?.();throw fail('invalid_installer');}
    try{
     for await(const chunk of response.body){
      const data=Buffer.from(chunk);count+=data.length;
      if(count>selected.size||count>MAX_INSTALLER_BYTES||Date.now()-started>60*60*1000)throw fail('invalid_installer');
      digest.update(data);let offset=0;while(offset<data.length){const written=await handle.write(data,offset,data.length-offset);if(!written.bytesWritten)throw fail('invalid_installer');offset+=written.bytesWritten;}
      if(Date.now()-last>500){last=Date.now();set('downloading',{version:selected.version,percent:Math.min(100,count*100/selected.size)});}
     }
    }finally{response.body.destroy?.();}
    await handle.sync();await handle.close();handle=null;
    if(count!==selected.size||digest.digest('hex')!==selected.sha256)throw fail('checksum_mismatch');
    const file=join(folder,selected.name);await rename(partial,file);partial=null;
    await mark(file,selected.url);
    const checked=await hashFile(file);if(checked.size!==selected.size||checked.sha256!==selected.sha256)throw fail('checksum_mismatch');
    cached={root,folder,file,...selected};
    return set('downloaded',{version:selected.version,percent:100});
   }catch(error){
    if(handle)await handle.close().catch(()=>{});
    if(partial)await unlink(partial).catch(()=>{});
    if(folder)await rmdir(folder).catch(()=>{});
    return errorState(error);
   }finally{busy=false;}
  },
  async install(){
   if(busy||state.phase!=='downloaded'||!cached)return {...state};busy=true;
   try{
    await ordinary(cached.root,'directory');await ordinary(cached.folder,'directory');
    if(await realpath(cached.folder)!==cached.folder||dirname(cached.file)!==cached.folder)throw fail('unsafe_cache');
    await mark(cached.file,cached.url);
    const checked=await hashFile(cached.file);
    if(checked.size!==cached.size||checked.sha256!==cached.sha256)throw fail('checksum_mismatch');
    await launch(cached.file);set('installing',{version:cached.version});quit();return {...state};
   }catch(error){return errorState(error);}
   finally{busy=false;}
  }
 };
}
