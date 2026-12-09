import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../package.json',import.meta.url));
const esbuild=createRequire(require.resolve('vite/package.json'))('esbuild');
const React=require('react');
async function compile(path){return(await esbuild.build({entryPoints:[fileURLToPath(new URL(path,import.meta.url))],bundle:true,write:false,format:'cjs',platform:'node',packages:'external',jsx:'automatic'})).outputFiles[0].text;}
const apiCode=await compile('../src/shared/api.ts'),hookCode=await compile('../src/app/useWorkbench.ts');
function load(code,react=React){const m={exports:{}};new Function('module','exports','require',code)(m,m.exports,id=>id==='react'?react:id.startsWith('echarts/')?{use(){}}:require(id));return m.exports;}
function fixture(){return{schema_version:1,source:{mode:'live',connected:true,label:'服务器数据'},generated_at:'2026-12-02T08:00:00',period:{start_date:'2026-11-26',end_date:'2026-12-02',kpi_date:'2026-12-02',time_zone:'Asia/Shanghai',date_basis:'服务器统计周期'},fleet:{},users:[],alerts:[],daily:[],alert_distribution:[],insights:[],constraints:[],data_quality:{expected_records:null,received_records:null,lost_records:null,loss_rate:null,unit:'records',basis:'unknown'},kpis:Object.fromEntries(['active_users','treatment_hours','reported_events','avg_ahi'].map(k=>[k,{value:null,previous:null,trend:[],unit:'',label:k}]))};}
function bridgeReply(value,status=200){return{status,headers:{'content-type':'application/json'},body:new TextEncoder().encode(JSON.stringify(value)).buffer};}
function harness(){const states=[],refs=[];let si=0,ri=0,effects=[];const module=load(hookCode,{...React,useState(initial){const i=si++;if(!(i in states))states[i]=typeof initial==='function'?initial():initial;return[states[i],v=>states[i]=typeof v==='function'?v(states[i]):v];},useRef(v){return refs[ri++]||=({current:v});},useCallback(fn){return fn;},useEffect(fn){effects.push(fn);}});return{render(model='all'){si=0;ri=0;effects=[];return module.useWorkbench('live',model,true);},load(){return effects[0]();}};}
const settle=()=>new Promise(resolve=>setImmediate(resolve));

test('real dashboard request preserves source/model, null metrics and server period; structured errors have safe actionable text',async t=>{
 const old=globalThis.window;t.after(()=>globalThis.window=old);const calls=[];
 globalThis.window={somnusApi:{async request(path){calls.push(path);return bridgeReply(fixture());}}};
 const api=load(apiCode),signal=new AbortController().signal;
 const data=await api.fetchDashboard('live','YA70/Pro',signal);
 assert.equal(data.kpis.active_users.value,null);assert.equal(data.source.label,'服务器数据');assert.equal(data.period.start_date,'2026-11-26');assert.deepEqual(data.users,[]);
 assert.equal(new URL(calls[0],'http://local').searchParams.get('model'),'YA70/Pro');
 globalThis.window.somnusApi.request=async path=>{calls.push(path);return bridgeReply({error:{code:'feature_upgrade_required',message:'private implementation detail'}},503);};
 await assert.rejects(api.fetchDashboard('live','all',signal),e=>/服务器尚未启用/.test(e.message)&&!e.message.includes('private'));
 assert.equal(calls.length,2);assert.ok(calls.every(x=>x.includes('source=live')));
});

test('hung native bridge reaches bounded error, stops updating and can explicitly refresh successfully',async t=>{
 const oldWindow=globalThis.window,oldDocument=globalThis.document,oldTimer=globalThis.setTimeout;
 t.after(()=>{globalThis.window=oldWindow;globalThis.document=oldDocument;globalThis.setTimeout=oldTimer;});
 globalThis.document={hidden:false};globalThis.window={somnusApi:{request:()=>new Promise(()=>{})}};
 globalThis.setTimeout=(fn,delay,...args)=>oldTimer(fn,delay===30_000?1:delay,...args);
 const h=harness();h.render();h.load();await new Promise(resolve=>oldTimer(resolve,20));
 let state=h.render();assert.equal(state.loading,false);assert.match(state.error,/超时/);assert.equal(state.data,null);
 globalThis.window.somnusApi.request=async()=>bridgeReply(fixture());await state.reload();
 state=h.render();assert.equal(state.loading,false);assert.equal(state.error,'');assert.equal(state.data.source.label,'服务器数据');
});

test('changing model ignores late prior responses and hourly cache avoids duplicate requests',async t=>{
 const oldWindow=globalThis.window,oldDocument=globalThis.document;t.after(()=>{globalThis.window=oldWindow;globalThis.document=oldDocument;});
 globalThis.document={hidden:false};const requests=[];
 globalThis.window={somnusApi:{request:path=>new Promise(resolve=>requests.push({path,resolve}))}};
 const h=harness();h.render('all');h.load();h.render('YA70');h.load();
 requests[1].resolve(bridgeReply({...fixture(),model_scope:['YA70']}));await settle();
 requests[0].resolve(bridgeReply({...fixture(),model_scope:['all']}));await settle();
 assert.deepEqual(h.render('YA70').data.model_scope,['YA70']);assert.equal(h.render('YA70').loading,false);
 h.load();await settle();assert.equal(requests.length,2);
});

test('failed refresh preserves the last server snapshot and never substitutes it for another model',async t=>{
 const oldWindow=globalThis.window,oldDocument=globalThis.document;t.after(()=>{globalThis.window=oldWindow;globalThis.document=oldDocument;});
 globalThis.document={hidden:false};const original={...fixture(),model_scope:['all']};
 globalThis.window={somnusApi:{request:async()=>bridgeReply(original)}};
 const h=harness();h.render();h.load();await settle();let state=h.render();assert.deepEqual(state.data.model_scope,['all']);
 globalThis.window.somnusApi.request=async()=>{throw new Error('temporary connection failure');};await state.reload();state=h.render();
 assert.equal(state.loading,false);assert.ok(state.error);assert.deepEqual(state.data.model_scope,['all']);assert.equal(state.data.generated_at,original.generated_at);
 assert.equal(h.render('YA50').data,null);
 globalThis.window.somnusApi.request=async()=>bridgeReply({...fixture(),model_scope:['YA50']});await h.render('YA50').reload();state=h.render('YA50');
 assert.equal(state.error,'');assert.deepEqual(state.data.model_scope,['YA50']);
});

test('actual home header keeps product and range controls accessible while loading or after a failed refresh',async()=>{
 const {HomeUpdate}=load(await compile('../../../plugins-ui/somnus-home/src/LegacyHomeDashboard.tsx'));
 const {renderToStaticMarkup}=require('react-dom/server');
 const props={model:'70120',modelOptions:[{value:'70120',label:'YA70 120'}],days:7,onModelChange(){},onDaysChange(){},onReload(){}};
 const render=(state)=>renderToStaticMarkup(React.createElement(HomeUpdate,{...props,...state}));
 const failed=render({data:fixture(),loading:false,error:'请求失败'});
 assert.match(failed,/data-state="error"/);
 assert.match(failed,/2026-11-26 — 2026-12-02/);
 for(const [id,label] of [['ch-model-select','产品 \/ 型号'],['ch-range-select','统计周期']]) {
  assert.ok(failed.includes('<label for="'+id+'">'+label+'</label>'));
  assert.ok(failed.includes('<select id="'+id+'"'));
 }
 for(const data of [null,fixture()]){
  const busy=render({data,loading:true,error:''});
  assert.match(busy,/data-state="loading"/);
  assert.match(busy,/class="ch-btn ch-refresh" disabled/);
 }
});

test('actual model dashboards distinguish zero from missing, use product metrics and label unavailable data',async t=>{
 const previousWindow=globalThis.window;
 t.after(()=>{globalThis.window=previousWindow;});
 globalThis.window={matchMedia:()=>({matches:false})};
 const {HomeDashboard,homeModelLabel}=load(await compile('../../../plugins-ui/somnus-home/src/LegacyHomeDashboard.tsx'));
 for(const value of ['70120','70220','70330'])assert.equal(homeModelLabel(value,'设备类型'+value),'YA70 '+value.slice(2));
 for(const model of ['YA50','YA43','YA46'])assert.equal(homeModelLabel(model,model),model);
 const {renderToStaticMarkup}=require('react-dom/server');
 const render=(data,model,loading=false)=>renderToStaticMarkup(React.createElement(HomeDashboard,{data,model,modelLabel:homeModelLabel(model),loading,dark:false,trendLabel:'',onTrendChange(){}}));
 for(const model of ['all','YA50','70120','70220']){
  const data=fixture();
  data.kpis.active_users={value:0,previous:0,trend:[0,0],unit:'人',label:'活跃用户'};
  data.kpis.avg_ahi={value:null,previous:null,trend:[],unit:'次/小时',label:model==='YA50'?'呼吸事件指数':'平均 AHI'};
  data.daily=[{date:'2026-12-01',active_users:0,treatment_hours:null,event_count:null,online_rate:null}];
  const html=render(data,model);
  assert.match(html,/class="ch-primary-metrics"/);
  assert.match(html,/class="ch-metric-value">0<small>人/);
  assert.match(html,/class="ch-metric-value">—<\/div>/);
  assert.match(html,/id="ch-operations-trend"/);
  if(model==='YA50')assert.match(html,/呼吸事件指数/);
 }
 for(const model of ['YA43','YA46']){
  const data=fixture();data.home={metrics:[{label:model+'真实专用指标',value:0,unit:'次'}],charts:[]};
  assert.ok(render(data,model).includes(model+'真实专用指标'));
 }
 assert.match(render(null,'70120'),/当前产品暂无数据/);
 assert.match(render(null,'YA50',true),/正在读取当前产品数据/);
});

test('actual workbench model selector always retains one all option and returns to all after a specific model',async t=>{
 const oldWindow=globalThis.window,oldDocument=globalThis.document,oldData=globalThis.__homeTestData;
 t.after(()=>{globalThis.window=oldWindow;globalThis.document=oldDocument;globalThis.__homeTestData=oldData;});
 globalThis.window={matchMedia:()=>({matches:false})};globalThis.document={body:{hasAttribute:()=>false}};
 globalThis.__homeTestData={...fixture(),model_options:[{value:'YA50',label:'YA50'},{value:'all',label:'server all'},{value:'70120',label:'70120'},{value:'YA50',label:'duplicate'}]};
 const result=await esbuild.build({entryPoints:[fileURLToPath(new URL('../../../plugins-ui/somnus-home/src/LegacyWorkbench.tsx',import.meta.url))],bundle:true,write:false,format:'cjs',platform:'node',packages:'external',jsx:'automatic',loader:{'.css':'empty'},plugins:[{name:'fixture-data-hook',setup(build){build.onResolve({filter:/\/useWorkbench$/},()=>({path:'fixture-hook',namespace:'fixture'}));build.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export function useWorkbench(){return {data:globalThis.__homeTestData,error:"",loading:false,reload(){}}}',loader:'js'}));}}]});
 const states=[],refs=[];let cursor=0,ri=0;const {LegacyWorkbench}=load(result.outputFiles[0].text,{...React,useState(initial){const at=cursor++;if(!(at in states))states[at]=typeof initial==='function'?initial():initial;return[states[at],v=>states[at]=v];},useRef(initial){return refs[ri++]||=({current:initial});},useEffect(){}});
 let panel;const render=()=>{cursor=0;ri=0;const tree=LegacyWorkbench();panel=tree.props.children;return panel.props.children[0];};
 let header=render();assert.deepEqual(header.props.modelOptions.map(x=>x.value),['all','YA50','70120']);assert.equal(header.props.model,'all');
 assert.equal(header.props.modelOptions[0].label,'YA70 · 全部型号');assert.equal(header.props.modelOptions[2].label,'YA70 120');
 header.props.onModelChange('70120');globalThis.__homeTestData=null;header=render();assert.equal(header.props.model,'70120');assert.equal(header.props.modelOptions[0].value,'all');
 assert.equal(header.props.data,null);
 const body=panel.props.children[2].props.children.props.children;
 assert.equal(body.props.data,null);assert.equal(body.props.modelLabel,'YA70 120');
 header.props.onModelChange('all');header=render();assert.equal(header.props.model,'all');assert.equal(header.props.modelOptions.filter(x=>x.value==='all').length,1);
 header.props.onModelChange('70330');header=render();assert.equal(header.props.modelOptions.at(-1).value,'70330');assert.equal(header.props.modelOptions.at(-1).label,'YA70 330');
});
