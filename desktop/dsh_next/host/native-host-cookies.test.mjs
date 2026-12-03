import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('./standalone-main.mjs', import.meta.url), 'utf8');
const start = source.indexOf('export async function removeObsoleteHostCookies');
const end = source.indexOf('\nasync function engineHome', start);
assert.ok(start >= 0 && end > start);
const cleanup = vm.runInNewContext('(' + source.slice(start, end).replace('export ', '') + ')', { URL, createHash });

test('removes only obsolete authority cookies before navigation and retains current authentication on reload', async () => {
  const current = 'dsh-auth-' + createHash('sha256').update('127.0.0.1:4444').digest('base64url');
  const names = new Set(['dsh-auth-old-port', current, 'respiratory_desktop', 'other-app']);
  const removed = [];
  const cookies = {
    get: async filter => {
      assert.equal(filter.url, 'http://127.0.0.1:4444/');
      return [...names].map(name => ({ name }));
    },
    remove: async (url, name) => { assert.equal(url, 'http://127.0.0.1:4444'); removed.push(name); names.delete(name); },
  };
  await cleanup(cookies, 'http://127.0.0.1:4444/?token=fixture');
  await cleanup(cookies, 'http://127.0.0.1:4444/');
  assert.deepEqual(removed, ['dsh-auth-old-port']);
  assert.ok(names.has(current));
  assert.ok(names.has('respiratory_desktop'));
  assert.ok(names.has('other-app'));
  assert.match(source, /await removeObsoleteHostCookies\(session.defaultSession.cookies, url\);[\s\S]*?await window.loadURL\(url\)/);
});

test('does not touch cookies for a non-owned host, and does not navigate after cleanup failure', async () => {
  const cookies = { get: () => { throw new Error('must not read'); } };
  await assert.rejects(cleanup(cookies, 'https://example.com/'), /local HTTP/);
  await assert.rejects(cleanup(cookies, 'http://localhost:4444/'), /local HTTP/);
  await assert.rejects(cleanup({ get: async () => [{ name: 'dsh-auth-old' }], remove: async () => { throw new Error('locked'); } }, 'http://127.0.0.1:4444/'), /locked/);
});
