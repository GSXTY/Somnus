import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../package.json',import.meta.url));
const esbuild=createRequire(require.resolve('vite/package.json'))('esbuild'),React=require('react');
const source=await esbuild.build({stdin:{contents:"export {TeamFeedback} from './FeedbackWorkspace'; export * from './feedbackNavigation';",resolveDir:fileURLToPath(new URL('../src/feedback',import.meta.url)),loader:'tsx'},bundle:true,write:false,format:'cjs',platform:'node',packages:'external',loader:{'.css':'empty'}});
function harness(){
 const states=[],refs=[],effects=[],memos=[];let si=0,ri=0,ei=0,mi=0,pending=[];
 const same=(left,right)=>left&&right&&left.length===right.length&&left.every((v,i)=>Object.is(v,right[i]));
 const react={...React,useState(initial){const i=si++;if(!(i in states))states[i]=typeof initial==='function'?initial():initial;return[states[i],value=>{states[i]=typeof value==='function'?value(states[i]):value;}];},useRef(initial){return refs[ri++]??=( {current:initial});},useMemo(fn,deps){const i=mi++;if(!memos[i]||!same(memos[i].deps,deps))memos[i]={deps,value:fn()};return memos[i].value;},useCallback(fn,deps){return this.useMemo(fn,deps);},useSyncExternalStore(_subscribe,snapshot){return snapshot();},useEffect(fn,deps){const i=ei++;if(!effects[i]||!same(effects[i].deps,deps))pending.push(()=>{effects[i]?.cleanup?.();effects[i]={deps,cleanup:fn()};});}};
 react.useCallback=(fn,deps)=>react.useMemo(()=>fn,deps);
 const module={exports:{}};new Function('module','exports','require',source.outputFiles[0].text)(module,module.exports,id=>id==='react'?react:require(id));
 return{module:module.exports,render(page,runEffects=false){si=ri=ei=mi=0;pending=[];const tree=module.exports.TeamFeedback({initialPage:page,manualOnly:true});if(runEffects)for(const fn of pending)fn();return tree;},setOverview(value){states[0]='manual';states[4]=value;},dispose(){for(const effect of effects)effect?.cleanup?.();}};
}
function nodes(tree){return tree&&typeof tree==='object'?[tree,...[tree.props?.children].flat(20).flatMap(nodes)]:[];}
const overview={enabled:true,schema_version:3,source_group:'manual',source_scoping_supported:true,weekly_supported:false,current_user:{id:'synthetic-user',role:'admin'},draft_scope:'synthetic-scope',sources:['manual'],products:[],structured_feedback_supported:true,manual_workflow_supported:true,version_conflicts_supported:true};
test('overview contains only the dashboard and weekly entry; detail operations stay on details page',()=>{
 const h=harness();h.render('dashboard');h.setOverview(overview);let n=nodes(h.render('dashboard'));
 assert.equal(n.find(x=>x.type==='h1').props.children,'反馈总览');
 assert(n.some(x=>x.type?.name==='FeedbackDashboard'));assert(n.some(x=>x.type?.name==='FeedbackOverviewFilters'));
 assert(!n.some(x=>x.props?.className==='fb-card fb-issues-card'));assert(!n.some(x=>x.type==='button'&&String(x.props.children).includes('新增反馈')));
 assert(n.some(x=>x.type==='button'&&x.props.children==='周报'));
 n=nodes(h.render('issues'));assert.equal(n.find(x=>x.type==='h1').props.children,'反馈明细');assert(!n.some(x=>x.type?.name==='FeedbackDashboard'));assert(n.some(x=>x.props?.className==='fb-card fb-issues-card'));assert(n.some(x=>x.type==='button'&&String(x.props.children).includes('新增反馈')));
});
test('chart drill-through navigates to details with selected filters',()=>{
 const h=harness(),selected=[];h.module.installFeedbackNavigation(page=>selected.push(page));h.render('dashboard');h.setOverview(overview);const dashboard=nodes(h.render('dashboard')).find(x=>x.type?.name==='FeedbackDashboard');dashboard.props.onFilter({product:'YA70A',status:'new'});assert.deepEqual(selected,['issues']);const bar=nodes(h.render('issues')).find(x=>x.type?.name==='FeedbackFilterBar');assert.equal(bar.props.filters.product,'YA70A');assert.equal(bar.props.filters.status,'new');
});
test('weekly issue handoff survives initial account cleanup and does not request an invisible overview list',async()=>{
 const old=globalThis.window,calls=[];globalThis.window={setInterval,clearInterval,somnusApi:{async request(path){calls.push(path);const body=path.includes('/issues/synthetic-issue')?{issue:{id:'synthetic-issue',title:'Synthetic',version:1}}:path.includes('/issues?')?{items:[],total:0,offset:0,limit:8}:path.includes('/assignees')?{items:[]}:path.includes('/options')?{options:{},can_manage:false}:overview;return{status:200,headers:{'content-type':'application/json'},body:new TextEncoder().encode(JSON.stringify(body)).buffer};}}};
 const h=harness();try{
  h.module.openFeedbackIssue('synthetic-issue');h.render('dashboard',true);await new Promise(resolve=>setImmediate(resolve));assert(!calls.some(path=>path.includes('/issues')));
  h.render('issues',true);await new Promise(resolve=>setImmediate(resolve));const tree=h.render('issues');assert(nodes(tree).some(x=>x.type?.name==='FeedbackIssueDrawer'&&x.props.issue.id==='synthetic-issue'));
 }finally{h.dispose();globalThis.window=old;}
});
test('dashboard drill preserves the same cohort filters and clears only the list-only view',()=>{
 const h=harness();h.module.updateFeedbackFilters({q:'stale search',view:'archived',week:'2026-11-30',priority:'P3',status:'closed',status_group:'finished',assignee_id:'old-assignee',module:'registration',reporter_label:'Synthetic reporter'});h.render('dashboard');h.setOverview(overview);
 nodes(h.render('dashboard')).find(x=>x.type?.name==='FeedbackDashboard').props.onFilter({priority:'high'});
 const filters=nodes(h.render('issues')).find(x=>x.type?.name==='FeedbackFilterBar').props.filters;
 for(const [key,value] of Object.entries({q:'stale search',week:'2026-11-30',status:'closed',status_group:'finished',assignee_id:'old-assignee'}))assert.equal(filters[key],value,key);assert.equal(filters.view,'all');assert.equal(filters.priority,'high');assert.equal(filters.module,'registration');assert.equal(filters.reporter_label,'Synthetic reporter');
});
test('overview exposes inherited common filters and reset clears reporter labels',()=>{
 const h=harness();h.module.updateFeedbackFilters({reporter_label:'Synthetic reporter',module:'registration',issue_type:'Synthetic type'});h.render('dashboard');h.setOverview(overview);
 let control=nodes(h.render('dashboard')).find(x=>x.type?.name==='FeedbackOverviewFilters');const chips=nodes(control.type(control.props)).filter(x=>x.props?.className==='fb-chip');assert.equal(chips.length,3);
 chips.find(x=>x.props['aria-label']==='清除模块筛选').props.onClick();control=nodes(h.render('dashboard')).find(x=>x.type?.name==='FeedbackOverviewFilters');assert.equal(control.props.filters.module,'');control.props.onClear();
 control=nodes(h.render('dashboard')).find(x=>x.type?.name==='FeedbackOverviewFilters');assert.equal(control.props.filters.reporter_label,'');assert.equal(control.props.filters.issue_type,'');assert.equal(nodes(control.type(control.props)).filter(x=>x.props?.className==='fb-chip').length,0);
});
test('initial detail request failure shows one actionable error without a duplicate empty message',async()=>{
 const old=globalThis.window;globalThis.window={somnusApi:{async request(){return{status:503,headers:{'content-type':'text/plain'},body:new TextEncoder().encode('unavailable').buffer};}}};const h=harness();try{h.render('issues',true);await new Promise(resolve=>setImmediate(resolve));const n=nodes(h.render('issues'));assert.equal(n.filter(x=>x.props?.className==='fb-error fb-message').length,1);assert(!n.some(x=>x.props?.className==='fb-card fb-empty'));assert(n.some(x=>x.type==='button'&&x.props.children==='重试加载'));}finally{h.dispose();globalThis.window=old;}
});

test('manual chips translate only assignee semantics without changing source model or filter values',()=>{const h=harness();h.module.updateFeedbackFilters({source_group:'manual',assignee_id:'unassigned',product:'unassigned',status:'new'});h.render('issues');h.setOverview(overview);let tree=h.render('issues');const chips=nodes(tree).filter(x=>x.type==='button'&&x.props.className==='fb-chip'),text=x=>[x.props.children].flat(20).join('');assert.ok(chips.some(x=>text(x).includes('负责人：未分配')));assert.ok(chips.some(x=>text(x).includes('型号：unassigned')));assert.ok(chips.some(x=>text(x).includes('状态：待处理')));assert.equal(h.module.useFeedbackFilters().assignee_id,'unassigned');});

test('admin deleted view clears conflicting queue filters, preserves normal memory and App never carries deleted view',()=>{const h=harness();h.module.updateFeedbackFilters({source_group:'manual',view:'all',q:'normal search',handling_status:'open',assignee_id:'me',priority:'P1'});h.render('issues');h.setOverview({...overview,viewer_scope:'actor-dataset',workflow_version:1,handling_supported:true,deletion_version:1,deletion_supported:true,can_view_deleted:true});let tree=h.render('issues');nodes(tree).find(n=>n.type?.name==='FeedbackFilterBar').props.onApply({view:'deleted'});tree=h.render('issues');let filters=nodes(tree).find(n=>n.type?.name==='FeedbackFilterBar').props.filters;assert.equal(filters.view,'deleted');for(const key of ['q','handling_status','assignee_id','priority'])assert.equal(filters[key],'');nodes(tree).find(n=>n.type?.name==='FeedbackFilterBar').props.onApply({view:'all'});filters=nodes(h.render('issues')).find(n=>n.type?.name==='FeedbackFilterBar').props.filters;assert.equal(filters.q,'normal search');assert.equal(filters.assignee_id,'me');assert.equal(filters.priority,'P1');h.module.updateFeedbackFilters({source_group:'mobile_app',view:'deleted'});assert.equal(h.module.useFeedbackFilters().view,'all');});
test('old manual service never receives a persisted deleted-view query while capability is discovered',async()=>{const old=globalThis.window,calls=[],h=harness();globalThis.window={setInterval,clearInterval,somnusApi:{async request(path){calls.push(path);const body=path.includes('/assignees')?{items:[]}:path.includes('/options')?{options:{},can_manage:false}:overview;return{status:200,headers:{'content-type':'application/json'},body:new TextEncoder().encode(JSON.stringify(body)).buffer};}}};try{h.module.updateFeedbackFilters({source_group:'manual',view:'deleted',assignee_id:'me'});h.render('issues',true);await new Promise(r=>setImmediate(r));h.render('issues',true);await new Promise(r=>setImmediate(r));assert.ok(calls.length);assert.ok(calls.every(path=>!path.includes('view=deleted')));assert.ok(calls.every(path=>!path.includes('/issues?')));}finally{h.dispose();globalThis.window=old;}});
