import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { patchLiveTaskEvents,disableLegacyQuestionNotifications,disableSessionLogSettings,patchSomnusVersion } from './native-task-overlay.mjs';
import { disableSessionLogUpload } from '../host/session-log-policy.mjs';
import { compileWorkbench } from './overlay.mjs';

const archive=new URL('../upstream/app.asar',import.meta.url);
test('actual pinned ASAR modules match every exact task/settings policy anchor without modifying the archive',{skip:!existsSync(archive)},async()=>{
  const buffer=readFileSync(archive),header=JSON.parse(buffer.subarray(16,16+buffer.readUInt32LE(12))),base=8+buffer.readUInt32LE(4);
  function read(name){let entry=header;for(const part of ('dsh/node_modules/@deepseek-ai/'+name).split('/'))entry=entry.files[part];return buffer.subarray(base+Number(entry.offset),base+Number(entry.offset)+entry.size).toString()}
  const live=patchLiveTaskEvents(read('dsh-api-session-controller/lib/client.js'),'actual session controller');
  assert.equal(live.split('new CustomEvent(`somnus:live-task-turn`').length-1,1);
  const questions=disableLegacyQuestionNotifications(read('dsh-client-ui-user-questions/lib/client.js'),'actual questions');
  assert.ok(questions.includes('const desktop=void 0;/* Somnus owns'));
  const settings=disableSessionLogSettings(read('dsh-client-ui-settings-session-log/lib/client.js'),'actual settings');
  assert.ok(settings.includes('function apply(ctx){return;'));
  const host=disableSessionLogUpload(read('dsh-session-log-deepseek/lib/index.js'),'actual session-log host');
  const body=/async function apply\(ctx, config\) \{[^]*?\n\}/.exec(host)[0];
  let mounted=0;await vm.runInNewContext(body+';apply')({plugin(){mounted++}},{enabled:true});assert.equal(mounted,0);
  const manifest=JSON.parse(readFileSync(new URL('../../../electron/package.json',import.meta.url),'utf8'));
  const general=patchSomnusVersion(read('dsh-client-ui-settings-general/lib/client.js'),manifest.version,'actual General');
  assert.ok(general.includes(`version:${JSON.stringify(manifest.version)}`));
  assert.ok(!general.includes('version:`0.2.2-rc'));
});
test('real workbench compiles only the Windows notification service and setting, without an in-app task panel',async()=>{
  const output=await compileWorkbench();
  assert.ok(output.code.includes('somnus:live-task-turn'));
  assert.ok(output.code.includes('somnus-task-notifications'));
  assert.ok(!output.code.includes('somnus-task-attention'));
  assert.ok(!output.code.includes('somnus-task-trigger'));
  assert.ok(!output.style.includes('.somnus-task-inbox'));
});
