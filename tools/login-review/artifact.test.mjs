import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,stat} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
const root=resolve('.');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
test('review HTML is self contained and uses isolated mock transport instead of native authentication',async()=>{
  const html=await readFile('docs/previews/somnus-login-review.html','utf8');
  const manifest=JSON.parse(await readFile('docs/previews/somnus-login-review.manifest.json','utf8'));
  assert.equal(sha(html),manifest.sha256);
  assert.equal(Buffer.byteLength(html),manifest.bytes);
  assert.ok(html.includes("connect-src 'none'"));
  assert.ok(!/<script\b[^>]*\bsrc=/i.test(html));
  assert.ok(!/<link\b[^>]*\bhref=/i.test(html));
  assert.ok(html.includes('data:image/png;base64,'));
  assert.ok(html.includes('__somnusReviewFetch'));
  assert.ok(html.includes('交互预览'));
  assert.ok(!html.includes('localStorage'));
  assert.ok(manifest.actualComponents.includes('LoginScreen'));
  assert.ok(manifest.actualComponents.includes('TaskNotificationSetting'));
  assert.equal(manifest.networkAccess,false);assert.equal(manifest.realAuthentication,false);
});
test('manifest points only to real project sources and separates bundled dependency versions',async()=>{
  const manifest=JSON.parse(await readFile('docs/previews/somnus-login-review.manifest.json','utf8'));
  for(const [name,digest] of Object.entries(manifest.source_hashes)){
    assert.ok(!name.includes('node_modules'));
    const file=resolve(root,name);assert.ok((await stat(file)).isFile());
    assert.match(digest,/^[a-f0-9]{64}$/);
    if(manifest.source_locked)assert.equal(sha(await readFile(file)),digest,name);
  }
  for(const dependency of ['react','react-dom','esbuild'])assert.match(manifest.dependencies[dependency],/^\d+\.\d+\.\d+/);
});
