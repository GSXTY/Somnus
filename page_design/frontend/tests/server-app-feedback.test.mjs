import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../package.json',import.meta.url)),esbuild=require('esbuild'),React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
async function load(name,fake=React){const r=await esbuild.build({entryPoints:[fileURLToPath(new URL('../src/feedback/'+name,import.meta.url))],bundle:true,write:false,format:'cjs',platform:'node',packages:'external',loader:{'.css':'text'},logLevel:'silent'});const m={exports:{}};new Function('module','exports','require',r.outputFiles[0].text)(m,m.exports,id=>id==='react'?fake:require(id));return m.exports;}
const item={id:'a'.repeat(32),source_id:'19000',source:{source_hash:'hash-v1',userid:'9007199254740993123',content_preview:'Synthetic original preview',content:'Synthetic original full text. Exact evidence.',create_time:'2026-11-20 08:00:00',update_time:'2026-11-20 08:00:00',attachment_count:2},analysis:{state:'ready',title:'AI distinct title',summary:'AI distinct summary',module:'app',problem_type:'bug',source_hash:'hash-v1',result_id:'result1',evidence:[{text:'Exact evidence.'},{text:'hallucinated quote'}]},review_version:0};
const overview={schema_version:1,scope:{from:'2026-11-01',timezone:'Asia/Shanghai'},counts:{total:3,ready:1,queued:1,processing:0,failed:1,needs_review:0,stale:0,missing_userid:0},coverage:{classified:1,total:3},module_counts:[{module:'app',count:1},{module:'unclassified',count:2}],problem_type_counts:[{problem_type:'bug',count:1},{problem_type:'unclassified',count:2}],trend:[{date:'2026-11-20',count:3}],service:{sync:{state:'success'},worker:{state:'idle'},ai:{state:'ready'}}};
function nodes(v){return !v||typeof v!=='object'?[]:[v,...[v.props?.children,typeof v.props?.footer==='function'?v.props.footer(()=>{}):v.props?.footer].flat(30).flatMap(nodes)];}
const response=(body,status=200)=>({status,headers:{'content-type':'application/json'},body:new TextEncoder().encode(JSON.stringify(body)).buffer});
test('human titles use review provenance and stale, pending or unverified fields never appear as current',async()=>{
 const {ServerAppAnalysis}=await load('ServerAppFeedbackDetail.tsx');
 const human={...item,analysis:{...item.analysis,method:'human_review',review_state:'reviewed'}};
 const render=(value,revision)=>renderToStaticMarkup(React.createElement(ServerAppAnalysis,{item:value,sourceRevision:revision}));
 const verified=render(human,'hash-v1');assert.ok(verified.includes('复核标题')&&verified.includes('复核摘要')&&verified.includes(item.analysis.title));
 for(const html of [render(human,'hash-v2'),render({...human,analysis:{...human.analysis,source_hash:null}}),render({...human,analysis:{...human.analysis,state:'processing'}})]){
  for(const privateField of [item.analysis.summary,item.analysis.title,'Exact evidence.','<dd>Bug</dd>'])assert.ok(!html.includes(privateField));
 }
});
test('retry interaction confirms a charge, blocks duplicate clicks and handles conflict with a read-only refresh',async t=>{
 const old=globalThis.window,scope='e'.repeat(64),sourceHash='f'.repeat(64);
 const record={...item,source:{...item.source,source_hash:sourceHash},viewer_scope:scope,can_manage_classification:true,
  analysis:{...item.analysis,state:'failed',source_hash:sourceHash,attempts:1,job_version:4}};
 const hooks=[];let cursor=0,finish;const calls=[];
 const fake={...React,useEffect:()=>{},useRef:init=>hooks[cursor++]??={current:init},useState:init=>{
  const i=cursor++;if(!(i in hooks))hooks[i]=typeof init==='function'?init():init;
  return [hooks[i],v=>{hooks[i]=typeof v==='function'?v(hooks[i]):v;}];
 }};
 globalThis.window={somnusApi:{request:async(path,options)=>{
  calls.push(options.method);
  if(options.method==='GET')return response(record);
  await new Promise(resolve=>{finish=resolve;});return response({error:{code:'version_conflict'}},409);
 }}};
 t.after(()=>globalThis.window=old);
 const {ServerAppClassificationReview}=await load('ServerAppClassificationReview.tsx',fake);
 let latest;
 function render(){cursor=0;return ServerAppClassificationReview({item:record,scope,onBusy(){},onDirty(){},onItem:v=>latest=v,onChanged(){},onIdentityLost(){assert.fail();}});}
 const button=(tree,text)=>nodes(tree).find(n=>n.type==='button'&&n.props.children===text);
 button(render(),'重试 AI 分类').props.onClick();assert.deepEqual(calls,[]);
 nodes(render()).find(n=>n.type?.name==='FeedbackWorkflowDialog').props.onClose();assert.deepEqual(calls,[]);
 button(render(),'重试 AI 分类').props.onClick();
 const confirm=button(render(),'确认重试');confirm.props.onClick();confirm.props.onClick();assert.deepEqual(calls,['POST']);
 finish();await new Promise(r=>setTimeout(r,10));
 button(render(),'读取最新分类').props.onClick();await new Promise(r=>setTimeout(r,10));
 assert.deepEqual(calls,['POST','GET']);assert.equal(latest.id,record.id);
});
test('classification controls require explicit admin capability, current viewer and eligible job',async()=>{
 const {classificationActions}=await load('ServerAppClassificationReview.tsx'),scope='e'.repeat(64);
 const base={...item,source:{...item.source,source_hash:'b'.repeat(64)},viewer_scope:scope,can_manage_classification:true,
  analysis:{...item.analysis,state:'failed',attempts:1,job_version:3}};
 assert.equal(classificationActions(base,scope).retry,true);
 for(const changed of [{can_manage_classification:undefined},{can_manage_classification:false},{viewer_scope:'other'}]){
  assert.equal(classificationActions({...base,...changed},scope).manage,false);
 }
 for(const patch of [{state:'queued'},{attempts:2},{review_state:'reviewed'},{job_version:undefined}]){
  assert.equal(classificationActions({...base,analysis:{...base.analysis,...patch}},scope).retry,false);
 }
 const queued={...base,analysis:{...base.analysis,state:'queued',attempts:0},can_probe_queued_classification:true};
 assert.equal(classificationActions(queued,scope).retry,true);
 assert.equal(classificationActions({...queued,can_probe_queued_classification:false},scope).retry,false);
 assert.equal(classificationActions({...base,analysis:{...base.analysis,state:'processing'}},scope).review,false);
});
test('classification retry and review bind CAS and viewer to one POST and reject stale or ambiguous responses',async t=>{
 const original=globalThis.window,scope='a'.repeat(64),sourceHash='b'.repeat(64),calls=[];
 let packet={queued:true,viewer_scope:scope},status=200;
 globalThis.window={somnusApi:{request:async(path,options)=>{calls.push({path,options});return response(packet,status);}}};
 t.after(()=>globalThis.window=original);
 const {serverAppFeedbackApi:api}=await load('serverAppFeedbackApi.ts'),signal=new AbortController().signal;
 const retry={expected_job_version:4,expected_source_hash:sourceHash,acknowledge_possible_charge:true};
 await api.retry(item.id,scope,retry,signal);
 assert.equal(calls.length,1);assert.equal(calls[0].options.headers['x-somnus-viewer-scope'],scope);
 assert.equal(calls[0].options.method,'POST');assert.deepEqual(JSON.parse(calls[0].options.body),retry);
 const review={module:'device',problem_type:'usage',title:'Review',summary:'User requests a setting',expected_review_version:0,expected_source_hash:sourceHash};
 packet={review_version:1,viewer_scope:scope};await api.review(item.id,scope,review,signal);
 assert.equal(calls[1].path.endsWith('/review'),true);assert.deepEqual(JSON.parse(calls[1].options.body),review);
 packet={error:{code:'version_conflict'}};status=409;
 await assert.rejects(api.review(item.id,scope,review,signal),e=>e.code==='version_conflict');
 status=200;packet={review_version:1,viewer_scope:'c'.repeat(64)};
 await assert.rejects(api.review(item.id,scope,review,signal),e=>e.code==='settings_changed');
 assert.equal(calls.length,4);
});
test('pipeline details keep classification exceptions distinct and each count opens its matching state', async () => {
 const {ServerAppServiceStatus} = await load('ServerAppFeedback.tsx');
 const {counts,service} = overview;
 const calls = [];
 const tree = ServerAppServiceStatus({service,counts,onFilter:patch=>calls.push(patch)});
 const buttons = nodes(tree).filter(node=>node.type==='button');
 assert.equal(buttons.length,6);
 for(const button of buttons) {
  assert.equal(button.props.disabled,!counts[button.key]);
  if(!button.props.disabled){button.props.onClick();assert.deepEqual(calls.pop(),{state:button.key});}
 }
 for(const [state,label] of [['offline','同步需要关注'],['never_synced','等待首次同步'],['unknown','同步状态待确认']]) {
  const markup=renderToStaticMarkup(React.createElement(ServerAppServiceStatus,{service:{...service,sync:{state}},counts}));
  assert.ok(markup.includes(label),state);
  assert.ok(!markup.includes('同步成功'));
 }
});
test('follow-up coverage links select the same recorded cohort; pending keeps narrower backlog',async()=>{
 const {AppHandlingOverview}=await load('AppHandlingOverview.tsx');
 const calls=[],ratio={value:.5,numerator:1,denominator:2};
 const tree=AppHandlingOverview({overview:{workflow_version:1,handling_supported:true,handling:{counts:{total:2},ratios:{followed:ratio},status_distribution:[],backlog:{open:2,older7:2,unassigned_open:2},top_pending:[]}},handlingStatus:'new',backlog:'older30',onFilter:patch=>calls.push(patch)});
 const buttons=nodes(tree).filter(node=>node.type==='button');
 for(const [label,patch] of [['有跟进记录',{followed:'yes'}],['无跟进记录',{followed:'no'}],['超过 7 天',{backlog:'older30'}],['查看全部待办',{handling_status:'new'}],['未分配待办',{handling_status:'new',assignee_id:'unassigned'}]]) {
  buttons.find(button=>JSON.stringify(button.props.children).includes(label)).props.onClick();
  assert.deepEqual(calls.pop(),patch);
 }
});
test('every App read uses the dedicated server prefix and never calls a local SQL, sync, analysis or retry operation',async t=>{const old=globalThis.window,calls=[];globalThis.window={somnusApi:{request:async(path,init)=>{calls.push({path,method:init.method});if(path.includes('/overview'))return response(overview);if(path.includes('/raw'))return response({id:item.id,source_revision:'hash-v1',raw:{content:item.source.content,img_names:'one.png,two.png'}});if(path.endsWith('/attachments'))return response({id:item.id,items:[{id:'image1',name:'one.png',state:'unavailable'}]});if(path.includes('/service-status'))return response(overview.service);if(path.includes('/items?'))return response({schema_version:1,scope:overview.scope,total:1,offset:0,limit:20,items:[item]});return response(item);}}};t.after(()=>globalThis.window=old);const {serverAppFeedbackApi}=await load('serverAppFeedbackApi.ts');await serverAppFeedbackApi.overview({});await serverAppFeedbackApi.items({});await serverAppFeedbackApi.item(item.id);await serverAppFeedbackApi.raw(item.id);await serverAppFeedbackApi.attachments(item.id);await serverAppFeedbackApi.serviceStatus();assert.equal(calls.length,6);assert.ok(calls.every(call=>call.method==='GET'&&call.path.startsWith('/api/assistant/app-feedback/v1/')));assert.ok(calls.every(call=>!call.path.includes('team-feedback')&&!call.path.includes('app-analysis')&&!call.path.includes('app-sync')));});
test('server version absence is shown as upgrade required and no legacy fallback request is made',async t=>{const old=globalThis.window,calls=[];globalThis.window={somnusApi:{request:async(path)=>{calls.push(path);return response({error:{code:'not_found'}},404);}}};t.after(()=>globalThis.window=old);const {serverAppFeedbackApi,appServerErrorText}=await load('serverAppFeedbackApi.ts');await assert.rejects(serverAppFeedbackApi.overview({}),error=>appServerErrorText(error).includes('尚未部署'));assert.equal(calls.length,1);});
test('module and issue type have independent filters and failure remains outside other classification',async()=>{const {ServerAppDistribution}=await load('ServerAppFeedback.tsx');let modulePatch,typePatch;const first=ServerAppDistribution({title:'module',dimension:'analysis_module',rows:[{key:'app',count:1},{key:'unclassified',count:2}],total:3,onFilter:p=>modulePatch=p});const second=ServerAppDistribution({title:'type',dimension:'analysis_type',rows:[{key:'bug',count:1}],total:3,onFilter:p=>typePatch=p});nodes(first).find(n=>n.type==='button').props.onClick();nodes(second).find(n=>n.type==='button').props.onClick();assert.deepEqual(modulePatch,{analysis_module:'app'});assert.deepEqual(typePatch,{analysis_type:'bug'});const html=renderToStaticMarkup(first);assert.ok(html.includes('未分类'));assert.ok(!html.includes('其他类型'));});
test('original content is complete and separate from AI summary and only exact-source evidence is displayed',async()=>{const {ServerAppOriginal,ServerAppAnalysis}=await load('ServerAppFeedbackDetail.tsx');const original=renderToStaticMarkup(React.createElement(ServerAppOriginal,{item}));assert.ok(original.includes(item.source.content));assert.ok(!original.includes(item.analysis.summary));const ai=renderToStaticMarkup(React.createElement(ServerAppAnalysis,{item,sourceRevision:'hash-v1'}));assert.ok(ai.includes(item.analysis.summary));assert.ok(ai.includes('Exact evidence.'));assert.ok(!ai.includes('hallucinated quote'));const stale=renderToStaticMarkup(React.createElement(ServerAppAnalysis,{item,sourceRevision:'hash-v2'}));assert.ok(!stale.includes('Exact evidence.'));assert.ok(stale.includes('原反馈版本已变化'));const missing=renderToStaticMarkup(React.createElement(ServerAppOriginal,{item:{...item,source:{...item.source,content:undefined}}}));assert.ok(missing.includes('不能以 AI 摘要代替'));});
test('server aggregation validates independent dimension sums and never accepts result namespace confusion',async()=>{const {validateServerAppOverview,validateServerAppItem}=await load('serverAppFeedbackApi.ts');assert.equal(validateServerAppOverview(overview),overview);assert.throws(()=>validateServerAppOverview({...overview,module_counts:[{module:'app',count:4}]}));assert.throws(()=>validateServerAppItem({...item,analysis:{...item.analysis,module:'bug'}}));assert.throws(()=>validateServerAppItem({...item,analysis:{...item.analysis,problem_type:'app'}}));});
test('new App workspace is mounted without legacy hooks while manual feedback keeps the previous workspace',async t=>{const old=globalThis.window;globalThis.window={localStorage:{getItem:()=> 'mobile_app',setItem(){}}};t.after(()=>globalThis.window=old);const fake={...React,useSyncExternalStore:(_,get)=>get()};const {TeamFeedback}=await load('TeamFeedback.tsx',fake);assert.equal(TeamFeedback({initialPage:'dashboard'}).type.name,'ServerAppFeedback');assert.equal(TeamFeedback({initialPage:'dashboard',manualOnly:true}).props.manualOnly,true);});

test('daily trend fills source-query gaps with zero counts and preserves the selected date interval',async()=>{const {serverDailyTrend}=await load('ServerAppFeedback.tsx');assert.deepEqual(serverDailyTrend([{date:'2026-11-01',count:2},{date:'2026-11-03',count:1}],'2026-11-01','2026-11-04'),[{date:'2026-11-01',count:2},{date:'2026-11-02',count:0},{date:'2026-11-03',count:1},{date:'2026-11-04',count:0}]);});

test('server empty and processing states remain explicit and AI configuration errors explain the cause',async()=>{const {ServerAppDashboard,ServerAppServiceStatus}=await load('ServerAppFeedback.tsx');const empty={...overview,counts:{total:0,ready:0,queued:0,processing:0,failed:0,needs_review:0,stale:0,missing_userid:0},coverage:{classified:0,total:0},module_counts:[],problem_type_counts:[],trend:[]};const html=renderToStaticMarkup(React.createElement(ServerAppDashboard,{overview:empty,onFilter(){}}));assert.ok(html.includes('当前范围暂无反馈'));const status=renderToStaticMarkup(React.createElement(ServerAppServiceStatus,{service:{sync:{state:'running',backfill_pending:true},worker:{state:'processing',queue_depth:2},ai:{state:'not_configured',error_code:'ai_not_configured'}}}));assert.ok(status.includes('回填中'));assert.ok(status.includes('处理中'));assert.ok(status.includes('尚未配置反馈分析模型'));});
test('reused analysis is identified as reuse and retains the original result reference',async()=>{const {ServerAppAnalysis}=await load('ServerAppFeedbackDetail.tsx');const html=renderToStaticMarkup(React.createElement(ServerAppAnalysis,{item:{...item,analysis:{...item.analysis,method:'reused',origin_result_id:'previous-result'}},sourceRevision:'hash-v1'}));assert.ok(html.includes('沿用同文分析'));assert.ok(html.includes('本次未重新调用模型'));assert.ok(html.includes('previous-result'));});

test('read-only result polling pauses while hidden, fires once per completed query and backs off after failures',async()=>{const {installAppResultPolling}=await load('ServerAppFeedback.tsx');let listener,callback,delay,cleared=0,reads=0;const doc={visibilityState:'hidden',addEventListener:(_,fn)=>listener=fn,removeEventListener:()=>listener=undefined},host={setTimeout(fn,ms){callback=fn;delay=ms;return 1;},clearTimeout(){cleared++;callback=undefined;}};const stop=installAppResultPolling(doc,host,()=>reads++);assert.equal(callback,undefined);doc.visibilityState='visible';listener();assert.equal(delay,60000);const tick=callback;callback=undefined;tick();assert.equal(reads,1);assert.equal(reads,1);doc.visibilityState='hidden';listener();assert.equal(callback,undefined);stop();assert.equal(listener,undefined);doc.visibilityState='visible';const stopFailure=installAppResultPolling(doc,host,()=>reads++,3);assert.equal(delay,300000);stopFailure();assert.ok(cleared>0);});

test('five business indicators use handling facts independent from AI classification, with upgrade-safe missing workflow',async()=>{const {ServerAppDashboard}=await load('ServerAppFeedback.tsx');let patch;const value={...overview,workflow_version:1,handling_supported:true,handling:{counts:{total:3,new:1,in_progress:1,deferred:0,resolved:1,closed:0,unassigned:1,followed:2},ratios:{resolved:{value:1/3,numerator:1,denominator:3},in_progress:{value:1/3,numerator:1,denominator:3},followed:{value:2/3,numerator:2,denominator:3}},recent7_new:2,backlog:{open:2,unassigned_open:1,older7:0,older30:0},status_distribution:[],top_pending:[]}};const tree=ServerAppDashboard({overview:value,onFilter:p=>patch=p}),cards=nodes(tree).filter(n=>n.type==='button'&&n.props.className==='fb-stat');assert.equal(cards.length,5);assert.equal(cards[1].props.children[1].props.children,1);assert.equal(cards[2].props.children[1].props.children,1);assert.equal(cards[3].props.children[1].props.children,1);cards[2].props.onClick();assert.deepEqual(patch,{handling_status:'in_progress'});const legacy=ServerAppDashboard({overview,onFilter(){}});const oldCards=nodes(legacy).filter(n=>n.type==='button'&&n.props.className==='fb-stat');assert.equal(oldCards[1].props.children[1].props.children,'—');assert.equal(oldCards[1].props.disabled,true);});
test('primary classification ring has stable manual-style colors and independent module/type drill filters',async()=>{const fake={...React,useState:()=>['analysis_type',()=>{}],useId:()=> 'ring'};const {ServerAppClassificationRing,serverRingRows}=await load('ServerAppClassificationRing.tsx',fake);let patch;const tree=ServerAppClassificationRing({overview,onFilter:p=>patch=p});nodes(tree).find(n=>n.type==='button'&&n.props.title==='查看Bug反馈').props.onClick();assert.deepEqual(patch,{analysis_type:'bug'});const rows=serverRingRows(overview,'analysis_type');assert.equal(rows.find(row=>row.key==='bug').color,'#3b82f6');assert.equal(rows.at(-1).key,'unclassified');const moduleFake={...React,useState:()=>['analysis_module',()=>{}],useId:()=> 'ring'};const second=await load('ServerAppClassificationRing.tsx',moduleFake);const moduleTree=second.ServerAppClassificationRing({overview,onFilter:p=>patch=p});nodes(moduleTree).find(n=>n.type==='button'&&n.props.title==='查看App反馈').props.onClick();assert.deepEqual(patch,{analysis_module:'app'});});
test('analysis explanations and operational update details are collapsed while original and classification labels remain visible',async()=>{const {ServerAppAnalysis,ServerAppOriginal}=await load('ServerAppFeedbackDetail.tsx');const ai=renderToStaticMarkup(React.createElement(ServerAppAnalysis,{item,sourceRevision:'hash-v1'}));assert.match(ai,/^<details/);assert.ok(!/^<details[^>]*\bopen\b/.test(ai));assert.ok(ai.includes('分类说明与 AI 摘要'));assert.ok(ai.includes('展开'));assert.ok(ai.includes('可展开或收起'));const source=renderToStaticMarkup(React.createElement(ServerAppOriginal,{item}));assert.ok(source.includes(item.source.content));assert.ok(source.includes('涉及功能：App'));assert.ok(source.includes('问题性质：Bug'));assert.ok(!source.includes(item.analysis.summary));const {ServerAppServiceStatus}=await load('ServerAppFeedback.tsx');const state=renderToStaticMarkup(React.createElement(ServerAppServiceStatus,{service:overview.service,counts:overview.counts}));assert.ok(state.includes('<details>'));assert.ok(!state.includes('<details open'));});
