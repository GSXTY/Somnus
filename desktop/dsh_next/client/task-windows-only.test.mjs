import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import vm from 'node:vm';

const require=createRequire(new URL('../../../page_design/frontend/package.json',import.meta.url));
const {build}=require('esbuild');
const output=await build({entryPoints:[fileURLToPath(new URL('./task-notifications.tsx',import.meta.url))],bundle:true,
  write:false,format:'cjs',jsx:'automatic',external:['react','react/jsx-runtime'],loader:{'.css':'empty'}});
const code=output.outputFiles[0].text;
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('actual notification registration exposes only General settings; native failure never mounts an app overlay',async()=>{
  const slots=[],notices=[],listeners=new Map(),opened=[];
  let nativeListener,dispose;let unsubscriptions=0;
  const status={getSnapshot:()=>new Map(),subscribe:()=>()=>unsubscriptions++};
  const list={getSnapshot:()=>({phase:'ready',byId:{'session-abc':{}}}),subscribe:()=>()=>unsubscriptions++};
  const module={exports:{}};
  const jsx=(type,props)=>({type,props});
  vm.runInNewContext(code,{module,exports:module.exports,console,Symbol,Map,Set,Promise,
    require:name=>name==='react'?{useSyncExternalStore:(_subscribe,getSnapshot)=>getSnapshot()}:{jsx,jsxs:jsx},
    window:{localStorage:{getItem:()=>null,setItem(){}},addEventListener:(name,fn)=>listeners.set(name,fn),removeEventListener:name=>listeners.delete(name),
      somnusApi:{taskNotifications:{show:async notice=>{notices.push(notice);return 'unsupported'},close:async()=>{},
        subscribe:fn=>{nativeListener=fn;return()=>{nativeListener=undefined}}}}}});
  const scope={uiSession:{sessionStatus:status},sessions:{list},uiWorkspace:{openSession:async id=>opened.push(id)},
    effect:fn=>{dispose=fn()},slots:{inject:(name,factory)=>{factory();return()=>{}},register:(options,Component)=>{slots.push({options,Component});return()=>{}}}};
  module.exports.registerTaskNotifications({inject:(_names,fn)=>fn(scope)});
  assert.deepEqual(slots.map(value=>value.options.name),['settings.general.item']);
  assert.equal(module.exports.TaskAttentionPanel,undefined);
  listeners.get('somnus:live-task-turn')({detail:{sessionId:'session-abc',turn:1,seq:1,type:'turn/start'}});
  listeners.get('somnus:live-task-turn')({detail:{sessionId:'session-abc',turn:1,seq:2,type:'turn/end',reason:'completed'}});
  await tick();assert.equal(notices.length,1);
  const element=slots[0].Component();const setting=element.type(element.props);const tree=JSON.stringify(setting);
  assert.ok(tree.includes('Windows'));assert.ok(tree.includes('status'));assert.ok(!tree.includes('somnus-task-attention'));
  nativeListener({type:'activated',id:notices[0].id});await tick();assert.deepEqual(opened,['session-abc']);
  dispose();assert.equal(listeners.size,0);assert.equal(unsubscriptions,2);assert.equal(nativeListener,undefined);
});

test('removed task panel has no floating CSS or production shell-overlay registration',()=>{
  const source=readFileSync(new URL('./task-notifications.tsx',import.meta.url),'utf8');
  const css=readFileSync(new URL('./task-notifications.css',import.meta.url),'utf8');
  assert.ok(!source.includes('shell.overlay'));assert.ok(!source.includes('TaskAttentionPanel'));
  assert.ok(!css.includes('position:fixed'));assert.ok(!css.includes('somnus-task-trigger'));
  const preview=readFileSync(new URL('../../../tools/login-review/ReviewApp.tsx',import.meta.url),'utf8');
  assert.ok(!preview.includes('TaskAttentionPanel'));
});
