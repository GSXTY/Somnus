import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { compileWorkbench } from './overlay.mjs';
const require=createRequire(new URL('../../../page_design/frontend/package.json',import.meta.url));
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const compiled=await compileWorkbench();
const module={exports:{}};
new Function('module','exports','require',compiled.code)(module,module.exports,id=>id==='@deepseek-ai/dsh-client-ui-primitives'?{}:require(id));
const ui=module.exports;
test('actual compiled native workbench registers a separate account section and retains external Agent',()=>{
 const sections=[];
 const ctx={reflect:{provide:()=>()=>{}},effect:()=>()=>{},locale:{register:()=>()=>{},bind:()=>key=>key},
  slots:{inject(_name,setup){return setup();},register(options,component){sections.push({options,component});return()=>{};}},
  inject(deps,setup){if(deps.includes('somnusNativeModelStyles'))setup({...ctx,somnusNativeModelStyles:{}});}};
 ui.registerSomnusWorkbench(ctx);
 const account=sections.find(item=>item.options.id==='somnus-account-center');
 const agent=sections.find(item=>item.options.id==='somnus-external-agents');
 assert.ok(account);assert.ok(agent);assert.notEqual(account.component,agent.component);
 const reconnect=sections.find(item=>item.options.id==='somnus-account-reconnecting');
 assert.ok(reconnect);assert.equal(reconnect.options.name,'shell.overlay');assert.equal(reconnect.component,ui.NativeAccountReconnection);
 assert.equal(account.options.name,'settings.section');assert.equal(account.options.label(),'账号中心');
 assert.equal(account.component,ui.NativeAccountSettings);assert.equal(agent.options.label(),'外部 Agent');
 const tree=account.component();assert.equal(tree.props.className,'somnus-native-account-settings');
 const suspense=tree.props.children;assert.equal(suspense.props.children.props.windowsDesktop,true);
});
test('compiled account section lazy-loads the existing full account UI, without global CSS reset',async()=>{
 const loaded=await ui.loadNativeAccountCenter();
 const html=renderToStaticMarkup(React.createElement(loaded.default,{windowsDesktop:true}));
 for(const label of ['账号中心','高级连接设置','不能解锁 Somnus'])assert.ok(html.includes(label));
 assert.ok(!html.includes('Somnus 账号登录'));
 assert.ok(compiled.style.includes('.somnus-account-center .ac-tabs'));
 assert.match(compiled.style,/overflow-y:\s*auto/);
 assert.ok(!compiled.style.includes('antd/dist/reset'));
});
