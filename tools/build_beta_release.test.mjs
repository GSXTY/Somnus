import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {existsSync} from 'node:fs';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {BUSINESS_DEFAULT_INPUTS} from '../desktop/dsh_next/business-deployment.mjs';
import {allowedRuntimePath,forbiddenPath,lintText,lintPayloadText,releaseNames,updateMetadata,MAX_INSTALLER_BYTES,
  inventory,stageRuntime,verifyStaged,sha,assertIndependent,validatePublicLintPolicy,readPrepackagedElectronVersion} from './build_beta_release.mjs';
import {readArchive} from '../desktop/dsh_next/release-preview.mjs';
import {lintReport} from './beta_lint_report.mjs';

const version='0.3.0-beta.10';
const shell=['Somnus.exe','chrome_100_percent.pak','chrome_200_percent.pak','d3dcompiler_47.dll','dxcompiler.dll','dxil.dll',
  'ffmpeg.dll','icudtl.dat','LICENSE.electron.txt','LICENSES.chromium.html','resources.pak','snapshot_blob.bin',
  'v8_context_snapshot.bin','version','vk_swiftshader.dll','vk_swiftshader_icd.json','vulkan-1.dll'];
async function put(root,name,content='public runtime fixture'){const file=join(root,name);await mkdir(join(file,'..'),{recursive:true});await writeFile(file,content)}
function asar(files,unpacked=[]){
  let offset=0;const header={files:{}};
  for(const [name,text]of Object.entries(files)){
    const parts=name.split('/'),leaf=parts.pop();let node=header;
    for(const part of parts)node=node.files[part]??=( {files:{}} );
      const size=Buffer.byteLength(text);node.files[leaf]={size,offset:String(offset),...(unpacked.includes(name)?{unpacked:true}:{})};offset+=size;
  }
  const json=Buffer.from(JSON.stringify(header)),pickle=Buffer.alloc(8+Math.ceil(json.length/4)*4),size=Buffer.alloc(8);
  pickle.writeUInt32LE(pickle.length-4);pickle.writeUInt32LE(json.length,4);json.copy(pickle,8);size.writeUInt32LE(4);size.writeUInt32LE(pickle.length,4);
  return Buffer.concat([size,pickle,...Object.values(files).map(text=>Buffer.from(text))]);
}
async function fixture(t){
  const root=await mkdtemp(join(tmpdir(),'somnus-release-test-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const source=join(root,'input');await mkdir(source);
  for(const name of shell)await put(source,name);
  for(const name of ['locales/en-US.pak','resources/backend/SomnusBackend.exe','resources/backend/_internal/library.dll',
    'resources/runtime/bin/node.cmd','resources/runtime/versions.json','resources/runtime/cli/helper.js',
    'resources/runtime/primary-runtime/runtime.json',...['node','pnpm','python'].map(name=>'resources/runtime/primary-runtime/dependencies/'+name+'/runtime.bin')])await put(source,name);
  const hashes={};
  for(const name of BUSINESS_DEFAULT_INPUTS){
    const bytes=await readFile(new URL('../'+name,import.meta.url));hashes[name]=createHash('sha256').update(bytes).digest('hex');
    if(name.startsWith('server/deployment/'))await put(source,'resources/backend/_internal/'+name,bytes);
  }
  await put(source,'resources/backend/somnus-backend-build.json',JSON.stringify({schemaVersion:1,producer:'SomnusNext PyInstaller',sourceVersion:version,businessDefaultsHashes:hashes}));
  const host=JSON.parse(await readFile(new URL('../electron/runtime/required-host-files.json',import.meta.url),'utf8'));
  for(const name of host.files)await put(source,'resources/somnus/'+name,'module.exports = {}');
  await put(source,'resources/somnus/runtime/required-host-files.json',JSON.stringify(host));
  for(const name of ['somnus-home','somnus-feedback','somnus-documents','sql-query','waveform-detector','deep-analysis']){
    await put(source,`resources/bundles/${name}/package.json`,JSON.stringify({exports:{'.':'./index.js','./client':'./dist/client.js'},dsh:{bundle:{patch:'./cordis.patch.yml'}}}));
    for(const file of ['index.js','dist/client.js','cordis.patch.yml','icon.svg'])await put(source,`resources/bundles/${name}/${file}`);
  }
  for(const name of ['codex','codebuddy']){
    const pkg=JSON.parse(await readFile(new URL(`../desktop/dsh_next/release-builtins/${name}/package.json`,import.meta.url),'utf8'));
    await put(source,`resources/agents/${name}/package.json`,JSON.stringify(pkg));
    await put(source,`resources/agents/${name}/package-lock.json`,JSON.stringify({packages:Object.fromEntries(Object.entries(pkg.dependencies).map(([key,value])=>['node_modules/'+key,{version:value}]))}));
    await put(source,`resources/agents/${name}/node_modules/runtime/index.js`);
  }
  await put(source,'resources/app.asar',asar({'package.json':JSON.stringify({version,main:'lib/main.js',name:'somnus-next-desktop',dshDesktopAppId:'com.vvfly.somnusnext'}),
    'lib/product-profile.mjs':"export const PRODUCT_APP_ID='com.vvfly.somnusnext'; const directory='SomnusNext';",
    'lib/builtin-updater.mjs':'export const publicRuntime=true;'}));
  const report=join(root,'source-report.json');await writeFile(report,JSON.stringify({ok:true,applicationReady:true,application:source,workspace:root,commit:'a'.repeat(40)}));
  return {root,source,report,output:join(root,'clean')};
}

test('runtime whitelist preserves builtin agents, host/native support and document dependencies while rejecting personal data',()=>{
  for(const name of ['resources/agents/codex/node_modules/@openai/codex/bin/codex.js','resources/agents/codebuddy/package-lock.json',
    'resources/runtime/primary-runtime/dependencies/python/Lib/site-packages/docx/api.py',
    'resources/somnus/node_modules/node-pty/prebuilds/win32-x64/conpty.node','resources/backend/_internal/base_library.zip'])assert.equal(allowedRuntimePath(name),true,name);
  for(const name of ['resources/backend/.env','resources/backend/_internal/data/private.csv','resources/shared-documents/customer.docx',
    'resources/agents/personal/profile.json','resources/agents/codex/.codex/auth.json','resources/bundles/custom/index.js','../outside'])assert.equal(allowedRuntimePath(name),false,name);
  assert.equal(forbiddenPath('resources/runtime/.ssh/id_rsa'),true);
});

test('secret lint returns only diagnostic codes, never the matched credential',()=>{
  const secret='sk-proj-'+ 'A'.repeat(45);assert.deepEqual(lintText(secret),['provider-key']);
  assert.ok(!JSON.stringify(lintText(secret)).includes(secret));
  assert.deepEqual(lintText('-----BEGIN PRIVATE KEY-----'),['private-key']);
  assert.deepEqual(lintText('https://name:password@example.invalid'),['url-credentials']);
  assert.deepEqual(lintText('https://api.example.invalid public-model'),[]);
  const publicName='dsh/node_modules/@deepseek-ai/dsh-experimental-inspector/lib/devtools/chunks/issues_manager-ChAfhxvv.js';
  assert.deepEqual(lintPayloadText(publicName,Buffer.from('https://name:password@example.invalid'),'asar'),['url-credentials']);
});

test('installer names, exact updater manifest, size limits and production NSIS identity stay aligned',()=>{
  const names=releaseNames(version);assert.equal(names.installer,'Somnus-Setup-0.3.0-beta.10-windows-x64.exe');
  const metadata=updateMetadata(version,12345,'a'.repeat(64));assert.deepEqual(Object.keys(metadata),['schema_version','app_id','version','arch','install_contract','installer']);
  assert.equal(metadata.install_contract,'wait-parent-pid-v1');assert.equal(metadata.app_id,'com.vvfly.somnusnext');
  assert.ok(Buffer.byteLength(JSON.stringify(metadata))<16384);
  for(const value of ['0.3.0-beta.9','01.3.0-beta.10','0.3.0','0.3.0-beta.010'])assert.throws(()=>releaseNames(value));
  assert.throws(()=>updateMetadata(version,MAX_INSTALLER_BYTES+1,'a'.repeat(64)));
  const require=createRequire(import.meta.url),config=require('../electron/electron-builder.next-beta.cjs');
  assert.equal(config.appId,metadata.app_id);assert.equal(config.publish,null);assert.equal(config.nsis.perMachine,false);
  assert.equal(config.nsis.deleteAppDataOnUninstall,false);assert.equal(config.nsis.oneClick,false);
});

test('sanitizing a complete synthetic runtime omits configs/documents and locks every copied byte',async t=>{
  const f=await fixture(t);
  await put(f.source,'resources/backend/.env','SYNTHETIC_PRIVATE_CONFIG');await put(f.source,'resources/backend/_internal/data/private.csv','SYNTHETIC_PRIVATE_DATA');
  await put(f.source,'resources/shared-documents/customer.docx','SYNTHETIC_PRIVATE_DATA');await put(f.source,'resources/agents/custom/auth.json','SYNTHETIC_PRIVATE_DATA');
  const provenance=await stageRuntime({source:f.source,output:f.output,version,sourceReport:f.report});
  assert.equal(provenance.origin.kind,'source-build');assert.equal(provenance.secret_lint_passed,true);
  assert.ok(!Object.keys(provenance.files).some(forbiddenPath));assert.ok(!Object.keys(provenance.files).some(name=>name.includes('customer')));
  assert.equal(await sha(join(f.source,'resources/app.asar')),await sha(join(f.output,'resources/app.asar')));
  await verifyStaged(f.output,provenance);
  await put(f.output,'resources/backend/.env','SYNTHETIC_PRIVATE_CONFIG');
  await assert.rejects(verifyStaged(f.output,provenance),/Unsafe/);
});

test('missing product Host files and added secret source text fail before an installer is created',async t=>{
  const f=await fixture(t);await put(f.source,'resources/somnus/backend.cjs','const secret="sk-proj-'+ 'B'.repeat(45)+'";');
  await assert.rejects(stageRuntime({source:f.source,output:f.output,version,sourceReport:f.report}),/Secret-lint/);
  const failure=JSON.parse(await readFile(f.output+'.failed.json','utf8'));assert.equal(failure.published,false);assert.ok(!failure.error.includes('B'.repeat(45)));
  assert.throws(()=>assertIndependent(f.source,join(f.source,'copy')),/independent/);
});

test('release sanitizing rejects a missing, replaced or stale frozen deployment before copying',async t=>{
  const f=await fixture(t),certificate=join(f.source,'resources/backend/_internal/server/deployment/business-server-v1.pem');
  const original=await readFile(certificate);await writeFile(certificate,'changed public certificate');
  await assert.rejects(stageRuntime({source:f.source,output:f.output,version,sourceReport:f.report}),/deployment resource differs/);
  await rm(certificate);await assert.rejects(stageRuntime({source:f.source,output:f.output,version,sourceReport:f.report}),/ENOENT/);
  await writeFile(certificate,original);
  const receipt=join(f.source,'resources/backend/somnus-backend-build.json'),record=JSON.parse(await readFile(receipt,'utf8'));
  record.businessDefaultsHashes['server/business_defaults.py']='0'.repeat(64);await writeFile(receipt,JSON.stringify(record));
  await assert.rejects(stageRuntime({source:f.source,output:f.output,version,sourceReport:f.report}),/source receipt differs/);
  assert.equal(existsSync(f.output),false);
});

test('NSIS parent wait is numeric, bounded, before file installation and closes its process handle without killing',async()=>{
  const nsis=await readFile(new URL('../electron/nsis/next-beta.nsh',import.meta.url),'utf8');
  assert.ok(nsis.includes('!macro customInit'));assert.ok(nsis.includes('${StrFilter}'));
  assert.ok(nsis.includes('2147483647'));assert.ok(nsis.includes('WaitForSingleObject(p R2, i 120000)'));
  assert.ok(nsis.indexOf('CloseHandle(p R2)')>nsis.indexOf('WaitForSingleObject'));
  assert.ok(nsis.includes('StrCmp $R3 87 somnus_wait_done'));
  assert.ok(!/TerminateProcess|taskkill|ExecWait|nsExec/.test(nsis));
});

test('source-build provenance rejects sibling-prefix applications, not just different application strings',async t=>{
  const f=await fixture(t);
  await writeFile(f.report,JSON.stringify({ok:true,applicationReady:true,application:f.source,workspace:f.source+'-sibling'}));
  await assert.rejects(stageRuntime({source:f.source,output:f.output,version,sourceReport:f.report}),/escaped its build workspace/);
});

test('CI builds real source and publishes only explicit tag or manual intent after verifying all assets',async()=>{
  const workflow=await readFile(new URL('../.github/workflows/beta-installer.yml',import.meta.url),'utf8');
  assert.ok(workflow.includes('workflow_dispatch:'));assert.ok(!/\n  (?:pull_request|schedule):/.test(workflow));
  assert.match(workflow,/push:\s*\n\s+tags:\s*\n\s+- 'v\*'/);
  assert.match(workflow,/publish_release:[\s\S]*?type: boolean\s*\n\s+default: false/);
  assert.ok(workflow.includes("if: startsWith(github.ref, 'refs/tags/v') || (github.event_name == 'workflow_dispatch' && inputs.publish_release)"));
  assert.ok(workflow.includes('draft                  = $true'));
  assert.ok(workflow.includes('@($exe, $digest, $metadata, $provenance)'));
  assert.ok(workflow.includes('Get-FileHash -LiteralPath $exe -Algorithm SHA256'));
  assert.ok(workflow.includes('$proof.product_source_commit -ne $env:GITHUB_SHA'));
  assert.ok(workflow.indexOf('foreach ($file in @($exe, $digest, $metadata, $provenance))') < workflow.indexOf('$complete = @{ draft = $false }'));
  assert.ok(workflow.includes('node plugins-ui/somnus-feedback/build.mjs'));
  assert.ok(workflow.includes('contents: read'));assert.ok(!workflow.includes('contents: write'));
  assert.ok(workflow.includes('source-build.mjs --build'));assert.ok(workflow.includes('--source $report.application --source-report'));
  assert.ok(workflow.includes('build_beta_release.mjs build --staged'));assert.ok(workflow.includes('actions/upload-artifact@v4'));
  assert.ok(workflow.includes('[IO.Path]::DirectorySeparatorChar'));assert.ok(!workflow.includes("TrimEnd('')"));
  assert.ok(!workflow.includes('publish-draft'));assert.ok(!workflow.includes('GH_TOKEN'));assert.ok(!workflow.includes('--candidate-receipt'));
});

test('public lint policy fails closed for unknown classes, wildcard paths and malformed digests',()=>{
  const entry={sha256:'a'.repeat(64),codes:['url-credentials'],public_source:'https://example.invalid/public-source',reason:'Reviewed public example'};
  assert.doesNotThrow(()=>validatePublicLintPolicy({schema_version:1,files:{'asar:public/file.js':entry}}));
  for(const codes of [['provider-key'],['github-token'],['unknown'],[],['url-credentials','url-credentials']])
    assert.throws(()=>validatePublicLintPolicy({schema_version:1,files:{'asar:public/file.js':{...entry,codes}}}),/Invalid/);
  assert.doesNotThrow(()=>validatePublicLintPolicy({schema_version:1,files:{'file:resources/public/file.js':entry}}));
  for(const name of ['asar:public/*.js','asar:../file.js','file:public/file.js','unknown:resources/file.js','asar:'])
    assert.throws(()=>validatePublicLintPolicy({schema_version:1,files:{[name]:entry}}),/Invalid/);
  assert.throws(()=>validatePublicLintPolicy({schema_version:1,files:{'asar:public/file.js':{...entry,sha256:'invalid'}}}),/Invalid/);
});

async function assertReviewedBytes(qualified,entry,bytes){
  const separator=qualified.indexOf(':'),scope=qualified.slice(0,separator),name=qualified.slice(separator+1);
  assert.deepEqual(lintText(bytes.toString()).sort(),[...entry.codes].sort(),qualified);
  assert.deepEqual(lintPayloadText(name,bytes,scope),[],qualified);
  assert.deepEqual(lintPayloadText(name,bytes,scope==='asar'?'file':'asar').sort(),[...entry.codes].sort(),qualified+' wrong scope');
  assert.deepEqual(lintPayloadText(name+'.other',bytes,scope).sort(),[...entry.codes].sort(),qualified+' wrong path');
  assert.ok(lintPayloadText(name,Buffer.concat([bytes,Buffer.from(' ')]),scope).length>0,qualified);
  for(const injected of ['-----BEGIN PRIVATE KEY-----\nQUJDRA==\n-----END PRIVATE KEY-----',
    'sk-proj-'+'B'.repeat(45),'ghp_'+'C'.repeat(40),'https://name:password@example.invalid']){
    const changed=Buffer.concat([bytes,Buffer.from('\n'+injected+'\n')]);
    for(const code of lintText(injected))assert.ok(lintPayloadText(name,changed,scope).includes(code),qualified+' '+code);
  }
}

test('reviewed jose versions exempt only exact public parser bytes, never key material or another scope',async()=>{
  const policy=validatePublicLintPolicy(JSON.parse(await readFile(new URL('../desktop/dsh_next/release-lint-allowlist.json',import.meta.url),'utf8')));
  const name='asar:dsh/node_modules/jose/dist/webapi/key/import.js',entry=policy.files[name];
  assert.deepEqual(entry.codes,['private-key']);
  for(const version of ['6.2.3','6.3.1']){
    const bytes=await readFile(new URL('../tests/fixtures/public-jose/'+version+'-import.js.txt',import.meta.url));
    const candidate=entry.alternatives.find(row=>row.sha256===createHash('sha256').update(bytes).digest('hex'));
    assert.ok(candidate);assert.ok(candidate.public_source.includes('/v'+version+'/'));
    assert.equal((bytes.toString().match(/-----BEGIN PRIVATE KEY-----/g)||[]).length,1);
    assert.ok(bytes.toString().includes('pkcs8.indexOf('));assert.ok(!bytes.toString().includes('-----END PRIVATE KEY-----'));
    await assertReviewedBytes(name,entry,bytes);
  }
  for(const alternatives of [[],[{sha256:'invalid'}],[{...entry.alternatives[0],codes:['provider-key']}],
    [entry.alternatives[0],entry.alternatives[0]]]){
    assert.throws(()=>validatePublicLintPolicy({schema_version:1,files:{[name]:{...entry,alternatives}}}),/Invalid/);
  }
});

test('lint diagnostics collect every failure as metadata without serializing source or credentials',async t=>{
  const f=await fixture(t),secret='sk-proj-'+'Z'.repeat(45);
  await put(f.source,'resources/app.asar',asar({
    'dsh/node_modules/example/package.json':JSON.stringify({version:'1.2.3'}),
    'dsh/node_modules/example/a.js':'-----BEGIN PRIVATE KEY-----',
    'dsh/node_modules/example/b.js':secret,
    'dsh/node_modules/example/c.js':secret,
  },['dsh/node_modules/example/c.js']));
  await put(f.source,'resources/app.asar.unpacked/dsh/node_modules/example/c.js',secret);
  await put(f.source,'resources/app.asar.unpacked/dsh/node_modules/example/package.json',JSON.stringify({version:'1.2.3'}));
  const result=await lintReport(f.source);assert.equal(result.unresolved,3);assert.equal(result.matches.length,3);
  assert.ok(result.matches.every(row=>row.package_version==='1.2.3'&&/^[a-f0-9]{64}$/.test(row.sha256)));
  assert.ok(!JSON.stringify(result).includes(secret));assert.ok(!JSON.stringify(result).includes('-----BEGIN'));
  const workflow=await readFile(new URL('../.github/workflows/beta-installer.yml',import.meta.url),'utf8');
  assert.ok(workflow.indexOf('node tools/beta_lint_report.mjs')<workflow.indexOf('node tools/build_beta_release.mjs stage'));
  assert.ok(workflow.includes("(Join-Path $env:RUNNER_TEMP 'beta-lint-report.json')"));
  assert.ok(workflow.includes('${{ runner.temp }}/beta-lint-report.json'));
  assert.ok(!workflow.includes("SOMNUS_BETA_OUTPUT 'lint-report.json'"));
  // Diagnostics must not create the directory which NSIS requires to be fresh.
  const nsisOutput=join(f.root,'beta-installer'),reportFile=join(f.root,'beta-lint-report.json');
  await writeFile(reportFile,JSON.stringify(result));
  assert.equal(existsSync(reportFile),true);
  assert.equal(existsSync(nsisOutput),false);
});
const installedArchive=process.env.SOMNUS_RELEASE_REVIEW_ASAR||new URL('../app/resources/app.asar',import.meta.url);
test('every installed reviewed ASAR exception is byte-bound and injected secret classes always fail',{skip:!existsSync(installedArchive)},async()=>{
  const policy=validatePublicLintPolicy(JSON.parse(await readFile(new URL('../desktop/dsh_next/release-lint-allowlist.json',import.meta.url),'utf8')));
  const archive=await readArchive(installedArchive);let checked=0;
  for(const [qualified,entry] of Object.entries(policy.files)){
    if(!qualified.startsWith('asar:')||!archive.entries.has(qualified.slice(5)))continue;
    await assertReviewedBytes(qualified,entry,await archive.read(qualified.slice(5)));checked++;
  }
  assert.ok(checked>0);
});
const installedRuntime=process.env.SOMNUS_RELEASE_REVIEW_RUNTIME;
test('every installed reviewed external exception is byte-bound and never crosses file scope',{skip:!installedRuntime},async()=>{
  const policy=validatePublicLintPolicy(JSON.parse(await readFile(new URL('../desktop/dsh_next/release-lint-allowlist.json',import.meta.url),'utf8')));let checked=0;
  for(const [qualified,entry] of Object.entries(policy.files)){
    if(!qualified.startsWith('file:'))continue;
    await assertReviewedBytes(qualified,entry,await readFile(join(installedRuntime,qualified.slice(5))));checked++;
  }
  assert.ok(checked>0);
});


test('CI lint review artifact contains only the manifest and three reviewed public DevTools script families',async()=>{
  const workflow=await readFile(new URL('../.github/workflows/beta-installer.yml',import.meta.url),'utf8');
  const review=workflow.slice(workflow.indexOf('      - name: Preserve public DevTools lint review inputs'));
  assert.ok(review.includes('if: always()'));
  assert.ok(review.includes('name: beta-public-devtools-lint-review'));
  const paths=review.split('path: |')[1].split('if-no-files-found:')[0].trim().split('\n').map(line=>line.trim());
  assert.deepEqual(paths,[
    '${{ env.SOMNUS_PUBLIC_DEVTOOLS }}/resource-manifest.json',
    '${{ env.SOMNUS_PUBLIC_DEVTOOLS }}/chunks/issues_manager-*.js',
    '${{ env.SOMNUS_PUBLIC_DEVTOOLS }}/chunks/legacy-*.js',
    '${{ env.SOMNUS_PUBLIC_DEVTOOLS }}/entrypoints/lighthouse_worker/lighthouse_worker.js',
  ]);
  assert.ok(workflow.includes('/packages/experimental/inspector/lib/devtools'));
  assert.ok(!review.includes('app.asar'));
});


test('PR source compilation automatically preserves the same bounded public lint review inputs',async()=>{
  const workflow=await readFile(new URL('../.github/workflows/source-build.yml',import.meta.url),'utf8');
  assert.ok(workflow.includes('pull_request:'));
  assert.ok(workflow.includes("- '.github/workflows/source-build.yml'"));
  const review=workflow.slice(workflow.indexOf('      - name: Preserve public DevTools lint review inputs'));
  assert.ok(review.includes('if: always()'));
  assert.ok(review.includes('name: source-public-devtools-lint-review'));
  const paths=review.split('path: |')[1].split('if-no-files-found:')[0].trim().split('\n').map(line=>line.trim());
  assert.deepEqual(paths,[
    '${{ env.SOMNUS_SOURCE_WORKSPACE }}/packages/experimental/inspector/lib/devtools/resource-manifest.json',
    '${{ env.SOMNUS_SOURCE_WORKSPACE }}/packages/experimental/inspector/lib/devtools/chunks/issues_manager-*.js',
    '${{ env.SOMNUS_SOURCE_WORKSPACE }}/packages/experimental/inspector/lib/devtools/chunks/legacy-*.js',
    '${{ env.SOMNUS_SOURCE_WORKSPACE }}/packages/experimental/inspector/lib/devtools/entrypoints/lighthouse_worker/lighthouse_worker.js',
  ]);
  assert.ok(!review.includes('app.asar'));
});


const reviewedDevtools=process.env.SOMNUS_RELEASE_REVIEW_DEVTOOLS;
test('cloud public DevTools byte fixtures match exact exceptions and remain scope-bound',{skip:!reviewedDevtools},async()=>{
  const policy=validatePublicLintPolicy(JSON.parse(await readFile(new URL('../desktop/dsh_next/release-lint-allowlist.json',import.meta.url),'utf8')));
  const prefix='asar:dsh/node_modules/@deepseek-ai/dsh-experimental-inspector/lib/devtools/';let checked=0;
  for(const [qualified,entry] of Object.entries(policy.files)){
    if(!qualified.startsWith(prefix))continue;
    const fixture=join(reviewedDevtools,qualified.slice(prefix.length));
    if(!existsSync(fixture))continue;
    await assertReviewedBytes(qualified,entry,await readFile(fixture));checked++;
  }
  assert.ok(checked>=3);
});


test('prepackaged shell version is read from hash-bound runtime metadata rather than a developer Electron dependency',async t=>{
  const f=await fixture(t);
  await put(f.source,'version','44.7.0\n');
  const provenance={files:{version:await sha(join(f.source,'version'))}};
  assert.equal(await readPrepackagedElectronVersion(f.source,provenance),'44.7.0');
  await put(f.source,'version','45.3.2');
  await assert.rejects(readPrepackagedElectronVersion(f.source,provenance),/differs/);
  for(const version of ['44.7.0 --publish always','44.07.0','44.7','44.7.0\nmalformed']){
    await put(f.source,'version',version);
    await assert.rejects(readPrepackagedElectronVersion(f.source,{files:{version:await sha(join(f.source,'version'))}}),/Invalid/);
  }
});

