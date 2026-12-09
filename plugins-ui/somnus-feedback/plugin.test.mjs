import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { compileWorkbench } from '../../desktop/dsh_next/client/overlay.mjs';

const require=createRequire(new URL('../../page_design/frontend/package.json',import.meta.url));
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const compiledCore=await compileWorkbench();
const manifest=JSON.parse(await readFile(new URL('./package.json',import.meta.url),'utf8'));
const bundle=await readFile(process.env.SOMNUS_FEEDBACK_PLUGIN_ARTIFACT||new URL('./dist/client.js',import.meta.url),'utf8');

function load(source,document){
  let descriptor;const network=[];
  const window={matchMedia:()=>({matches:false,addEventListener(){},removeEventListener(){}}),__ModuleLoader__:{load(value){descriptor=value;}},
    somnusApi:{request:async()=>{network.push('request');throw Error('No startup network');}}};
  vm.runInNewContext(source,{window,document,self:{},navigator:{userAgent:'Node'},console,URL,Blob,Headers,Response,Request,AbortController,
    TextEncoder,TextDecoder,setTimeout,clearTimeout,queueMicrotask,fetch:async()=>{network.push('fetch');throw Error('No startup fetch');}});
  assert.ok(descriptor&&typeof descriptor.factory==='function');
  const api=descriptor.factory(id=>require(id));
  return {api,descriptor,network};
}
function context(){
  const rows=[],effects=[],selected=[];
  const layout={panelInfo:{getSnapshot:()=>({activePanelId:'existing-page'})},selectPanel(id){
    if(!rows.some(row=>row.options.name==='main'&&row.options.key===id))throw Error('Unregistered panel');
    selected.push(id);
  }};
  const ctx={layout,reflect:{provide:()=>()=>{}},locale:{register:()=>()=>{},bind:()=>key=>key},
    effect(setup){const dispose=setup();if(typeof dispose==='function')effects.push(dispose);return()=>{};},
    slots:{inject(_name,setup){return setup();},register(options,component){
      const row={options,component};rows.push(row);return()=>{const at=rows.indexOf(row);if(at>=0)rows.splice(at,1);};},
      entries(name){return rows.filter(row=>row.options.name===name);},subscribe(){return()=>{};}},
    inject(deps,setup){if(deps.every(name=>['layout','somnusNativeModelStyles'].includes(name)))
      setup({...ctx,somnusNativeModelStyles:{},get:name=>name==='layout'?layout:undefined});}};
  return {ctx,rows,effects,selected,dispose(){for(const off of effects.reverse())off();}};
}
function fakeDocument(){
  const nodes=[];
  return {nodes,head:{querySelector(){return nodes[0]||null;},appendChild(node){nodes.push(node);}},
    createElement(tag){assert.equal(tag,'style');const attrs=new Map();return {textContent:'',
      setAttribute(name,value){attrs.set(name,value);},getAttribute(name){return attrs.get(name)||null;},
      remove(){const index=nodes.indexOf(this);if(index>=0)nodes.splice(index,1);}};}};
}

test('actual packaged wrapper and host manifest implement an immediately loaded UI-only plugin',async()=>{
  const loaded=load(bundle);
  assert.equal(loaded.descriptor.id,manifest.name);
  assert.equal(manifest.name,'@local/somnus-feedback-plugin');
  assert.equal(manifest.dsh.client.immediately,true);
  assert.equal(manifest.exports['./client'],'./dist/client.js');
  const host=await import('./index.js');assert.equal(typeof host.apply,'function');assert.equal(host.apply(),undefined);
  const patch=await readFile(new URL('./cordis.patch.yml',import.meta.url),'utf8');
  assert.ok(patch.includes(manifest.name));assert.ok(patch.includes('somnus-feedback-plugin'));
  assert.deepEqual(loaded.network,[]);
  for(const privateValue of ['47.107.87.88','D:\\Backup\\Downloads','BEGIN PRIVATE KEY','token_encrypted'])assert.ok(!bundle.includes(privateValue));
});

test('actual plugin registers two feedback pages and legacy alias without duplicating a sidebar item',()=>{
  const {api,network}=load(bundle),c=context();api.apply(c.ctx);
  const side=c.rows.filter(row=>row.options.name==='sidebar.panellist');
  assert.deepEqual(side.map(row=>[row.options.id,row.options.label(),row.options.order]),[
    ['somnus-feedback-dashboard','反馈总览',-29],['somnus-feedback-issues','反馈列表',-28]]);
  const main=c.rows.filter(row=>row.options.name==='main');
  assert.equal(main.length,3);assert.ok(main.some(row=>row.options.key==='somnus-team-feedback'));
  assert.equal(main.find(row=>row.options.key==='somnus-team-feedback').component,api.FeedbackIssues);
  assert.equal(api.FeedbackOverview().props.page,'dashboard');assert.equal(api.FeedbackIssues().props.page,'issues');
  assert.deepEqual(network,[]);c.dispose();
});

test('plugin-owned navigation and filter singleton stay joined across overview to list and dispose cleanly',async()=>{
  const {api,network}=load(bundle),c=context();api.apply(c.ctx);
  api.openFeedbackIssues({priority:'high',range:'30d'});
  assert.deepEqual(c.selected,['somnus-feedback-issues']);
  const snapshot=()=>React.createElement('pre',null,JSON.stringify(api.useFeedbackFilters()));
  const html=renderToStaticMarkup(React.createElement(snapshot));
  assert.ok(html.includes('&quot;priority&quot;:&quot;high&quot;'));
  assert.ok(html.includes('&quot;range&quot;:&quot;30d&quot;'));
  c.dispose();api.openFeedbackIssues({priority:'P0'});
  assert.deepEqual(c.selected,['somnus-feedback-issues']);
  assert.deepEqual(network,[]);
});

test('feedback CSS is loaded only on its page and reference-counted within its own root scope',()=>{
  const document=fakeDocument(),{api}=load(bundle,document),c=context();api.apply(c.ctx);
  assert.equal(document.nodes.length,0);
  const first=api.retainFeedbackStyles(),second=api.retainFeedbackStyles();
  assert.equal(document.nodes.length,1);
  const style=document.nodes[0];assert.ok(style.textContent.startsWith('.somnus-feedback-plugin'));
  assert.ok(style.textContent.includes('.somnus-feedback-plugin {\n.somnus-feedback'));
  assert.equal(style.getAttribute('data-somnus-feedback-users'),'2');
  first();first();assert.equal(document.nodes.length,1);
  second();assert.equal(document.nodes.length,0);c.dispose();
});

test('shared permission-aware feedback UI lazy-loads from the actual bundle without a startup upload',async()=>{
  const {api,network}=load(bundle);
  const shared=await api.loadFeedbackPage();
  const overview=renderToStaticMarkup(React.createElement(shared.default,{initialPage:'dashboard'}));
  const issues=renderToStaticMarkup(React.createElement(shared.default,{initialPage:'issues'}));
  assert.ok(overview.includes('反馈总览'));assert.ok(issues.includes('反馈列表'));
  assert.ok(!overview.includes('PRIVATE_MARKER'));assert.ok(!issues.includes('PRIVATE_MARKER'));
  assert.deepEqual(network,[]);
});

test('actual home and feedback plugins occupy the first three native sidebar positions after core delegation',async()=>{
  const core={exports:{}};
  new Function('module','exports','require',compiledCore.code)(core,core.exports,id=>id==='@deepseek-ai/dsh-client-ui-primitives'?{}:require(id));
  const c=context();core.exports.registerSomnusWorkbench(c.ctx);
  assert.ok(!c.rows.some(row=>String(row.options.id||row.options.key).startsWith('somnus-feedback')));
  const homeSource=await readFile(new URL('../somnus-home/dist/client.js',import.meta.url),'utf8');
  const home=load(homeSource),feedback=load(bundle);
  home.api.apply(c.ctx);feedback.api.apply(c.ctx);
  const side=c.rows.filter(row=>row.options.name==='sidebar.panellist').sort((a,b)=>(a.options.order||0)-(b.options.order||0));
  assert.deepEqual(side.slice(0,3).map(row=>[row.options.id,row.options.label(),row.options.order]),[
    ['plugin-home','运营总览',-30],['somnus-feedback-dashboard','反馈总览',-29],['somnus-feedback-issues','反馈列表',-28]]);
  assert.equal(side.filter(row=>row.options.id==='somnus-feedback-dashboard').length,1);
  assert.equal(side.filter(row=>row.options.id==='somnus-feedback-issues').length,1);
  c.dispose();
});
