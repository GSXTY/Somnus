import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
const require=createRequire(new URL('../../page_design/frontend/package.json',import.meta.url));
const ts=require(process.env.SOMNUS_FRONTEND_NODE_MODULES ? process.env.SOMNUS_FRONTEND_NODE_MODULES + '/typescript' : 'typescript');
function load(file,imports={}) {
 const exports={};const code=ts.transpileModule(readFileSync(new URL(file,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 const jsx=(type,props)=>typeof type==='function'?type(props):({type,props});
 vm.runInNewContext(code,{exports,Intl,Date,Map,Number,Math,document:{body:{hasAttribute:()=>false}},window:{matchMedia:()=>({matches:true})},require:name=>name==='react'?(imports.react||{useState:initial=>[initial,()=>{}]}):name==='react/jsx-runtime'?{jsx,jsxs:jsx}:imports[name]});return exports;
}
const present=load('./src/homePresentation.ts');
const analysis=load('./src/homeAnalysis.ts',{'./homePresentation':present});
const sections=load('./src/homeViewState.ts').homeSectionPreferences;
const metric=(value,unit='人',label='旧值')=>({value,previous:null,trend:[],unit,label});
const base=()=>({schema_version:1,source:{mode:'live',connected:true,label:'合成服务器'},generated_at:'2026-12-07T01:02:00+00:00',period:{kpi_date:'2026-12-06',start_date:'2026-11-30',end_date:'2026-12-06',time_zone:'Asia/Shanghai'},kpis:{active_users:metric(4),treatment_hours:metric(12,'小时'),reported_events:metric(10,'次'),avg_ahi:metric(2,'次/小时','昨日平均 AHI')},daily:[{date:'2026-12-05',active_users:4,treatment_hours:12},{date:'2026-12-06',active_users:null,treatment_hours:null}]});
const plain=value=>JSON.parse(JSON.stringify(value));
test('old YA70 keeps conservative reported labels and original AHI meaning, with no unverified event total',()=>{
 const view=present.presentDashboard(base(),'all');assert.deepEqual(plain(view.primary.map(m=>m.label)),['上报用户','上报使用时长','人均上报时长']);assert.equal(view.primary[2].value,3);assert.equal(view.auxiliary.length,1);assert.equal(view.auxiliary[0].label,'昨日平均 AHI');assert.equal(view.completeness,'unknown');
});
test('explicit YA50 usage basis changes user/hour labels without introducing snore fields',()=>{
 const data=base();data.product={family:'ya50',label:'YA50'};data.metric_basis={active_users:'users_with_usage',treatment_hours:'user_day_max_minutes',avg_ahi:'user_day_mean_breath_event_index'};
 const view=present.presentDashboard(data,'YA50');assert.equal(view.primary[0].label,'使用用户');assert.equal(view.primary[2].label,'人均使用时长');assert.equal(view.auxiliary[0].label,'平均呼吸事件指数');assert.equal(view.charts[0].label,'每日使用用户');
});
test('YA43 and YA46 preserve their own actual metrics, units and optional success fields',()=>{
 for(const family of ['ya43','ya46']) {const data=base();data.product={family,label:family.toUpperCase()};data.home={metrics:[{label:'昨日汇总记录',value:8,unit:'条'},{label:'昨日上报用户',value:3,unit:'人'},{label:'昨日上报设备',value:4,unit:'台'},{label:'昨日设备上报鼾声次数',value:100,unit:'次'},...(family==='ya43'?[{label:'昨日设备上报成功次数',value:90,unit:'次'}]:[])],charts:[{label:'每日上报用户',unit:'人',points:[{date:'2026-12-06',value:3}]}]};const view=present.presentDashboard(data,family.toUpperCase());assert.deepEqual(plain(view.primary.map(m=>m.unit)),['条','人','台']);assert.equal(view.auxiliary.length,family==='ya43'?2:1);assert.equal(view.charts[0].label,'每日上报用户');data.home.charts[0].points.push({date:'2026-12-07',value:-1});assert.equal(present.presentDashboard(data,family.toUpperCase()).charts[0].points[1].value,null);assert.ok(!view.primary.some(m=>m.unit==='小时'));}
});
test('missing, invalid and zero values remain distinct; no zero division or negative device counters',()=>{
 for(const bad of [null,undefined,'12',NaN,Infinity,-1]) assert.equal(present.finiteValue(bad),null);
 const data=base();data.kpis.active_users.value=0;data.kpis.treatment_hours.value=0;let view=present.presentDashboard(data,'all');assert.equal(view.primary[0].value,0);assert.equal(view.primary[1].value,0);assert.equal(view.primary[2].value,null);
 data.kpis.active_users.value=4;data.kpis.treatment_hours.value=null;assert.equal(present.presentDashboard(data,'all').primary[2].value,null);
 assert.equal(present.presentDashboard(base(),'all').charts[0].points[1].value,null);
});
test('product selection groups preserve YA70 all scope without treating it as all products',()=>{
 const groups=present.groupModels([{value:'all'},{value:'70120'},{value:'YA50',home_only:true},{value:'YA43',home_only:true},{value:'YA46',home_only:true}]);assert.deepEqual(plain(groups.map(g=>g.options.map(o=>o.value))),[['all','70120'],['YA50','YA43','YA46']]);assert.equal(present.modelLabel('all'),'YA70 · 全部型号');assert.equal(present.modelLabel('70120'),'YA70 120');
});
test('query timestamp is converted to Shanghai and invalid date is not shown as fresh source data',()=>{
 assert.match(present.updatedLabel('2026-12-07T01:02:00+00:00'),/12.*07.*09:02/);assert.equal(present.updatedLabel('invalid'),'更新时间未知');assert.equal(present.updatedLabel(), '暂无成功读取记录');
});
test('missing points break spark paths instead of drawing across unreported days',()=>{
 const paths=present.sparkPaths([1,2,null,4,5]);assert.equal(paths.length,2);assert.match(paths[0],/^M.* L/);assert.match(paths[1],/^M.* L/);assert.equal(present.sparkPaths([null,2,null]).length,0);
});
test('view memory keeps independent model scroll and trend preferences without query snapshots',()=>{
 const memory=load('./src/homeViewState.ts').homePreferences;memory.save('all',{scroll:180,trend:'每日上报用户'});memory.save('YA43',{scroll:40,trend:'鼾声次数'});assert.equal(memory.view('all').scroll,180);assert.equal(memory.view('YA43').scroll,40);assert.equal(memory.view('YA46').scroll,0);memory.select('YA43');assert.equal(memory.model(),'YA43');assert.deepEqual(Object.keys(memory.view('all')).sort(),['scroll','trend']);
});
test('rendered product view has accurate chart labels, explicit completeness and no fake distribution or duplicate total table',()=>{
 let option;
 const component=load('./src/LegacyHomeDashboard.tsx',{'./LegacyChart':{LegacyChart:props=>{option=props.option;return null;}},'./homeChartAppearance':{refinedTrendOption:trend=>trend},'../../../page_design/frontend/src/shared/logic.mjs':{formatNumber:value=>value===null||value===undefined?'—':String(value)},'./homePresentation':present,'./homeAnalysis':analysis,'./homeViewState':{homeSectionPreferences:sections},'./HomeAnalysisPanels':Object.fromEntries(['PeriodSummary','DataObservations','DailyRecords','ProductFields','UserAnalysisStatus'].map(key=>[key,()=>null]))});
 const sample=base(); sample.kpis.active_users.previous=100; sample.kpis.treatment_hours.previous=100;
 const tree=component.HomeDashboard({data:sample,model:'all',modelLabel:'YA70 · 全部型号',loading:false,dark:false,trendLabel:'',onTrendChange(){}});
 const text=node=>Array.isArray(node)?node.map(text).join(''):node&&typeof node==='object'?text(node.props?.children):node==null?'':String(node);
 const body=text(tree);assert.match(body,/数据可能持续补充/);assert.ok(!body.includes('较前一日'));assert.match(body,/缺失日报或返回的零值，均不能单独用于判断用户未使用/);assert.match(body,/人均上报时长/);assert.ok(!body.includes('设备型号分布'));assert.ok(!body.includes('当前筛选昨日汇总'));assert.ok(!body.includes('14 天'));assert.equal(option.label,'每日上报用户');assert.equal(option.points[1].value,null);
 const nodes=node=>Array.isArray(node)?node.flatMap(nodes):node&&typeof node==='object'?[node,...nodes(node.props?.children)]:[];
 const definitions=nodes(tree).find(node=>node.props?.id==='ch-data-methods');assert.equal(definitions.type,'details');assert.equal(definitions.props.open,false);assert.match(text(definitions),/数据完整性尚未确认/);
});

test('failed product switch never relabels another product period or results as current',()=>{
 const state=[];let cursor=0,current=base();const react={useState(initial){const i=cursor++;if(!(i in state))state[i]=typeof initial==='function'?initial():initial;return[state[i],value=>state[i]=value];},useRef(initial){const i=cursor++;return state[i]??={current:initial};},useEffect(){}};
 const memory=load('./src/homeViewState.ts').homePreferences;
 const component=load('./src/LegacyWorkbench.tsx',{react,'./LegacyHomeDashboard':{HomeUpdate:props=>({type:'header-props',props}),HomeDashboard:props=>({type:'body-props',props}),homeModelLabel:present.modelLabel},'../../../page_design/frontend/src/app/useWorkbench':{useWorkbench:()=>({data:current,error:current?'':'临时失败',loading:false,reload(){}})},'./homeViewState':{homePreferences:memory}});
 const nodes=node=>Array.isArray(node)?node.flatMap(nodes):node&&typeof node==='object'?[node,...nodes(node.props?.children)]:[];
 const render=()=>{cursor=0;return nodes(component.LegacyWorkbench());};let tree=render();let header=tree.find(n=>n.type==='header-props');assert.equal(header.props.data.period.kpi_date,'2026-12-06');
 header.props.onModelChange('YA43');current=null;tree=render();header=tree.find(n=>n.type==='header-props');assert.equal(header.props.model,'YA43');assert.equal(header.props.data,null);assert.equal(tree.find(n=>n.type==='body-props').props.data,null);
 header.props.onModelChange('all');current=base();tree=render();assert.equal(tree.find(n=>n.type==='header-props').props.data.period.kpi_date,'2026-12-06');
});

test('refined chart keeps product values and gaps, integer count axes and reduced-motion behavior',()=>{
 const chart=load('./src/homeChartAppearance.ts');
 const points=[{date:'2026-12-05',value:3},{date:'2026-12-06',value:null},{date:'2026-12-07',value:0}];
 for(const dark of [false,true]) {const option=chart.refinedTrendOption({label:'每日上报设备',unit:'台',points},dark);assert.deepEqual(plain(option.series[0].data),[3,null,0]);assert.equal(option.series[0].name,'每日上报设备');assert.equal(option.yAxis.minInterval,1);assert.equal(option.animationDurationUpdate,0);}
});
