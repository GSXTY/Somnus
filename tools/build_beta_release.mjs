/** Sanitized Next runtime -> reviewed NSIS beta installer. Never reads profiles or publishes by default. */
import {createHash} from 'node:crypto';
import {createReadStream, existsSync} from 'node:fs';
import {copyFile, lstat, mkdir, open, readFile, readdir, stat, writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {dirname, isAbsolute, join, relative, resolve, sep} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {readArchive} from '../desktop/dsh_next/release-preview.mjs';
import {verifyFrozenBusinessDefaults} from '../desktop/dsh_next/business-deployment.mjs';

export const APP_ID='com.vvfly.somnusnext';
export const RELEASE_REPOSITORY='GSXTY/Somnus-Releases';
export const INSTALL_CONTRACT='wait-parent-pid-v1';
export const MAX_INSTALLER_BYTES=1024*1024*1024;
const ROOT=fileURLToPath(new URL('../',import.meta.url));
/** Only explicitly reviewed exact public files may suppress these two diagnostic classes. */
export function validatePublicLintPolicy(policy){
  if(policy?.schema_version!==1||!policy.files||typeof policy.files!=='object'||Array.isArray(policy.files))throw new Error('Invalid public lint policy');
  for(const [name,entry] of Object.entries(policy.files)){
    if(!(name.startsWith('asar:')&&name.length>5||name.startsWith('file:resources/'))||name.includes('..')||/[\\*?]/.test(name)||!entry||
      !/^[a-f0-9]{64}$/.test(entry.sha256)||!Array.isArray(entry.codes)||entry.codes.length===0||
      new Set(entry.codes).size!==entry.codes.length||!entry.codes.every(code=>['url-credentials','private-key'].includes(code))||
      typeof entry.public_source!=='string'||!entry.public_source.startsWith('https://')||
      typeof entry.reason!=='string'||!entry.reason.trim())throw new Error('Invalid exact public lint exception: '+name);
    if(entry.alternatives!==undefined){
      if(!Array.isArray(entry.alternatives)||entry.alternatives.length===0||entry.alternatives.length>4)throw new Error('Invalid public lint alternatives: '+name);
      const seen=new Set([entry.sha256]);
      for(const alternative of entry.alternatives){
        if(!alternative||Object.keys(alternative).sort().join(',')!=='public_source,reason,sha256'||
          !/^[a-f0-9]{64}$/.test(alternative.sha256)||seen.has(alternative.sha256)||
          typeof alternative.public_source!=='string'||!alternative.public_source.startsWith('https://')||
          typeof alternative.reason!=='string'||!alternative.reason.trim())throw new Error('Invalid exact public lint alternative: '+name);
        seen.add(alternative.sha256);
      }
    }
  }
  return policy;
}
const PUBLIC_LINT=validatePublicLintPolicy(JSON.parse(await readFile(new URL('../desktop/dsh_next/release-lint-allowlist.json',import.meta.url),'utf8')));
const require=createRequire(import.meta.url);
const SHELL=['Somnus.exe','chrome_100_percent.pak','chrome_200_percent.pak','d3dcompiler_47.dll','dxcompiler.dll','dxil.dll',
  'ffmpeg.dll','icudtl.dat','LICENSE.electron.txt','LICENSES.chromium.html','resources.pak','snapshot_blob.bin',
  'v8_context_snapshot.bin','version','vk_swiftshader.dll','vk_swiftshader_icd.json','vulkan-1.dll'];
const BUNDLES=['somnus-home','somnus-feedback','somnus-documents','sql-query','waveform-detector','deep-analysis'];
const AGENTS={codex:{'@agentclientprotocol/codex-acp':'2.6.0','@openai/codex':'0.166.0'},
  codebuddy:{'@tencent-ai/codebuddy-code':'2.184.0'}};
const PRIVATE_PART=/^(?:\.env(?:\..*)?|\.git|\.ssh|\.codex|\.dsh|__pycache__|\.cache|user-data|userdata|profiles?|auth\.json|credentials\.(?:json|ya?ml|txt)|api[_-]?key(?:\.(?:json|ya?ml|txt))?|debug\.log)$/i;
const PRIVATE_EXTENSION=/\.(?:csv|edf|sqlite3?|db|log|pyc|key|pfx|p12)$/i;

export function forbiddenPath(name){
  const parts=name.replaceAll('\\','/').split('/');
  return parts.some(part=>PRIVATE_PART.test(part))||PRIVATE_EXTENSION.test(name)||
    /^resources\/backend\/_internal\/data(?:\/|$)/i.test(name);
}

export function allowedRuntimePath(name){
  name=name.replaceAll('\\','/');
  if(name.startsWith('/')||name.split('/').includes('..')||forbiddenPath(name))return false;
  if(SHELL.includes(name)||/^locales\/[^/]+\.pak$/.test(name))return true;
  if(/^resources\/(?:app\.asar|icon\.png|somnus\.ico|tray\.ico)$/.test(name))return true;
  if(/^resources\/app\.asar\.unpacked\/.+/.test(name))return true;
  if(/^resources\/backend\/(?:SomnusBackend\.exe|somnus-backend-build\.json|_internal\/.+)$/.test(name))return true;
  if(/^resources\/runtime\/(?:versions\.json|bin\/.+|cli\/.+|primary-runtime\/(?:runtime\.json|dependencies\/(?:node|pnpm|python)\/.+))$/.test(name))return true;
  if(/^resources\/somnus\/[^/]+\.(?:cjs|mjs)$/.test(name)&&!name.includes('.test.'))return true;
  if(/^resources\/somnus\/runtime\/.+\.(?:cjs|mjs|json)$/.test(name)&&!name.includes('.test.'))return true;
  if(/^resources\/somnus\/(?:dsh-oar|node_modules\/node-pty)\/.+/.test(name))return true;
  if(/^resources\/THIRD_PARTY_LICENSES\/.+/.test(name))return true;
  const agent=/^resources\/agents\/(codex|codebuddy)\/(.+)$/.exec(name);
  if(agent)return /^(?:package(?:-lock)?\.json|LICENSE|node\.exe|node_modules\/.+)$/.test(agent[2]);
  const bundle=/^resources\/bundles\/([^/]+)\/(.+)$/.exec(name);
  if(bundle&&BUNDLES.includes(bundle[1]))return /^(?:package\.json|index\.js|cordis\.patch\.yml|icon\.svg|dist\/.+)$/.test(bundle[2]);
  return false;
}

export function lintText(text){
  const checks=[['private-key',/-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/],
    ['github-token',/\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/],
    ['provider-key',/\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}\b/],
    ['url-credentials',/https?:\/\/[^\s/:@"']+:[^\s/@"']+@/]];
  return checks.filter(([,pattern])=>pattern.test(text)).map(([code])=>code);
}
export function lintPayloadText(name,bytes,scope='file'){
  const problems=lintText(bytes.toString('utf8')),entry=PUBLIC_LINT.files[scope+':'+name];
  if(entry&&[entry,...(entry.alternatives||[])].some(candidate=>createHash('sha256').update(bytes).digest('hex')===candidate.sha256))
    return problems.filter(code=>!entry.codes.includes(code));
  return problems;
}
const TEXT=/\.(?:cjs|mjs|js|json|ts|tsx|jsx|py|txt|md|ya?ml|html?|css|nsh)$/i;
export async function sha(file){const hash=createHash('sha256');for await(const chunk of createReadStream(file))hash.update(chunk);return hash.digest('hex')}
async function json(file){return JSON.parse(await readFile(file,'utf8'))}
async function save(file,value){await mkdir(dirname(file),{recursive:true});await writeFile(file,JSON.stringify(value,null,2)+'\n')}
async function physical(file){
  for(let current=resolve(file);;current=dirname(current)){
    const info=await lstat(current);if(info.isSymbolicLink())throw new Error('Linked release input is forbidden');
    if(dirname(current)===current)break;
  }
}
export function assertIndependent(source,output){
  source=resolve(source);output=resolve(output);
  for(const [left,right]of[[source,output],[output,source]]){
    const value=relative(left,right);if(!value||value!== '..'&&!value.startsWith('..'+sep)&&!isAbsolute(value))throw new Error('Release staging must be independent of the runtime input');
  }
}
function assertReleaseOutput(output){
  const within=relative(ROOT,resolve(output)),approved=relative(join(ROOT,'storage/runtime-stage/beta-release1'),resolve(output));
  const inProject=within===''||within!=='..'&&!within.startsWith('..'+sep)&&!isAbsolute(within);
  const inApproved=approved===''||approved!=='..'&&!approved.startsWith('..'+sep)&&!isAbsolute(approved);
  if(inProject&&!inApproved)throw new Error('Use external release storage or the approved beta-release1 stage');
}
export function releaseNames(version){
  const parsed=typeof version==='string'&&version.length<=64&&/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-beta\.([1-9]\d*)$/.exec(version);
  if(!parsed||!parsed.slice(1).every(value=>Number.isSafeInteger(Number(value)))||Number(parsed[4])<10)throw new Error('Release must be beta.10 or later');
  return {installer:`Somnus-Setup-${version}-windows-x64.exe`,metadata:`Somnus-Update-${version}-windows-x64.json`,tag:`v${version}`};
}
export function updateMetadata(version,size,digest){
  const names=releaseNames(version);
  if(!Number.isSafeInteger(size)||size<1||size>MAX_INSTALLER_BYTES||!/[a-f0-9]{64}/.test(digest)||digest.length!==64)throw new Error('Invalid installer size or digest');
  return {schema_version:1,app_id:APP_ID,version,arch:'x64',install_contract:INSTALL_CONTRACT,installer:{name:names.installer,size,sha256:digest}};
}

/** A closed runtime inventory, not a recursive copy of the installed application. */
export async function inventory(source){
  const result=[],excluded=[];
  async function visit(folder,prefix=''){
    const entries=await readdir(folder,{withFileTypes:true});
    for(const entry of entries.sort((a,b)=>a.name.localeCompare(b.name))){
      const name=prefix+entry.name,file=join(folder,entry.name);
      if(entry.isSymbolicLink())throw new Error('Linked release content: '+name);
      if(entry.isDirectory()){
        if(forbiddenPath(name)){excluded.push(name+'/');continue}
        await visit(file,name+'/');
      }else if(entry.isFile()){
        if(allowedRuntimePath(name))result.push(name);else excluded.push(name);
      }
    }
  }
  // Only these roots may even be traversed. Shared documents and arbitrary agent directories are never read.
  for(const name of SHELL)if(existsSync(join(source,name)))result.push(name);
  for(const name of ['locales','resources/backend/_internal','resources/runtime/bin','resources/runtime/cli',
      ...['node','pnpm','python'].map(name=>'resources/runtime/primary-runtime/dependencies/'+name),
      'resources/somnus/runtime','resources/somnus/dsh-oar','resources/somnus/node_modules/node-pty',
      ...BUNDLES.map(name=>'resources/bundles/'+name),
      'resources/THIRD_PARTY_LICENSES',...Object.keys(AGENTS).map(name=>'resources/agents/'+name)]){
    if(existsSync(join(source,name)))await visit(join(source,name),name+'/');
  }
  const support=join(source,'resources/somnus');
  if(existsSync(support))for(const entry of await readdir(support,{withFileTypes:true})){
    const name='resources/somnus/'+entry.name;if(entry.isSymbolicLink())throw new Error('Linked Host runtime');
    if(entry.isFile()&&allowedRuntimePath(name))result.push(name);
  }
  for(const name of ['resources/app.asar','resources/backend/SomnusBackend.exe','resources/backend/somnus-backend-build.json','resources/icon.png','resources/somnus.ico','resources/tray.ico',
      'resources/runtime/versions.json','resources/runtime/primary-runtime/runtime.json'])
    if(existsSync(join(source,name)))result.push(name);
  return {files:[...new Set(result)].sort(),excluded};
}

async function validatePayload(source,version){
  await physical(source);
  await verifyFrozenBusinessDefaults(join(source,'resources/backend'));
  for(const name of [...SHELL,'locales','resources/app.asar','resources/backend/SomnusBackend.exe',
      'resources/runtime/bin','resources/runtime/versions.json','resources/runtime/cli',
      ...['runtime.json','dependencies/node','dependencies/pnpm','dependencies/python'].map(name=>'resources/runtime/primary-runtime/'+name)]){
    if(!existsSync(join(source,name)))throw new Error('Missing required release runtime: '+name);
  }
  const archive=await readArchive(join(source,'resources/app.asar'));
  const manifest=JSON.parse((await archive.read('package.json')).toString());
  if(manifest.version!==version||manifest.main!=='lib/main.js'||manifest.dshDesktopAppId!==APP_ID||/preview/i.test(manifest.name))throw new Error('Runtime is not the matching production Next package');
  const profile=(await archive.read('lib/product-profile.mjs')).toString();
  if(!profile.includes(APP_ID)||profile.includes('SomnusNext-Preview')||!profile.includes("'SomnusNext'"))throw new Error('Production profile policy differs');
  const updater=[...archive.entries.keys()].filter(name=>/\/[^/]*update[^/]*\.(?:mjs|cjs|js)$/.test(name));
  if(!updater.length)throw new Error('The beta runtime lacks its builtin updater');
  const required=await json(join(source,'resources/somnus/runtime/required-host-files.json'));
  if(required.schema_version!==1||!Array.isArray(required.files))throw new Error('Invalid required-host-files contract');
  const expectedHost=await json(join(ROOT,'electron/runtime/required-host-files.json'));
  if(!expectedHost.files.every(name=>required.files.includes(name)))throw new Error('Host runtime manifest omits product-required modules');
  for(const name of required.files){
    if(typeof name!=='string'||!allowedRuntimePath('resources/somnus/'+name)||!existsSync(join(source,'resources/somnus',name)))throw new Error('Required Host runtime is missing');
  }
  for(const name of BUNDLES){
    const bundle=join(source,'resources/bundles',name),pkg=await json(join(bundle,'package.json'));
    if(pkg.exports?.['.']!=='./index.js'||pkg.exports?.['./client']!=='./dist/client.js'||pkg.dsh?.bundle?.patch!=='./cordis.patch.yml')throw new Error('Invalid bundled plugin runtime: '+name);
    for(const entry of ['index.js','cordis.patch.yml','icon.svg','dist/client.js'])if(!existsSync(join(bundle,entry)))throw new Error('Incomplete bundled plugin: '+name);
  }
  for(const [name,dependencies]of Object.entries(AGENTS)){
    const folder=join(source,'resources/agents',name),pkg=await json(join(folder,'package.json')),lock=await json(join(folder,'package-lock.json'));
    for(const [dependency,expected]of Object.entries(dependencies))if(pkg.dependencies?.[dependency]!==expected||lock.packages?.['node_modules/'+dependency]?.version!==expected)throw new Error('Builtin agent dependency lock differs: '+name);
    if(!existsSync(join(folder,'node_modules')))throw new Error('Builtin agent dependencies missing: '+name);
  }
  const unpacked=[];
  for(const [name,entry]of archive.entries){
    if(forbiddenPath(name))throw new Error('Forbidden private-data path inside ASAR: '+name);
    if(entry.link)throw new Error('Linked ASAR payload requires explicit release review: '+name);
    if(entry.unpacked){await physical(join(source,'resources/app.asar.unpacked',name));unpacked.push('resources/app.asar.unpacked/'+name)}
    else if(TEXT.test(name)){
      const problems=lintPayloadText(name,await archive.read(name),'asar');
      if(problems.length)throw new Error('Secret-lint failed inside ASAR: '+name+' ['+problems.join(',')+']');
    }
  }
  return {archive,manifest,unpacked,required_host_files:required.files};
}

export async function buildEnvironment(builderProject=join(ROOT,'electron')){
  // Use one real dependency graph. Cross-version flattened .pnpm search paths
  // are diagnostic-only and are deliberately not used for release packaging.
  const env={...process.env,NODE_PATH:join(resolve(builderProject),'node_modules'),CSC_IDENTITY_AUTO_DISCOVERY:'false'};
  for(const name of ['CSC_LINK','CSC_KEY_PASSWORD','WIN_CSC_LINK','WIN_CSC_KEY_PASSWORD','CSC_NAME'])delete env[name];
  return env;
}

export async function verifyStaged(staged,provenance){
  const found=new Set();
  async function visit(folder,prefix=''){
    for(const entry of await readdir(folder,{withFileTypes:true})){
      const name=prefix+entry.name;
      if(entry.isSymbolicLink()||forbiddenPath(name))throw new Error('Unsafe content added to sanitized runtime');
      if(entry.isDirectory())await visit(join(folder,entry.name),name+'/');
      else if(entry.isFile()){
        if(!allowedRuntimePath(name)||!Object.hasOwn(provenance.files,name)||await sha(join(folder,entry.name))!==provenance.files[name])throw new Error('Sanitized runtime inventory changed');
        found.add(name);
      }
    }
  }
  await visit(staged);
  if(found.size!==Object.keys(provenance.files).length)throw new Error('Sanitized runtime file is missing');
}

export async function stageRuntime({source,output,version,sourceReport,candidateReceipt}){
  source=resolve(source);output=resolve(output);assertIndependent(source,output);releaseNames(version);
  assertReleaseOutput(output);
  if(existsSync(output))throw new Error('Fresh release staging required');
  let origin;
  if(sourceReport){
    const report=await json(sourceReport);
    if(report.ok!==true||report.applicationReady!==true||resolve(report.application)!==source)throw new Error('Source build report does not own this runtime');
    if(typeof report.workspace!=='string')throw new Error('Source build workspace is missing');
    const nested=relative(resolve(report.workspace),source);
    if(!nested||isAbsolute(nested)||nested==='..'||nested.startsWith('..'+sep))throw new Error('Source application escaped its build workspace');
    origin={kind:'source-build',report_sha256:await sha(sourceReport),upstream_commit:report.commit};
  }else if(candidateReceipt){
    const receipt=await json(candidateReceipt);
    if(await sha(join(source,'resources/app.asar'))!==receipt.staged_sha256)throw new Error('Reviewed candidate ASAR receipt differs');
    for(const [name,digest]of Object.entries(receipt.source_hashes||{}))if(await sha(isAbsolute(name)?name:join(ROOT,name))!==digest)throw new Error('Candidate source changed');
    origin={kind:'reviewed-local-candidate-not-clean-ci',receipt_sha256:await sha(candidateReceipt)};
  }else throw new Error('A real source-build report or reviewed local candidate receipt is required');
  const payload=await validatePayload(source,version),list=await inventory(source);
  const files=[...new Set([...list.files,...payload.unpacked])].sort();
  await mkdir(output,{recursive:false});
  const hashes={};
  try{
    let cursor=0,copyError;
    const workers=Array.from({length:Math.min(16,files.length)},async()=>{while(cursor<files.length&&!copyError){const name=files[cursor++];try{
      if(!allowedRuntimePath(name))throw new Error('Release inventory escaped whitelist');
      const from=join(source,name),to=join(output,name);await physical(from);
      if(TEXT.test(name)){
        const problems=lintPayloadText(name,await readFile(from));
        if(problems.length)throw new Error('Secret-lint failed: '+name+' ['+problems.join(',')+']');
      }
      const digest=await sha(from);await mkdir(dirname(to),{recursive:true});await copyFile(from,to);
      if(await sha(to)!==digest||await sha(from)!==digest)throw new Error('Runtime changed while staging: '+name);
      hashes[name]=digest;
    }catch(error){copyError=error;throw error}}});
    await Promise.allSettled(workers);if(copyError)throw copyError;
    await mkdir(join(output,'resources/shared-documents'),{recursive:true});
    const git=spawnSync('git',['-C',ROOT,'rev-parse','HEAD'],{encoding:'utf8',windowsHide:true});
    const commit=process.env.GITHUB_SHA||git.stdout?.trim();
    const provenance={schema_version:1,app_id:APP_ID,version,arch:'x64',install_contract:INSTALL_CONTRACT,origin,
      product_source_commit:/^[a-f0-9]{40}$/.test(commit||'')?commit:null,
      public_lint_allowlist_sha256:await sha(join(ROOT,'desktop/dsh_next/release-lint-allowlist.json')),
      source_directory:source,files:Object.fromEntries(Object.keys(hashes).sort().map(name=>[name,hashes[name]])),omitted_roots:['backend/.env','backend/_internal/data','shared-documents contents','profiles/credentials/user sessions'],
      excluded_files:list.excluded,required_host_files:payload.required_host_files,agents:AGENTS,bundles:BUNDLES,
      secret_lint_passed:true,code_signed:false,published:false};
    await save(output+'.provenance.json',provenance);return provenance;
  }catch(error){await save(output+'.failed.json',{ok:false,error: String(error.message),published:false});throw error}
}

export async function preflight(output,{builderProject=join(ROOT,'electron')}={}){
  const result={platform:process.platform,node:process.versions.node,ready:false,installer_created:false,builder_project:resolve(builderProject)};
  try{
    const local=createRequire(join(resolve(builderProject),'package.json'));
    const cli=local.resolve('electron-builder/out/cli/cli.js');
    const run=spawnSync(process.execPath,[cli,'--version'],{cwd:ROOT,windowsHide:true,encoding:'utf8',env:await buildEnvironment(builderProject)});
    result.builder_cli=cli;result.builder_exit=run.status;result.builder_version=run.status===0?run.stdout.trim():null;
    result.error=run.status===0?null:(run.error?.code||/Cannot find module '[^']+'/.exec(run.stderr||'')?.[0]||'Builder dependency validation failed');
    const expected=(await json(join(ROOT,'electron/package.json'))).devDependencies['electron-builder'];
    result.ready=process.platform==='win32'&&Number(process.versions.node.split('.')[0])>=24&&run.status===0&&result.builder_version===expected;
    if(run.status===0&&result.builder_version!==expected)result.error='Pinned builder version differs';
  }catch(error){result.error=error.code||error.message}
  if(output)await save(output,result);return result;
}

/** Bind the packaging tool to the actual, already hashed Electron shell rather than a developer dependency. */
export async function readPrepackagedElectronVersion(staged,provenance){
  const bytes=await readFile(join(staged,'version'));
  if(createHash('sha256').update(bytes).digest('hex')!==provenance.files?.version)throw new Error('Electron version file differs from sanitized runtime');
  const version=bytes.toString('utf8').trim();
  if(!/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?$/.test(version))throw new Error('Invalid prepackaged Electron version');
  return version;
}

export async function buildInstaller({staged,output,builderProject}){
  staged=resolve(staged);output=resolve(output);assertIndependent(staged,output);
  assertReleaseOutput(output);
  const provenance=await json(staged+'.provenance.json'),version=provenance.version,names=releaseNames(version);
  const product=await json(join(ROOT,'electron/package.json'));
  if(product.version!==version)throw new Error('Packaging project version differs from staged runtime');
  await verifyStaged(staged,provenance);
  const electronVersion=await readPrepackagedElectronVersion(staged,provenance);
  if(existsSync(output)&&(await readdir(output)).length)throw new Error('Use a fresh NSIS output directory');
  await mkdir(output,{recursive:true});const check=await preflight(join(output,'preflight.json'),{builderProject});
  if(!check.ready)throw new Error('Windows NSIS build unavailable; see preflight.json');
  const command=[check.builder_cli,'--projectDir',join(ROOT,'electron'),'--config',join(ROOT,'electron/electron-builder.next-beta.cjs'),
    '--prepackaged',staged,'--win','nsis','--x64','--publish','never','--config.electronVersion='+electronVersion,'--config.directories.output='+output];
  await save(join(output,'build-command.json'),{executable:process.execPath,args:command,electron_version:electronVersion,installer_created:false});
  const log=await open(join(output,'nsis-build.log'),'w');let run;
  try{run=spawnSync(process.execPath,command,{cwd:ROOT,windowsHide:true,stdio:['ignore',log.fd,log.fd],env:await buildEnvironment(check.builder_project)})}finally{await log.close()}
  if(run.error||run.status!==0)throw new Error('NSIS build failed; see nsis-build.log');
  const exe=join(output,names.installer),size=(await stat(exe)).size,digest=await sha(exe);
  const metadata=updateMetadata(version,size,digest);
  await writeFile(exe+'.sha256',digest+'  '+names.installer+'\n');await save(join(output,names.metadata),metadata);
  await save(join(output,'release-provenance.json'),{...provenance,source_directory:undefined,installer:metadata.installer,
    electron_version:electronVersion,builder_config_sha256:await sha(join(ROOT,'electron/electron-builder.next-beta.cjs')),
    packaging_script_sha256:await sha(fileURLToPath(import.meta.url)),nsis_include_sha256:await sha(join(ROOT,'electron/nsis/next-beta.nsh')),
    installer_created:true,published:false});return metadata;
}

async function publishDraft(output){
  const provenance=await json(join(output,'release-provenance.json')),version=provenance.version,names=releaseNames(version);
  const metadata=await json(join(output,names.metadata)),exe=join(output,names.installer);
  const expected=updateMetadata(version,(await stat(exe)).size,await sha(exe));
  if(JSON.stringify(expected)!==JSON.stringify(metadata)||JSON.stringify(provenance.installer)!==JSON.stringify(expected.installer)||!provenance.installer_created||
      (await readFile(exe+'.sha256','utf8')).trim()!==expected.installer.sha256+'  '+names.installer)throw new Error('Release artifacts require successful verification');
  const files=[exe,exe+'.sha256',join(output,names.metadata),join(output,'release-provenance.json')];
  const notes=join(output,'release-notes.txt');await writeFile(notes,'Internal beta. Unsigned Windows x64 installer. Requires reviewed production source and runtime acceptance.\n');
  const run=spawnSync('gh',['release','create',names.tag,...files,'--repo',RELEASE_REPOSITORY,'--draft','--prerelease',
    '--title',`Somnus ${version}`,'--notes-file',notes],{cwd:ROOT,windowsHide:true,stdio:'inherit'});
  if(run.error||run.status!==0)throw new Error('Draft release upload failed');
}

async function main(){
  const {positionals,values}=parseArgs({allowPositionals:true,options:{source:{type:'string'},output:{type:'string'},version:{type:'string'},
    'source-report':{type:'string'},'candidate-receipt':{type:'string'},staged:{type:'string'},'builder-project':{type:'string'}}});
  const action=positionals[0];if(positionals.length!==1)throw new Error('Choose stage, preflight, build, or publish-draft');
  if(action==='preflight'){const result=await preflight(values.output,{builderProject:values['builder-project']});console.log(JSON.stringify(result));if(!result.ready)process.exitCode=1;return}
  if(!values.output)throw new Error('--output is required');
  if(action==='stage'){
    if(!values.source)throw new Error('--source is required');const version=values.version||(await json(join(ROOT,'electron/package.json'))).version;
    const result=await stageRuntime({source:values.source,output:values.output,version,sourceReport:values['source-report'],candidateReceipt:values['candidate-receipt']});
    console.log(JSON.stringify({staged:values.output,version,files:Object.keys(result.files).length}));
  }else if(action==='build'){
    if(!values.staged)throw new Error('--staged is required');console.log(JSON.stringify(await buildInstaller({staged:values.staged,output:values.output,builderProject:values['builder-project']})));
  }else if(action==='publish-draft')await publishDraft(resolve(values.output));
  else throw new Error('Unknown release action');
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();

