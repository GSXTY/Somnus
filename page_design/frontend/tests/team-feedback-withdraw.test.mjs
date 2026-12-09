import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../package.json',import.meta.url)),esbuild=createRequire(require.resolve('vite/package.json'))('esbuild');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
async function load(name,react=React){const out=await esbuild.build({entryPoints:[fileURLToPath(new URL('../src/feedback/'+name,import.meta.url))],bundle:true,write:false,format:'cjs',platform:'node',packages:'external',loader:{'.css':'empty'}});const module={exports:{}};new Function('module','exports','require',out.outputFiles[0].text)(module,module.exports,id=>id==='react'?react:require(id));return module.exports;}
const drawer=await load('FeedbackIssueDrawer.tsx'),client=await load('feedbackApi.ts'),weekly=await load('FeedbackDetails.tsx');
const issue={id:'a'.repeat(32),title:'Shared',summary:'Public',category:'other',product:'P',source:'manual',status:'new',author:{id:'owner',username:'owner',display_name:'Owner'},created_at:1,updated_at:1,priority:'P2',assignee:null,archived:false,has_raw:true,attachment_count:1,can_view_raw:true,can_manage:true,can_update_status:true,withdrawn:false,withdrawn_at:null,can_withdraw:true};
const noop=()=>{};const props={issue,raw:{id:issue.id,raw_text:'PRIVATE_OWNER'},images:[],privateLoading:false,busy:false,people:[],onClose:noop,onRaw:noop,onImages:noop,onHide:noop,onStatus:noop,onManage:noop,onZoom:noop,withdrawalSupported:true,onWithdraw:noop};
function nodes(tree){if(!tree||typeof tree!=='object')return[];return[tree,...[tree.props?.children,typeof tree.props?.footer==='function'?null:tree.props?.footer].flat(20).flatMap(nodes)];}
test('withdrawal requires a real v3 capability; assignee and v2 never get withdraw controls',()=>{
 const render=p=>renderToStaticMarkup(React.createElement(drawer.FeedbackIssueDrawer,p));
 assert.ok(render(props).includes('撤回反馈'));
 assert.ok(!render({...props,withdrawalSupported:false}).includes('撤回反馈'));
 assert.ok(!render({...props,issue:{...issue,can_withdraw:false,can_manage:false,can_view_raw:false,can_update_status:true}}).includes('撤回反馈'));
});
test('legacy withdrawal uses shared confirmation, cancellation is zero writes and restore remains explicit',async()=>{
 const state=[],refs=[];let si=0,ri=0;const fake={...React,useEffect(){},useState(v){const i=si++;if(!(i in state))state[i]=typeof v==='function'?v():v;return[state[i],n=>state[i]=typeof n==='function'?n(state[i]):n];},useRef(v){return refs[ri++]??={current:v};}},api=await load('FeedbackIssueDrawer.tsx',fake),calls=[];let current=issue;const render=()=>{si=ri=0;return api.FeedbackIssueDrawer({...props,issue:current,onWithdraw:value=>{calls.push(value);return Promise.resolve(true);}});},button=(tree,label)=>nodes(tree).find(n=>n.type==='button'&&n.props.children===label);let tree=render();button(tree,'撤回反馈').props.onClick();tree=render();nodes(tree).find(n=>n.type?.name==='FeedbackWorkflowDialog').props.onClose();assert.deepEqual(calls,[]);button(render(),'撤回反馈').props.onClick();tree=render();assert.ok(nodes(tree).some(n=>n.type==='p'&&String(n.props.children).includes('原记录仍保留')));button(tree,'确认撤回').props.onClick();await new Promise(r=>setImmediate(r));assert.deepEqual(calls,[true]);current={...issue,withdrawn:true};button(render(),'恢复已撤回反馈').props.onClick();button(render(),'确认恢复').props.onClick();await new Promise(r=>setImmediate(r));assert.deepEqual(calls,[true,false]);
});

test('upgraded active records hide legacy withdrawal while old withdrawn records retain recovery',()=>{const active=renderToStaticMarkup(React.createElement(drawer.FeedbackIssueDrawer,{...props,issue:{...issue,deletion_version:1,deleted:false}}));assert.ok(!active.includes('>撤回反馈<'));const old=renderToStaticMarkup(React.createElement(drawer.FeedbackIssueDrawer,{...props,issue:{...issue,deletion_version:1,deleted:false,withdrawn:true}}));assert.ok(old.includes('恢复已撤回反馈'));});

test('withdrawn owner can read retained private content while status/manage controls disappear',()=>{
 const html=renderToStaticMarkup(React.createElement(drawer.FeedbackIssueDrawer,{...props,issue:{...issue,withdrawn:true,withdrawn_at:2}}));
 for(const text of ['已撤回','PRIVATE_OWNER','恢复已撤回反馈'])assert.ok(html.includes(text));
 for(const text of ['更新反馈状态','处理安排','归档反馈'])assert.ok(!html.includes(text));
});
test('network failure cannot optimistically change withdrawal, and repeated requests keep identical intent',async()=>{
 const previous=globalThis.window;const calls=[];globalThis.window={somnusApi:{async request(path,init){calls.push({path,...init});return{status:503,headers:{'content-type':'application/json'},body:new TextEncoder().encode('{"error":{"code":"connection_failed","message":"network unavailable"}}').buffer};}}};
 try{for(let n=0;n<2;n++)await assert.rejects(client.feedbackApi.withdraw(issue.id,true));assert.equal(issue.withdrawn,false);assert.deepEqual(calls.map(call=>JSON.parse(call.body)),[{withdrawn:true},{withdrawn:true}]);assert.equal(calls[0].path,calls[1].path);}finally{globalThis.window=previous;}
});
test('filtered weekly projection clearly describes current visibility instead of an unchanged snapshot',()=>{
 const report={id:'week_2026-11-23',week_start:'2026-11-23',week_end:'2026-11-30',generated_at:1,issue_count:0,method:'rules-v1',model_status:'not_enabled',categories:[],products:[],questions:[],source_issue_ids:[],source_issue_count:0,summary_text:'',filtered_withdrawn:true,projection:'current_visible'};
 const html=renderToStaticMarkup(React.createElement(weekly.FeedbackWeeklyDetail,{report,onIssue:noop,onWeek:noop}));
 assert.ok(html.includes('已排除撤回记录，统计按当前可见内容重建'));assert.ok(html.includes('当前可见记录状态'));assert.ok(html.includes('原生成时间'));assert.ok(!html.includes('生成时快照'));
});
