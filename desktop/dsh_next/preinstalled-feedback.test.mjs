import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import test from 'node:test';
import { pluginBundlePlan, copyPluginSources } from './source-overlay.mjs';
const require = createRequire(import.meta.url);
const { seedBundledPlugins, MARKER_FILE } = require('../../electron/bundled-plugins.cjs');
const project = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const packageName = '@local/somnus-feedback-plugin';
async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), 'somnus-feedback-bundle-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
async function files(directory, prefix='') {
  const names=[];
  for (const entry of await readdir(directory,{withFileTypes:true})) {
    const path=prefix+entry.name;
    if(entry.isDirectory()) names.push(...await files(join(directory,entry.name),path+'/'));
    else names.push(path);
  }
  return names.sort();
}
test('feedback is included in the shared installer/stage plan and only runtime assets ship', async t => {
  const root=await workspace(t), source=join(root,'plugins-ui/somnus-feedback');
  await mkdir(join(source,'dist'),{recursive:true});
  for(const name of ['package.json','index.js','cordis.patch.yml','icon.svg','dist/client.js'])
    await writeFile(join(source,name),name==='package.json'?JSON.stringify({name:packageName}):'runtime');
  await writeFile(join(source,'.env'),'SYNTHETIC_SECRET_DO_NOT_SHIP');
  await writeFile(join(source,'dist/.env'),'SYNTHETIC_SECRET_DO_NOT_SHIP');
  await mkdir(join(source,'src')); await writeFile(join(source,'src/client.ts'),'development only');
  const destination=join(root,'resources/bundles');
  const plan=await pluginBundlePlan(root,destination);
  assert.deepEqual(plan.sources,[source]);
  await copyPluginSources(plan,destination,root);
  assert.deepEqual(await files(join(destination,'somnus-feedback')),['cordis.patch.yml','dist/client.js','icon.svg','index.js','package.json']);
});
test('real installer resources retain the feedback runtime exports and exact compiled client bytes', async t => {
  const root=await workspace(t), resources=join(root,'resources/bundles');
  const plan=await pluginBundlePlan(project,resources);
  const source=plan.sources.find(path=>path.endsWith('somnus-feedback'));
  assert.ok(source,'The real feedback plugin must be built before packaging');
  await copyPluginSources({...plan,sources:[source]},resources,root);
  const bundle=join(resources,'somnus-feedback');
  assert.deepEqual(await files(bundle),['cordis.patch.yml','dist/client.js','icon.svg','index.js','package.json']);
  const pkg=JSON.parse(await readFile(join(bundle,'package.json'),'utf8'));
  assert.equal(pkg.name,packageName);
  assert.equal(pkg.exports['.'],'./index.js');
  assert.equal(pkg.exports['./client'],'./dist/client.js');
  assert.equal(pkg.dsh.bundle.patch,'./cordis.patch.yml');
  const client=await readFile(join(bundle,'dist/client.js'));
  assert.ok(client.length>100); assert.deepEqual(client,await readFile(join(source,'dist/client.js')));
  assert.doesNotMatch(client.toString(),/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|sk-[A-Za-z0-9]{32,}/);
});
test('a fresh profile resolves the real packaged feedback client; disable survives reseeding',async t => {
  const root=await workspace(t), resources=join(root,'resources/bundles');
  const plan=await pluginBundlePlan(project,resources);
  const source=plan.sources.find(path=>path.endsWith('somnus-feedback'));
  assert.ok(source,'The real feedback plugin must be built before packaging');
  const homeSource=plan.sources.find(path=>path.endsWith('somnus-home'));
  assert.ok(homeSource,'Operational overview must remain preinstalled');
  await copyPluginSources({...plan,sources:[homeSource,source]},resources,root);
  const homeManifest=JSON.parse(await readFile(join(resources,'somnus-home/package.json'),'utf8'));
  const expected=[packageName,homeManifest.name];
  assert.ok((await readFile(join(resources,'somnus-home/dist/client.js'))).length>100);
  const bundle=join(resources,'somnus-feedback');
  const shipped=JSON.parse(await readFile(join(bundle,'package.json'),'utf8'));
  assert.equal(shipped.name,packageName);
  const originalClient=await readFile(join(source,'dist/client.js'));
  assert.ok(originalClient.length>100);
  assert.deepEqual(await readFile(join(bundle,'dist/client.js')),originalClient);
  for(const name of ['index.js','cordis.patch.yml','icon.svg']) assert.ok((await readFile(join(bundle,name))).length);
  const home=join(root,'blank-dsh-home'),profile=join(home,'profiles/desktop');
  await mkdir(profile,{recursive:true});
  const initial={name:'fresh-test-profile',private:true,dependencies:{},dsh:{profile:{bundles:[]}}};
  await writeFile(join(profile,'package.json'),JSON.stringify(initial));
  const result=seedBundledPlugins({bundlesDir:resources,dshHome:home});
  if(result.errors.some(error=>/EPERM.*(?:symlink|junction)|operation not permitted.*(?:symlink|junction)/i.test(error))) {
    assert.deepEqual(JSON.parse(await readFile(join(profile,'package.json'),'utf8')),initial);
    t.skip('Sandbox denied creating a junction; real packaged bytes validated, link execution unverified.');return;
  }
  assert.deepEqual(result.errors,[]);assert.deepEqual(result.added,expected);
  let manifest=JSON.parse(await readFile(join(profile,'package.json'),'utf8'));
  assert.deepEqual(manifest.dsh.profile.bundles,expected);
  const link=join(profile,'node_modules',packageName);
  assert.equal(await realpath(link),await realpath(bundle));
  assert.deepEqual(await readFile(join(link,'dist/client.js')),originalClient);
  const second=seedBundledPlugins({bundlesDir:resources,dshHome:home});
  assert.deepEqual(second.added,[]);assert.deepEqual(second.alreadyPresent,expected);
  manifest.dsh.profile.bundles=[homeManifest.name];
  await writeFile(join(profile,'package.json'),JSON.stringify(manifest));
  const disabled=seedBundledPlugins({bundlesDir:resources,dshHome:home});
  assert.deepEqual(disabled.added,[]);assert.deepEqual(disabled.skipped,[packageName]);
  assert.deepEqual(JSON.parse(await readFile(join(profile,'package.json'),'utf8')).dsh.profile.bundles,[homeManifest.name]);
  assert.ok(JSON.parse(await readFile(join(profile,MARKER_FILE),'utf8'))[packageName]);
});
