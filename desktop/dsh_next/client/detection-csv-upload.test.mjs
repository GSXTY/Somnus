import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { DETECTION_CSV_UPLOAD_MARKER, patchDetectionCsvUploadPreload } from './detection-csv-upload.mjs';

const compiled = 'electron.contextBridge.exposeInMainWorld("__DSH_HOST_PATHS__", { pathFor: (file) => electron.webUtils.getPathForFile(file) });';

test('picked CSV uses native upload fallback while other files and images retain their host paths', () => {
  const calls = [];
  let bridge;
  vm.runInNewContext(patchDetectionCsvUploadPreload(compiled), { electron: {
    contextBridge: { exposeInMainWorld(name, value) { assert.equal(name, '__DSH_HOST_PATHS__'); bridge = value; } },
    webUtils: { getPathForFile(file) { calls.push(file.name); return file.path; } },
  } });
  for (const name of ['night.csv', 'Night.CSV', 'night.part.CsV']) {
    assert.equal(bridge.pathFor({ name, path: 'D:\\private\\' + name }), '');
  }
  for (const name of ['notes.txt', 'photo.png', 'report.pdf', 'night.csv.backup']) {
    assert.equal(bridge.pathFor({ name, path: 'D:\\picked\\' + name }), 'D:\\picked\\' + name);
  }
  assert.deepEqual(calls, ['notes.txt', 'photo.png', 'report.pdf', 'night.csv.backup']);
});

test('typed source and installed preload transforms are idempotent and reject unrecognized or duplicate layouts', () => {
  for (const source of [compiled, 'const bridge = { pathFor: (file: File) => webUtils.getPathForFile(file) };']) {
    const patched = patchDetectionCsvUploadPreload(source);
    assert.equal(patched.split(DETECTION_CSV_UPLOAD_MARKER).length, 2);
    assert.equal(patchDetectionCsvUploadPreload(patched), patched);
    assert.throws(() => patchDetectionCsvUploadPreload(source + source), /ambiguous/);
    assert.throws(() => patchDetectionCsvUploadPreload(patched + source), /ambiguous/);
  }
  assert.throws(() => patchDetectionCsvUploadPreload('const bridge = { pathFor(file) { return file.path; } };'), /Unrecognized/);
});

test('source compiler can remove comments and arrow parentheses without losing rebuild idempotence', async () => {
  const require = createRequire(import.meta.url);
  const { transform } = require('../../../page_design/frontend/node_modules/esbuild');
  const source = 'const bridge = { pathFor: (file: File) => webUtils.getPathForFile(file) };';
  const { code } = await transform(patchDetectionCsvUploadPreload(source), { loader: 'ts', minifySyntax: true, legalComments: 'none' });
  assert.equal(patchDetectionCsvUploadPreload(code), code);
  assert.throws(() => patchDetectionCsvUploadPreload(code + code), /ambiguous/);
  const withoutComment = code.replace(/\/\* somnus-detection-csv-upload-v1 \*\//g, '');
  assert.equal(patchDetectionCsvUploadPreload(withoutComment), withoutComment);
  assert.throws(() => patchDetectionCsvUploadPreload(withoutComment + withoutComment), /ambiguous/);
});

test('native picker fallback already uses streamed file receipts and model assembly only projects file handles', async () => {
  const root = new URL('../../../vendor/dsh-next/', import.meta.url);
  const composer = await readFile(new URL('packages/client/ui-conversation/src/client/apply.ts', root), 'utf8');
  const input = await readFile(new URL('packages/client/ui-conversation/src/client/service.ts', root), 'utf8');
  const transport = await readFile(new URL('packages/client/file-upload/src/client/runtime.ts', root), 'utf8');
  const llm = await readFile(new URL('packages/llm/llm/src/index.ts', root), 'utf8');
  const content = await readFile(new URL('packages/llm/llm/src/content.ts', root), 'utf8');
  assert.match(composer, /if \(path === '' \|\| \(!directory && isImageMediaType\(file\.type\)\)\) \{\s+uploads\.push\(file\)/);
  assert.match(input, /if \(attachment\.kind === 'file'\) return \{ type: 'file' as const, receiptId: uploadFor\(attachment\)\.receiptId \}/);
  assert.match(transport, /headers: \{ 'content-type': 'application\/octet-stream' \}/);
  assert.match(llm, /projectedMessages = projectFilesToText\(projectedMessages, ref => this\.fileReadPath\(ref\)\)/);
  const handles = content.slice(content.indexOf('export function fileHandleText'), content.indexOf('/** Replace every file occurrence'));
  assert.match(handles, /ref\.name/);
  assert.match(handles, /ref\.bytes/);
  assert.doesNotMatch(handles, /readFile|readFileStream|arrayBuffer|base64/);
});
