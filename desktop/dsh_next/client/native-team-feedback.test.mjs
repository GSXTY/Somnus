import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {compileWorkbench} from './overlay.mjs';
const require=createRequire(new URL('../../../page_design/frontend/package.json',import.meta.url));
const built=await compileWorkbench();const module={exports:{}};
new Function('module','exports','require',built.code)(module,module.exports,id=>id==='@deepseek-ai/dsh-client-ui-primitives'?{}:require(id));
const ui=module.exports;

test('compiled core delegates feedback slots to its installed plugin and preserves account Agent and tools',()=>{
  const rows=[];
  const ctx={reflect:{provide:()=>()=>{}},effect:()=>()=>{},locale:{register:()=>()=>{},bind:()=>key=>key},
    slots:{inject(_name,setup){return setup();},register(options,component){rows.push({options,component});return()=>{};}},
    inject(deps,setup){if(deps.includes('somnusNativeModelStyles'))setup({...ctx,somnusNativeModelStyles:{}});}};
  ui.registerSomnusWorkbench(ctx);
  assert.ok(!rows.some(row=>String(row.options.id||row.options.key).startsWith('somnus-feedback')));
  assert.ok(!rows.some(row=>row.options.id==='somnus-team-feedback'||row.options.key==='somnus-team-feedback'));
  for(const id of ['somnus-account-center','somnus-external-agents','somnus-tools'])assert.ok(rows.some(row=>row.options.id===id||row.options.key===id));
  assert.equal(ui.registerNativeTeamFeedback,undefined);
  assert.equal(ui.NativeTeamFeedback,undefined);
  assert.ok(!built.code.includes('FeedbackWorkspace.tsx'));
});

test('core retains only the compatibility navigation helper without mounting business UI',()=>{
  assert.equal(typeof ui.installNativeFeedbackNavigation,'function');
  const dispose=ui.installNativeFeedbackNavigation(()=>{throw Error('No navigation without explicit event')});
  assert.equal(typeof dispose,'function');dispose();
});
