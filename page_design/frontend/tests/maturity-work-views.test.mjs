import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../package.json',import.meta.url)),esbuild=require('esbuild'),React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
async function load(file,fake=React){
 const build=await esbuild.build({entryPoints:[fileURLToPath(new URL('../src/feedback/'+file,import.meta.url))],bundle:true,write:false,format:'cjs',platform:'node',packages:'external',loader:{'.css':'text'},logLevel:'silent'});
 const module={exports:{}};new Function('module','exports','require',build.outputFiles[0].text )(module,module.exports,id=>id==='react'?fake:require(id));return module.exports;
}
const views=await load('appFeedbackWorkViewState.ts');
const {AppFeedbackWorkViews}=await load('AppFeedbackWorkViews.tsx');
const {ServerAppServiceStatus}=await load('ServerAppFeedback.tsx');
const counts={total:52,ready:48,queued:0,processing:0,failed:4,needs_review:0,stale:0,missing_userid:0};
const service={sync:{state:'success'},worker:{state:'idle'},ai:{state:'ready'}};
function nodes(value){return !value||typeof value!=='object'?[]:[value,...[value.props?.children].flat(30).flatMap(nodes)];}

test('work views clear conflicting filters while preserving the chosen dates',()=>{
 const before={range:'custom',date_from:'2026-11-10',date_to:'2026-11-30',q:'old search',state:'failed',analysis_module:'app',analysis_type:'bug',handling_status:'resolved',assignee_id:'other',priority:'P0',followed:'yes',backlog:'older30'};
 for(const view of ['all','mine','unassigned','failed','needs_review','stale']){
  const patch=views.appFeedbackWorkViewPatch(view),next={...before,...patch};
  assert.equal(next.date_from,before.date_from);assert.equal(next.date_to,before.date_to);assert.equal(next.range,'custom');
  for(const key of ['q','analysis_module','analysis_type','priority','followed','backlog'])assert.equal(next[key],'');
  assert.equal(next.state,['failed','needs_review','stale'].includes(view)?view:'');
  assert.equal(next.assignee_id,view==='mine'?'me':view==='unassigned'?'unassigned':'');
  assert.equal(next.handling_status,['mine','unassigned'].includes(view)?'open':'');
  assert.equal(views.selectedAppFeedbackWorkView(next),view);
 }
 assert.equal(views.selectedAppFeedbackWorkView({...views.appFeedbackWorkViewPatch('mine'),priority:'P0'}),null);
});

test('state drill-through stays in the displayed cohort rather than broadening counts',()=>{
 const before={assignee_id:'me',handling_status:'open',q:'source',range:'30d',priority:'P1',state:''};
 const next=views.appFeedbackStateDrill(before,{state:'failed'});
 assert.equal(next.assignee_id,'me');assert.equal(next.q,'source');assert.equal(next.range,'30d');assert.equal(next.state,'failed');
 assert.equal(views.appFeedbackStateDrill(before,{date_from:'2026-11-20'}).range,'custom');
});

test('quick views expose semantic pressed buttons and disable only unavailable handling capabilities',()=>{
 let selected;const tree=AppFeedbackWorkViews({filters:{assignee_id:'me',handling_status:'open'},workflowEnabled:true,onSelect:view=>selected=view});
 const buttons=nodes(tree).filter(n=>n.type==='button');assert.equal(buttons.length,6);
 assert.equal(buttons.filter(n=>n.props['aria-pressed']).length,1);
 buttons.find(n=>n.props.children==='分析失败').props.onClick();assert.equal(selected,'failed');
 const unavailable=AppFeedbackWorkViews({filters:{},workflowEnabled:false,onSelect(){}});
 const disabled=nodes(unavailable).filter(n=>n.type==='button'&&n.props.disabled);
 assert.equal(disabled.length,2);
 const html=renderToStaticMarkup(React.createElement(AppFeedbackWorkViews,{filters:{},workflowEnabled:false,onSelect(){}}));
 assert.ok(html.includes('保留当前时间范围'));assert.ok(html.includes('全部反馈和分析检查仍可使用'));
});

test('visible progress reports analysis readiness without claiming AI calls or Chinese coverage',()=>{
 const html=renderToStaticMarkup(React.createElement(ServerAppServiceStatus,{service,counts,onFilter(){}}));
 assert.ok(html.includes('分析结果就绪'));assert.ok(html.includes('48'));assert.ok(html.includes('52'));
 assert.ok(html.includes('当前筛选范围'));assert.ok(html.includes('含人工复核的有效分析结果'));
 assert.ok(html.indexOf('按分类状态查看反馈')<html.indexOf('<details>'));
 assert.ok(!html.includes('中文摘要齐全'));assert.ok(!html.includes('48 次'));
 let patch;const tree=ServerAppServiceStatus({service,counts,onFilter:value=>patch=value});
 nodes(tree).find(n=>n.type==='button'&&n.props.children[0]==='分类失败').props.onClick();assert.deepEqual(patch,{state:'failed'});
});

test('normal provider cooldown is neutral while rate limiting remains actionable',()=>{
 const render=ai=>renderToStaticMarkup(React.createElement(ServerAppServiceStatus,{service:{...service,ai},counts:{...counts,ready:52,failed:0}}));
 const waiting=render({state:'cooldown',enabled:true,next_retry_at:1797000000});
 assert.ok(waiting.includes('等待下一轮处理'));assert.ok(!waiting.includes('has-issue'));
 const limited=render({state:'cooldown',enabled:true,error_code:'rate_limited'});
 assert.ok(limited.includes('has-issue'));assert.ok(limited.includes('AI 服务需要关注'));
});

test('list and status responses with different viewer scopes cannot form a snapshot',()=>{
 const page={viewer_scope:'a'.repeat(64),items:[]},overview={viewer_scope:'b'.repeat(64)};
 assert.throws(()=>views.appFeedbackPageSnapshot(page,overview),error=>error.code==='settings_changed'&&error.status===409);
 const same={...overview,viewer_scope:page.viewer_scope};
 assert.equal(views.appFeedbackPageSnapshot(page,same).overview,same);
 for(const scope of [undefined,'','not-a-viewer'])assert.throws(()=>views.appFeedbackPageSnapshot({...page,viewer_scope:scope},{...same,viewer_scope:scope}));
});

test('HTTP identity failures discard previous data even when the server error code is unfamiliar',async()=>{
 const result=await esbuild.build({stdin:{contents:"export {failServerSnapshot,beginServerSnapshot} from './useServerAppSnapshot'; export {AppServerError} from './serverAppFeedbackApi';",resolveDir:fileURLToPath(new URL('../src/feedback/',import.meta.url)),loader:'ts'},bundle:true,write:false,format:'cjs',platform:'node',packages:'external',logLevel:'silent'});
 const module={exports:{}};new Function('module','exports','require',result.outputFiles[0].text)(module,module.exports,require);
 const api=module.exports,old={key:'same',data:{private:'old viewer'},pending:false,error:'',lastSuccessAt:1000,failures:0};
 for(const status of [401,403]){
  const failed=api.failServerSnapshot(old,'same',new api.AppServerError('unfamiliar_server_code','denied',status));
  assert.equal(failed.data,undefined);assert.equal(failed.lastSuccessAt,null);
 }
 const transient=api.failServerSnapshot(old,'same',new Error('offline'));
 assert.deepEqual(transient.data,old.data);assert.equal(transient.lastSuccessAt,1000);
 assert.equal(api.beginServerSnapshot(old,'different').data,undefined);
 assert.equal(api.beginServerSnapshot(old,'same').data,old.data);
});


test('an identity rejection aborts an in-flight refresh and its late result cannot restore private data',async()=>{
 const cells=[],effects=[];let cursor=0;
 const fake={...React,useState(init){const index=cursor++;if(!(index in cells))cells[index]=typeof init==='function'?init():init;return [cells[index],update=>{cells[index]=typeof update==='function'?update(cells[index]):update;}];},
 useRef(init){const index=cursor++;return cells[index]??=( {current:init} );},
 useCallback(fn){return fn;},
 useEffect(setup,deps){const index=cursor++,old=cells[index];if(!old||deps.some((value,i)=>value!==old.deps[i]))effects.push(()=>{old?.off?.();cells[index]={deps,off:setup()};});}};
 const result=await esbuild.build({stdin:{contents:"export {useServerAppSnapshot} from './useServerAppSnapshot'; export {AppServerError} from './serverAppFeedbackApi';",resolveDir:fileURLToPath(new URL('../src/feedback/',import.meta.url)),loader:'ts'},bundle:true,write:false,format:'cjs',platform:'node',packages:'external',logLevel:'silent'});
 const module={exports:{}};new Function('module','exports','require',result.outputFiles[0].text)(module,module.exports,id=>id==='react'?fake:require(id));
 const api=module.exports;let resolve,signal,calls=0,refresh=0;
 const load=control=>{signal=control;calls++;return calls===1?Promise.resolve({private:'old viewer'}):new Promise(done=>resolve=done);};
 function render(){cursor=0;const value=api.useServerAppSnapshot('same',refresh,load);while(effects.length)effects.shift()();return value;}
 render();await new Promise(done=>setTimeout(done,0));assert.equal(render().data.private,'old viewer');
 refresh++;render();const pending=render();assert.equal(pending.refreshing,true);
 pending.reject(new api.AppServerError('unknown_denial','denied',403));assert.equal(signal.aborted,true);
 assert.equal(render().data,undefined);
 resolve({private:'late old viewer'});await new Promise(done=>setTimeout(done,0));
 assert.equal(render().data,undefined);assert.ok(render().error);
 for(const cell of cells)cell?.off?.();
});
