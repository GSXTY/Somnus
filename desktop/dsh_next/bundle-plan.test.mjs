import assert from 'node:assert/strict';
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { copyPluginSources, pluginBundlePlan } from './source-overlay.mjs';

async function workspace(t) {
  const temp = resolve(tmpdir());
  const owner = await mkdtemp(join(temp, 'somnus-bundle-plan-'));
  t.after(async () => {
    assert.equal(dirname(owner), temp);
    await rm(owner, { recursive: true, force: true });
  });
  return owner;
}

test('staged and reused bundles exclude retired packages and preserve other tools', async t => {
  const owner = await workspace(t);
  const tools = join(owner, 'plugins-ui', 'tools');
  const bundles = join(owner, 'app', 'resources', 'bundles');
  async function plugin(base, directory, name) {
    const target = join(base, directory);
    await mkdir(join(target, 'dist'), { recursive: true });
    await writeFile(join(target, 'package.json'), JSON.stringify({ name }));
    await writeFile(join(target, 'dist', 'client.js'), name);
  }
  await plugin(tools, 'waveform-detector', '@local/somnus-waveform-detector');
  await plugin(tools, 'renamed-old-package', '@local/somnus-tool-waveform');
  await plugin(tools, 'waveform-studio-pro', '@custom/studio-pro');
  await plugin(bundles, 'old-studio', '@local/somnus-tool-waveform-studio');
  await plugin(bundles, 'waveform', '@custom/visualizer');
  await plugin(bundles, 'waveform-lite', '@local/somnus-waveform-lite');

  const plan = await pluginBundlePlan(owner, bundles);
  assert.deepEqual(plan.sources.map(file => basename(file)).sort(), ['waveform-detector', 'waveform-studio-pro']);
  assert.deepEqual(plan.retired.map(file => basename(file)).sort(), ['old-studio', 'waveform-lite']);
  await copyPluginSources(plan, bundles, owner);
  assert.deepEqual((await readdir(bundles)).sort(), ['waveform', 'waveform-detector', 'waveform-studio-pro']);
  const backup = (await readdir(owner)).find(name => name.startsWith('retired-somnus-bundles-'));
  assert.equal(await readFile(join(owner, backup, 'old-studio/dist/client.js'), 'utf8'), '@local/somnus-tool-waveform-studio');
  assert.deepEqual((await pluginBundlePlan(owner, bundles)).retired, []);
});

test('retiring a packaged junction preserves its external target', async t => {
  const owner = await workspace(t);
  const bundles = join(owner, 'app', 'resources', 'bundles');
  const sentinel = join(owner, 'external-plugin');
  await mkdir(bundles, { recursive: true });
  await mkdir(sentinel);
  await writeFile(join(sentinel, 'keep.txt'), 'untouched');
  try {
    await symlink(sentinel, join(bundles, 'waveform-lite'), 'junction');
  } catch (error) {
    if (error.code !== 'EPERM') throw error;
    return t.skip('The environment does not permit creating junctions.');
  }
  const plan = await pluginBundlePlan(owner, bundles);
  await copyPluginSources(plan, bundles, owner);
  assert.deepEqual(await readdir(bundles), []);
  const backup = (await readdir(owner)).find(name => name.startsWith('retired-somnus-bundles-'));
  assert.ok((await lstat(join(owner, backup, 'waveform-lite'))).isSymbolicLink());
  assert.equal(await readFile(join(sentinel, 'keep.txt'), 'utf8'), 'untouched');
});
