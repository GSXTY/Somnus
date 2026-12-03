import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PREVIEW_BUNDLES, previewBundleEntries, exact, forbiddenFile, previewBackend, previewEnvironment, previewStandalone } from './release-preview-policy.mjs';
import { overlayArchive, readArchive } from './release-preview.mjs';

test('preview environment drops arbitrary inherited secrets, profiles, executable hooks and proxies', () => {
  const inherited={SystemRoot:'C:\\Windows',PATH:'personal-bin',USERPROFILE:'personal-home',HOME:'personal-home',
    APPDATA:'dev-profile',DSH_HOME:'dev-engine',SOMNUSNEXT_ROOT:'dev',SOMNUS_EXPLORER_ROOT:'dev',
    AI_AGENT_DATA_DIR:'real-records',ANALYTICS_DB_URL:'private-db',DATA_AGENT_REMOTE_TOKEN:'private-token',
    DATA_AGENT_REMOTE_URL:'private-url',DATA_AGENT_REMOTE_CA:'private-ca',OPENAI_API_KEY:'private',
    DEEPSEEK_API_KEY:'private',NODE_OPTIONS:'--require evil.cjs',ELECTRON_RUN_AS_NODE:'1',
    SOMNUS_BACKEND_PORT:'8765',HTTP_PROXY:'private-proxy',UNLISTED_PROVIDER_SECRET:'private'};
  const env=previewEnvironment(inherited,join(tmpdir(),'preview-profile'));
  assert.equal(env.SOMNUS_BACKEND_PORT,'0');assert.equal(env.SOMNUS_PROFILE_CONFIG_ONLY,'1');
  for(const key of Object.keys(inherited))if(!['SystemRoot','PATH','USERPROFILE','HOME','APPDATA','AI_AGENT_DATA_DIR','SOMNUS_BACKEND_PORT'].includes(key))assert.equal(env[key],undefined,key);
  assert.ok(env.AI_AGENT_DATA_DIR.endsWith('preview-profile'+(process.platform==='win32'?'\\':'/')+'data'));
  assert.ok(env.USERPROFILE.includes('preview-profile'));assert.ok(!env.PATH.includes('personal-bin'));
  assert.equal(inherited.DSH_HOME,'dev-engine');
});

test('dynamic port and title patches fail closed for unknown or repeated source', () => {
  const source='const PREFERRED_PORT = resolveBackendPort(process.env.SOMNUS_BACKEND_PORT);';
  assert.match(previewBackend(source),/PREFERRED_PORT = 0/);
  assert.throws(()=>previewBackend(source+source));assert.throws(()=>previewBackend('changed'));
  const main="app.setName('SomnusNext');\nshow: false, autoHideMenuBar: true, title: 'Somnus',\nwindow.setTitle('Somnus');\nwindow.on('page-title-updated', event => event.preventDefault());";
  assert.match(previewStandalone(main),/somnus-preview-badge/);assert.match(previewStandalone(main),/Somnus Preview/);
  assert.throws(()=>exact('a a','a','b','duplicate'));
});

test('release contains exactly declared plugins and filters private artifact names', () => {
  assert.deepEqual([...PREVIEW_BUNDLES],['somnus-home','somnus-feedback','somnus-documents','sql-query','waveform-detector','deep-analysis']);
  assert.deepEqual(previewBundleEntries('somnus-feedback'),['package.json','index.js','cordis.patch.yml','icon.svg','dist/client.js']);
  assert.throws(()=>previewBundleEntries('personal-plugin'));
  for(const name of ['backend/.env','x/.env.local','data/sql_cache.sqlite3','home/auth.json','debug.log','home/.dsh/abc.json','private.key','a.csv'])assert.equal(forbiddenFile(name),true,name);
  for(const name of ['package.json','dist/client.js','python/Lib/site-packages/certifi/cacert.pem','sdk/lib/credentials/credential-chain.js','sdk/core/credentials.mjs','sdk/lib/profiles/session.js'])assert.equal(forbiddenFile(name),false,name);
});

test('ASAR overlay preserves original bytes and unpacked metadata while adding isolated entry',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'somnus-preview-test-')),input=join(folder,'in.asar'),output=join(folder,'out.asar');
  const json=Buffer.from(JSON.stringify({files:{lib:{files:{'main.js':{size:3,offset:'0'}}},'native.node':{size:4,unpacked:true}}}));
  const header=Buffer.alloc(8+Math.ceil(json.length/4)*4);header.writeUInt32LE(header.length-4,0);header.writeUInt32LE(json.length,4);json.copy(header,8);
  const size=Buffer.alloc(8);size.writeUInt32LE(4,0);size.writeUInt32LE(header.length,4);
  await writeFile(input,Buffer.concat([size,header,Buffer.from('old')]));
  await overlayArchive(input,output,new Map([['lib/preview-entry.mjs',Buffer.from('preview')]]));
  const a=await readArchive(output);assert.equal((await a.read('lib/main.js')).toString(),'old');assert.equal((await a.read('lib/preview-entry.mjs')).toString(),'preview');
  assert.equal(a.entries.get('native.node').unpacked,true);assert.equal(a.entries.get('lib/preview-entry.mjs').integrity.algorithm,'SHA256');
  assert.equal((await readFile(input)).subarray(-3).toString(),'old');
});
