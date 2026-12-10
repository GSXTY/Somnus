import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { nextBetaVersion, readVersions, writeVersions } from './bump_version.mjs';

const run = promisify(execFile);
const script = fileURLToPath(new URL('./bump_version.mjs', import.meta.url));

async function fixture(packageVersion = '0.3.0-beta.10', appVersion = packageVersion) {
  const base = await mkdtemp(join(tmpdir(), 'somnus-bump-'));
  await mkdir(join(base, 'electron'), { recursive: true });
  await writeFile(
    join(base, 'electron/package.json'),
    `{\n  "name": "somnus",\n  "version": "${packageVersion}",\n  "main": "main.cjs"\n}\n`,
  );
  await writeFile(join(base, 'app_version.py'), `APP_VERSION = '${appVersion}'\nAPP_ID = 'vvfly-respiratory-viewer'\n`);
  return base;
}

async function cli(base, ...args) {
  return run(process.execPath, [script, ...args], {
    env: { ...process.env, SOMNUS_VERSION_ROOT: base },
  });
}

test('increments the trailing beta number only', () => {
  assert.equal(nextBetaVersion('0.3.0-beta.10'), '0.3.0-beta.11');
  assert.equal(nextBetaVersion('0.3.0-beta.99'), '0.3.0-beta.100');
  assert.throws(() => nextBetaVersion('0.3.0'), /expected X\.Y\.Z-beta\.N/);
});

test('writes both version sources and keeps the surrounding JSON intact', async () => {
  const base = await fixture();
  const settled = await writeVersions('0.3.0-beta.11', base);
  assert.deepEqual(settled, { packageJson: '0.3.0-beta.11', appVersion: '0.3.0-beta.11' });

  const manifest = JSON.parse(await readFile(join(base, 'electron/package.json'), 'utf8'));
  assert.equal(manifest.version, '0.3.0-beta.11');
  assert.equal(manifest.main, 'main.cjs');
  assert.match(await readFile(join(base, 'app_version.py'), 'utf8'), /APP_VERSION = '0\.3\.0-beta\.11'/);
});

test('--next bumps both files through the command line', async () => {
  const base = await fixture('0.3.0-beta.7');
  const { stdout } = await cli(base, '--next');
  assert.match(stdout, /Bumped to 0\.3\.0-beta\.8/);
  assert.deepEqual(await readVersions(base), { packageJson: '0.3.0-beta.8', appVersion: '0.3.0-beta.8' });
});

test('--check reports drift and fails', async () => {
  const base = await fixture('0.3.0-beta.11', '0.3.0-beta.10');
  await assert.rejects(cli(base, '--check'), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /disagree/);
    return true;
  });
});

test('refuses to bump while the two files already disagree', async () => {
  const base = await fixture('0.3.0-beta.11', '0.3.0-beta.10');
  await assert.rejects(cli(base, '--next'), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /Refusing to bump while the files disagree/);
    return true;
  });
});

test('rejects a version the installer naming contract cannot carry', async () => {
  const base = await fixture();
  await assert.rejects(cli(base, '0.3.0'), (error) => {
    assert.match(error.stderr, /expected X\.Y\.Z-beta\.N/);
    return true;
  });
  assert.deepEqual(await readVersions(base), { packageJson: '0.3.0-beta.10', appVersion: '0.3.0-beta.10' });
});