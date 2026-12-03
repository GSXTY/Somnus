import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../package.json',import.meta.url)),esbuild=createRequire(require.resolve('vite/package.json'))('esbuild');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
async function load(name){const out=await esbuild.build({entryPoints:[fileURLToPath(new URL('../src/feedback/'+name,import.meta.url))],bundle:true,write:false,format:'cjs',platform:'node',packages:'external',loader:{'.css':'empty'}});const module={exports:{}};new Function('module','exports','require',out.outputFiles[0].text)(module,module.exports,require);return module.exports;}
const drawer=await load('FeedbackIssueDrawer.tsx'),client=await load('feedbackApi.ts'),weekly=await load('FeedbackDetails.tsx');
const issue={id:'a'.repeat(32),title:'Shared',summary:'Public',category:'other',product:'P',source:'manual',status:'new',author:{id:'owner',username:'owner',display_name:'Owner'},created_at:1,updated_at:1,priority:'P2',assignee:null,archived:false,has_raw:true,attachment_count:1,can_view_raw:true,can_manage:true,can_update_status:true,withdrawn:false,withdrawn_at:null,can_withdraw:true};
const noop=()=>{};const props={issue,raw:{id:issue.id,raw_text:'PRIVATE_OWNER'},images:[],privateLoading:false,busy:false,people:[],onClose:noop,onRaw:noop,onImages:noop,onHide:noop,onStatus:noop,onManage:noop,onZoom:noop,withdrawalSupported:true,onWithdraw:noop};
function nodes(tree){if(!tree||typeof tree!=='object')return[];return[tree,...[tree.props?.children].flat(20).flatMap(nodes)];}
test('withdrawal requires a real v3 capability; assignee and v2 never get withdraw controls',()=>{
 const render=p=>renderToStaticMarkup(React.createElement(drawer.FeedbackIssueDrawer,p));
 assert.ok(render(props).includes('撤回反馈'));
 assert.ok(!render({...props,withdrawalSupported:false}).includes('撤回反馈'));
 assert.ok(!render({...props,issue:{...issue,can_withdraw:false,can_manage:false,can_view_raw:false,can_update_status:true}}).includes('撤回反馈'));
});
test('actual drawer click honors cancellation and confirmed withdraw/restore use strict booleans',()=>{
 const previous=globalThis.window;const calls=[];let message='';
 try{
  globalThis.window={confirm:text=>{message=text;return false;}};
  let tree=drawer.FeedbackIssueDrawer({...props,onWithdraw:value=>calls.push(value)});
  nodes(tree).find(node=>node.type==='button'&&node.props.children==='撤回反馈').props.onClick();
  assert.deepEqual(calls,[]);assert.match(message,/不是永久删除/);assert.match(message,/可恢复/);
  globalThis.window.confirm=()=>true;
  nodes(tree).find(node=>node.type==='button'&&node.props.children==='撤回反馈').props.onClick();
  tree=drawer.FeedbackIssueDrawer({...props,issue:{...issue,withdrawn:true,withdrawn_at:2},onWithdraw:value=>calls.push(value)});
  nodes(tree).find(node=>node.type==='button'&&node.props.children==='恢复反馈').props.onClick();
  assert.deepEqual(calls,[true,false]);
 }finally{globalThis.window=previous;}
});
test('withdrawn owner can read retained private content while status/manage controls disappear',()=>{
 const html=renderToStaticMarkup(React.createElement(drawer.FeedbackIssueDrawer,{...props,issue:{...issue,withdrawn:true,withdrawn_at:2}}));
 for(const text of ['已撤回','PRIVATE_OWNER','恢复反馈','内容、原文和截图保留'])assert.ok(html.includes(text));
 for(const text of ['更新反馈状态','处理安排','归档反馈'])assert.ok(!html.includes(text));
});
test('network failure cannot optimistically change withdrawal, and repeated requests keep identical intent',async()=>{
 const previous=globalThis.window;const calls=[];globalThis.window={somnusApi:{async request(path,init){calls.push({path,...init});return{status:503,headers:{'content-type':'application/json'},body:new TextEncoder().encode('{"error":{"code":"connection_failed","message":"network unavailable"}}').buffer};}}};
 try{for(let n=0;n<2;n++)await assert.rejects(client.feedbackApi.withdraw(issue.id,true));assert.equal(issue.withdrawn,false);assert.deepEqual(calls.map(call=>JSON.parse(call.body)),[{withdrawn:true},{withdrawn:true}]);assert.equal(calls[0].path,calls[1].path);}finally{globalThis.window=previous;}
});
test('filtered weekly projection clearly describes current visibility instead of an unchanged snapshot',()=>{
 const report={id:'week_2026-11-23',week_start:'2026-11-23',week_end:'2026-11-30',generated_at:1,issue_count:0,method:'rules-v1',model_status:'not_enabled',categories:[],products:[],questions:[],source_issue_ids:[],source_issue_count:0,summary_text:'',filtered_withdrawn:true,projection:'current_visible'};
 const html=renderToStaticMarkup(React.createElement(weekly.FeedbackWeeklyDetail,{report,onIssue:noop,onWeek:noop}));
 assert.ok(html.includes('已移除撤回内容，当前可见汇总'));assert.ok(html.includes('不应视作未过滤的历史快照'));
});
