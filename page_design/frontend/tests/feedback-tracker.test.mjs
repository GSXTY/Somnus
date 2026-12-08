import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
const require=createRequire(new URL('../package.json',import.meta.url)),esbuild=createRequire(require.resolve('vite/package.json'))('esbuild');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
async function load(file,react=React){const result=await esbuild.build({entryPoints:[fileURLToPath(new URL('../src/feedback/'+file,import.meta.url))],bundle:true,write:false,format:'cjs',platform:'node',packages:'external',loader:{'.css':'empty'}});const module={exports:{}};new Function('module','exports','require',result.outputFiles[0].text)(module,module.exports,id=>id==='react'?react:require(id));return module.exports;}
const fields=await load('FeedbackTrackerFields.tsx'),composer=await load('FeedbackComposer.tsx'),editor=await load('FeedbackIssueEditor.tsx'),dashboard=await load('FeedbackDashboard.tsx'),client=await load('feedbackApi.ts'),drafts=await load('feedbackEditorDrafts.ts');
const html=(Component,props)=>renderToStaticMarkup(React.createElement(Component,props));
const detail={...fields.emptyStructuredFeedback(),feedback_date:'2026-12-04',issue_type:'数据排查',user_uid:'00000123',description:'私有业务问题原文'};
const shared={title:'待确认标题',summary:'已去隐私的团队摘要',product:'YA70A',category:'other',source:'chat_import',raw_text:'独立聊天原文，不能被业务描述覆盖',priority:'P2'};
const options={complete:true,supported:true,reviewed:true,previewReady:true,notes:'团队处理备注',resolution:''};
test('single-description form stays visible on old servers but saving requires dictionary enforcement',()=>{
 const rendered=html(composer.FeedbackComposer,{owner:'tracker-test',reporterName:'Signed account',people:[],structuredSupported:false,onClose(){},async onDone(){}});
 for(const label of ['反馈日期','产品型号','固件版本','用户 UID','问题类型','问题描述'])assert(rendered.includes(label),label);
 for(const removed of ['原简易反馈','共享标题与摘要预览','补充文本原文','TXT / CSV / JSON'])assert(!rendered.includes(removed));assert.throws(()=>fields.prepareFeedbackSubmission(shared,detail,{...options,supported:false}));assert.equal(fields.emptyStructuredFeedback().issue_type,'');
});
test('description alone derives compatibility fields once without a second review or transcript upload',()=>{
 const body=fields.prepareFeedbackSubmission({...shared,title:'',summary:''},detail,{...options,reviewed:false,previewReady:false});assert.equal(body.structured.user_uid,'00000123');assert.equal(body.structured.description,detail.description);assert.equal(body.raw_text,'');assert.equal(body.source,'manual');assert.deepEqual({title:body.title,summary:body.summary},fields.sharedPreviewFromDescription(detail.description,shared.product));assert.equal(body.share_description,true);assert.equal(shared.source,'chat_import');assert(shared.raw_text);
 assert.throws(()=>fields.prepareFeedbackSubmission(shared,{...detail,issue_type:''},options));assert.throws(()=>fields.prepareFeedbackSubmission(shared,{...detail,description:''},options));
});
test('new dashboard shows missing aggregates as unavailable, not fake zero or imported history',()=>{
  const overview={enabled:true,schema_version:3,counts:{total:0,new:0,in_progress:0,resolved:0},categories:[],products:[],latest_weekly_report_id:null,trend:[],trend_bucket:'day'};
  const rendered=html(dashboard.FeedbackDashboard,{overview,focus:[],onFilter(){},onIssue(){},onWeekly(){}});
  for(const label of ['问题类型分布','反馈趋势','反馈人','反馈分布','统计尚未接入','暂无可靠已解决样本','—'])assert(rendered.includes(label),label);
  assert(!rendered.includes('NaN'));assert(!rendered.includes('0%'));assert(!rendered.includes('UID_882910'));
});
test('structured originals and private customer fields require exact selected issue and permission',()=>{
  const issue={id:'one',source:'manual',can_view_raw:false,can_edit_details:false,can_update_processing:true,notes:'shared',resolution:'',title:'title',summary:'summary',product:'',feedback_date:null};
  const raw={id:'one',structured:{...detail,user_uid:'PRIVATE_UID',customer_name:'PRIVATE_CUSTOMER',description:'PRIVATE_DESCRIPTION'}};
  assert.equal(html(editor.StructuredOriginal,{issue,raw}),'');assert.equal(html(editor.StructuredOriginal,{issue:{...issue,can_view_raw:true},raw:{...raw,id:'different'}}),'');
  const assignee=html(editor.FeedbackIssueEditor,{issue,raw,supported:true,busy:false,accountId:'assignee',async onEdit(){return true},onLoadRaw(){}});assert(!assignee.includes('PRIVATE_'));assert(assignee.includes('处理备注（团队可见）'));assert(!assignee.includes('编辑私有客户信息'));
  const owner={...issue,can_view_raw:true,can_edit_details:true};const ownerHtml=html(editor.FeedbackIssueEditor,{issue:owner,raw,supported:true,busy:false,accountId:'owner',async onEdit(){return true},onLoadRaw(){}});assert(ownerHtml.includes('value=""'));const customHtml=html(editor.FeedbackIssueEditor,{issue:{...owner,issue_type:'CUSTOM_TYPE'},raw:undefined,supported:true,busy:false,accountId:'owner',async onEdit(){return true},onLoadRaw(){}});assert.match(customHtml,/<option[^>]*>CUSTOM_TYPE（历史值）<\/option>/);assert(ownerHtml.includes('原记录未知则留空'));
});
function nodes(tree){if(!tree||typeof tree!=='object')return[];return[tree,...[tree.props?.children].flat(20).flatMap(nodes)];}
async function hookHarness(file='FeedbackIssueEditor.tsx'){let cursor=0,effects=[];const values=new Map(),deps=new Map();const fake={...React,useId(){return 'test-more-filters';},useRef(initial){const i=cursor++;if(!values.has(i))values.set(i,{current:initial});return values.get(i);},useState(initial){const i=cursor++;if(!values.has(i))values.set(i,typeof initial==='function'?initial():initial);return[values.get(i),next=>values.set(i,typeof next==='function'?next(values.get(i)):next)];},useEffect(effect,nextDeps){const i=cursor++,old=deps.get(i);if(!old||nextDeps.some((value,n)=>!Object.is(old[n],value))){deps.set(i,nextDeps);effects.push(effect);}}};const module=await load(file,fake);return{module,remount(){values.clear();deps.clear();},render(Component,props){cursor=0;effects=[];const tree=Component(props);effects.forEach(effect=>effect());return tree;}};}
test('closing or deferring needs explicit reason confirmation; cancel retains reason without a request',async()=>{
  const h=await hookHarness(),calls=[],props={issue:{id:'workflow',status:'new',can_update_status:true},extended:true,busy:false,accountId:'reason-user',onStatus:(...args)=>calls.push(args)};
  let tree=h.render(h.module.FeedbackWorkflowEditor,props);nodes(tree).find(n=>n.type==='select').props.onChange({target:{value:'closed'}});
  tree=h.render(h.module.FeedbackWorkflowEditor,props);assert.equal(calls.length,0);assert(nodes(tree).find(n=>n.type==='button'&&n.props.children==='确认状态和原因').props.disabled);
  nodes(tree).find(n=>n.type==='textarea').props.onChange({target:{value:'重复记录，保留原反馈跟进'}});tree=h.render(h.module.FeedbackWorkflowEditor,props);
  nodes(tree).find(n=>n.type==='button'&&String(n.props.children).startsWith('取消状态变更')).props.onClick();tree=h.render(h.module.FeedbackWorkflowEditor,props);assert.equal(calls.length,0);
  nodes(tree).find(n=>n.type==='select').props.onChange({target:{value:'closed'}});tree=h.render(h.module.FeedbackWorkflowEditor,props);assert.equal(nodes(tree).find(n=>n.type==='textarea').props.value,'重复记录，保留原反馈跟进');
  await nodes(tree).find(n=>n.type==='button'&&n.props.className==='fb-button primary').props.onClick();assert.equal(calls.length,0);
});

test('unverified draft scope never transmits edits and memory drafts remain actor-isolated',async()=>{
 const h=await hookHarness(),sent=[],props={issue:{id:'edit-test',source:'manual',can_edit_details:false,can_update_processing:true,notes:'server notes',resolution:''},busy:false,supported:true,accountId:'draft-user',async onEdit(body){sent.push(body);return false;},onLoadRaw(){}};let tree=h.render(h.module.FeedbackIssueEditor,props);nodes(tree).find(n=>n.type==='textarea').props.onChange({target:{value:'unsaved follow-up'}});tree=h.render(h.module.FeedbackIssueEditor,props);await nodes(tree).find(n=>n.type==='button'&&n.props.className==='fb-button primary').props.onClick();assert.equal(sent.length,0);tree=h.render(h.module.FeedbackIssueEditor,{...props,issue:{...props.issue,updated_at:999,notes:'poll server'}});assert.equal(nodes(tree).find(n=>n.type==='textarea').props.value,'unsaved follow-up');
 drafts.writeFeedbackEditDraft('a','i',{notes:'retry',structured:{user_uid:'000123'}});assert.equal(drafts.readFeedbackEditDraft('a','i').structured.user_uid,'000123');assert.deepEqual(drafts.readFeedbackEditDraft('b','i'),{});assert.deepEqual(drafts.readFeedbackEditDraft('a','i'),{});
});

test('real API parameters preserve dates, grouped filters, reason and string UID; CSV contains shared bytes',async()=>{
  const previous=globalThis.window,calls=[];globalThis.window={somnusApi:{async request(path,init){calls.push({path,...init});return path.includes('export.csv')?{status:200,headers:{'content-type':'text/csv; charset=utf-8'},body:new Uint8Array([239,187,191,97,44,98,10]).buffer}:{status:200,headers:{'content-type':'application/json'},body:'{"issue":{"id":"i"}}'};}}};
  try{await client.feedbackApi.status('i','closed','duplicate');await client.feedbackApi.edit('i',{structured:{user_uid:'000123'},notes:'shared note'});const filters={range:'custom',date_from:'2026-12-01',date_to:'2026-12-04',date_basis:'feedback',source_group:'manual',status:'',status_group:'active',category:'',q:'',week:'',firmware_version:'v-test',issue_type:'数据排查',reporter_id:'account'};await client.feedbackApi.issues(filters);const blob=await client.feedbackApi.exportCsv(filters);
    assert.deepEqual(JSON.parse(calls[0].body),{status:'closed',reason:'duplicate'});assert.equal(JSON.parse(calls[1].body).structured.user_uid,'000123');
    for(const call of calls.slice(2)){const url=new URL(call.path,'https://local.invalid');for(const key of ['date_basis','source_group','status_group','firmware_version','issue_type','reporter_id'])assert.equal(url.searchParams.get(key),filters[key]);}
    assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())].slice(0,3),[239,187,191]);assert(!calls.at(-1).path.includes('offset='));
  }finally{globalThis.window=previous;}
});

const scopes=await load('feedbackSourceScope.ts');
test('manual scope remains explicit before capability discovery and cannot silently fall back to mixed sources',()=>{
  assert.deepEqual(scopes.feedbackSourceScope({source:'mobile_app',source_group:'mobile_app'},true,true),{source:undefined,source_group:'manual'});
  assert.deepEqual(scopes.feedbackSourceScope({source:'mobile_app',source_group:'mobile_app'},true,false),{source:undefined,source_group:'manual'});
  assert.deepEqual(scopes.feedbackSourceScope({source:'chat_import'},false,true),{source:undefined,source_group:'manual'});
});
test('default plugin opens the unified feedback module while explicit manual scope remains supported',async()=>{
  const entry=await readFile(new URL('../../../plugins-ui/somnus-feedback/src/entry.tsx',import.meta.url),'utf8');
 assert.match(entry,/<Feedback initialPage=\{page\}\/>/);assert.doesNotMatch(entry,/<Feedback initialPage=\{page\} manualOnly\/>/);
  const overview={enabled:true,schema_version:3,counts:{total:2,new:2,in_progress:0,resolved:0},categories:[],products:[],sources:[{source:'mobile_app',count:1},{source:'manual',count:1}],trend:[],trend_bucket:'day'};
  const rendered=html(dashboard.FeedbackDashboard,{manualOnly:true,overview,focus:[],onFilter(){},onIssue(){},onWeekly(){}});
  assert(!rendered.includes('mobile_app'));assert(!rendered.includes('App'));
});

test('manual workflow preserves optional module and historical status without inventing completion dates',()=>{
 const body=fields.prepareFeedbackSubmission({...shared,status:'closed',reason:'duplicate'}, {...detail,module:'synthetic-module'},options);
 const switched=fields.prepareFeedbackSubmission({...shared,status:'resolved',reason:'retained closed reason',closed_at:123},detail,options);assert(!('reason' in switched));assert(!('closed_at' in switched));assert.equal(body.status,'closed');assert.equal(body.reason,'duplicate');assert.equal(body.structured.module,'synthetic-module');assert(!('closed_at' in body));assert(!('resolved_at' in body));
 assert.throws(()=>fields.prepareFeedbackSubmission({...shared,status:'deferred'},detail,options));
 const legacy=fields.prepareFeedbackSubmission({...shared,status:'closed',reason:'x',closed_at:123},detail,{...options,complete:false});assert(!('status' in legacy));assert(!('closed_at' in legacy));
});
test('new options and bulk calls use real endpoints and stable explicit intent payload',async()=>{
 const previous=globalThis.window,calls=[];globalThis.window={somnusApi:{async request(path,init){calls.push({path,...init});return {status:200,headers:{'content-type':'application/json'},body:JSON.stringify({options:{},results:[],succeeded:0,failed:0,replayed:false})};}}};
 try{await client.feedbackApi.options();await client.feedbackApi.saveOptions({product_models:['TEST'],firmware_versions:[],issue_types:['synthetic'],modules:[],customer_tiers:[]});const body={client_id:'stable-test',ids:['i1','i2'],action:'status',changes:{status:'closed',reason:'synthetic duplicate'}};await client.feedbackApi.bulk(body);await client.feedbackApi.bulk(body);await client.feedbackApi.issues({status:'',category:'',q:'',week:'',source_group:'manual',module:'module-test',sort:'feedback_date_asc'});
 assert(calls[0].path.endsWith('/options'));assert.equal(JSON.parse(calls[1].body).options.product_models[0],'TEST');assert.deepEqual(JSON.parse(calls[2].body),body);assert.equal(calls[2].body,calls[3].body);assert(calls[2].path.endsWith('/issues/bulk'));const url=new URL(calls[4].path,'https://test.invalid');assert.equal(url.searchParams.get('sort'),'feedback_date_asc');assert.equal(url.searchParams.get('module'),'module-test');
 }finally{globalThis.window=previous;}
});
test('complete form exposes configured suggestions and does not turn original material into mandatory repeated input',()=>{
 const rendered=html(fields.FeedbackTrackerFields,{value:{...detail,module:''},reporter:'Signed account',product:'',notes:'',resolution:'',disabled:false,options:{product_models:['MODEL_TEST'],firmware_versions:['FW_TEST'],issue_types:['TYPE_TEST'],modules:['MODULE_TEST'],customer_tiers:['TIER_TEST']},onChange(){},onProduct(){},onNotes(){},onResolution(){},onGenerate(){}});
 for(const value of ['MODEL_TEST','FW_TEST','TYPE_TEST','MODULE_TEST','TIER_TEST','Signed account'])assert(rendered.includes(value));
 const form=html(composer.FeedbackComposer,{owner:'workflow-old',people:[],structuredSupported:true,workflowSupported:false,onClose(){},async onDone(){}});assert(form.includes('disabled'));assert(!form.includes('TXT / CSV / JSON'));
});
test('daily trend covers fourteen bounded calendar days and never substitutes raw App ids',async()=>{
 const module=await load('FeedbackTrackerDashboard.tsx');const rows=module.trackerDailyTrend([{date:'2026-12-04',count:2,resolved:1}],'2026-12-01','2026-12-04');assert.equal(rows.length,4);assert.equal(rows[0].date,'2026-12-01');assert.equal(rows.at(-1).count,2);assert.equal(rows[0].count,0);assert.equal(module.trackerDailyTrend(undefined).length,0);
});

test('bulk partial failure retains failed selection and reason, then retries only those ids',async()=>{
 const h=await hookHarness('FeedbackListActions.tsx'),previous=globalThis.window,calls=[];let selected=[{id:'ok',title:'synthetic ok'},{id:'fail',title:'synthetic failed'}],changed=0;
 globalThis.window={confirm:()=>true,somnusApi:{async request(path,init){calls.push(JSON.parse(init.body));return {status:200,headers:{'content-type':'application/json'},body:JSON.stringify({results:calls.length===1?[{id:'ok',ok:true},{id:'fail',ok:false,error_code:'forbidden'}]:[{id:'fail',ok:true}],succeeded:1,failed:calls.length===1?1:0,replayed:false})};}}};
 const props=()=>({selected,supported:true,people:[],onSelection(ids){selected=selected.filter(row=>ids.includes(row.id));},onChanged(){changed++;}});
 try{let tree=h.render(h.module.FeedbackBulkActions,props());nodes(tree).find(n=>n.props?.['aria-label']==='批量目标状态').props.onChange({target:{value:'closed'}});tree=h.render(h.module.FeedbackBulkActions,props());nodes(tree).find(n=>n.type==='textarea').props.onChange({target:{value:'synthetic close reason'}});tree=h.render(h.module.FeedbackBulkActions,props());nodes(tree).find(n=>n.type==='button'&&n.props.className==='fb-button primary').props.onClick();await new Promise(resolve=>setImmediate(resolve));await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(selected.map(row=>row.id),['fail']);assert.equal(changed,1);
 tree=h.render(h.module.FeedbackBulkActions,props());assert.equal(nodes(tree).find(n=>n.type==='textarea').props.value,'synthetic close reason');nodes(tree).find(n=>n.type==='button'&&n.props.className==='fb-button primary').props.onClick();await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(calls[1].ids,['fail']);assert.equal(calls[1].changes.reason,'synthetic close reason');assert.notEqual(calls[0].client_id,calls[1].client_id);
 }finally{globalThis.window=previous;}
});

test('overview keeps board and weekly entry while detail page exclusively owns record table and editing',async()=>{
 const overview={enabled:true,schema_version:3,source_group:'manual',source_scoping_supported:true,weekly_supported:false,manual_workflow_supported:true,structured_feedback_supported:true,current_user:{id:'synthetic-owner',username:'owner',role:'admin'},sources:[],counts:{total:3,new:1,in_progress:1,resolved:1},products:[],categories:[],issue_types:[],recent7_count:2,recent14_trend:[{date:'2026-12-05',count:1}]};
 const issue={id:'synthetic-record',title:'SYNTHETIC_RECORD_TITLE',summary:'synthetic summary',product:'MODEL_TEST',source:'manual',status:'new',author:{id:'synthetic-owner',username:'owner'},created_at:1,updated_at:1,can_view_raw:false};
 for(const initialPage of ['dashboard','issues']){
  let index=0;const fake={...React,useState(initial){index++;return React.useState(index===1?'manual':index===5?overview:index===6?{items:[issue],total:1,limit:8,offset:0}:initial);}};
  const workspace=await load('FeedbackWorkspace.tsx',fake),rendered=html(workspace.TeamFeedback,{initialPage,manualOnly:true});
  assert(rendered.includes('<h1>'+(initialPage==='dashboard'?'反馈总览':'反馈明细')+'</h1>'));
  assert.equal(rendered.includes('fb-issues-card'),initialPage==='issues');
  assert.equal(rendered.includes('synthetic summary'),initialPage==='issues');
  assert.equal(rendered.includes('导出 CSV'),initialPage==='issues');
  assert.equal(rendered.includes('新增反馈'),initialPage==='issues');
  assert.equal(rendered.includes('fb-overview-filters'),initialPage==='dashboard');
  assert.equal((rendered.match(/fb-stat"/g)||[]).length,initialPage==='dashboard'?5:0);
  assert.equal((rendered.match(/<article class="fb-card/g)||[]).length,initialPage==='dashboard'?4:0);
  assert.equal(Boolean(rendered.match(/<button[^>]*>周报<\/button>/)),initialPage==='dashboard');
 }
});

test('independent daily aggregate drives 14-day drill even when all-time aggregate uses yearly buckets',async()=>{
 const overview={enabled:true,schema_version:3,counts:{total:3,new:1,in_progress:1,resolved:1},products:[],categories:[],issue_types:[],trend_bucket:'year',recent7_count:2,recent14_trend:[{date:'2026-12-05',count:1}]},patches=[];
 const tree=dashboard.FeedbackDashboard({overview,dateFrom:'2025-01-01',dateTo:'2025-01-31',focus:[],onFilter(value){patches.push(value);},onIssue(){},onWeekly(){}});tree.props.onTrend('2026-12-05');assert.deepEqual(patches[0],{range:'custom',date_from:'2026-12-05',date_to:'2026-12-05'});
 const rendered=html(dashboard.FeedbackDashboard,{overview,focus:[],onFilter(){},onIssue(){},onWeekly(){}});assert(rendered.includes('2026-12-05 · 1 条'));assert(rendered.includes('近7天新增'));assert(!rendered.includes('87%'));
});

test('distribution keeps its fixed scroll frame when a long UID tab is selected',async()=>{
 const h=await hookHarness('FeedbackDistributionCard.tsx'),overview={counts:{total:30},products:[],top_uids:Array.from({length:30},(_,i)=>({namespace:'manual_uid',uid:'SYNTHETIC_UID_'+i,count:1}))},props={overview,manualOnly:true,onFilter(){}};let tree=h.render(h.module.FeedbackDistributionCard,props);nodes(tree).find(n=>n.props?.role==='tab'&&String(n.props['aria-label']).startsWith('高频 UID')).props.onClick();tree=h.render(h.module.FeedbackDistributionCard,props);assert.equal(nodes(tree).filter(n=>n.type==='article').length,1);assert.equal(nodes(tree).filter(n=>n.props?.className==='fb-uid-row').length,30);const panel=nodes(tree).find(n=>n.props?.role==='tabpanel');assert(panel.props.className.includes('fb-chart-scroll'));assert.equal(nodes(panel).filter(n=>n.props?.className==='fb-uid-row').length,30);
});

test('dictionary fields are select-only and inactive historical choices remain visible for saved records',()=>{
 const suggestions={product_models:['MODEL'],firmware_versions:['FW'],issue_types:['TYPE'],modules:['MODULE'],customer_tiers:['TIER']};const rendered=html(fields.FeedbackTrackerFields,{value:{...detail,issue_type:'TYPE'},reporter:'account',product:'MODEL',notes:'',resolution:'',disabled:false,options:suggestions,onChange(){},onProduct(){},onNotes(){},onResolution(){}});assert.equal((rendered.match(/<select/g)||[]).length,5);assert(!rendered.includes('datalist'));assert(!rendered.includes('fb-sharing-preview'));assert.equal((rendered.match(/<textarea/g)||[]).length,1);
 const old=html(fields.FeedbackChoice,{label:'Product',value:'RETIRED',legacyValue:'RETIRED',choices:['CURRENT'],disabled:false,onChange(){}});assert(old.includes('RETIRED（历史值）'));assert(old.includes('CURRENT'));assert(!old.includes('<input'));const stale=html(fields.FeedbackChoice,{label:'Product',value:'RETIRED_DRAFT',choices:['CURRENT'],disabled:false,onChange(){}});assert(stale.includes('已停用，请重新选择'));assert(stale.includes('<option value="">'));
});
test('retired-option rejection unlocks the same draft without losing description, screenshots, or confirmed creation',()=>{
 assert.equal(composer.feedbackRejectionEditable('invalid_feedback_option'),true);assert.equal(composer.feedbackRejectionEditable('invalid_feedback_option','already-created'),false);const images=[{id:'same-image',url:'blob:synthetic'}],tracker={description:'KEEP_THIS_DESCRIPTION'},fieldsValue={product:'RETIRED'};const draft={snapshot:{title:'locked'},attempt:{},images,tracker,fields:fieldsValue,reviewed:true,editableRejection:true};assert.equal(composer.recoverFeedbackDraft(draft),true);assert.equal(draft.snapshot,undefined);assert.equal(draft.images,images);assert.equal(draft.tracker,tracker);assert.equal(draft.fields,fieldsValue);assert.equal(draft.tracker.description,'KEEP_THIS_DESCRIPTION');const confirmed={snapshot:{title:'saved'},attempt:{issueId:'saved'},images,tracker,fields:fieldsValue};assert.equal(composer.recoverFeedbackDraft(confirmed),false);assert.equal(confirmed.attempt.issueId,'saved');
});

test('compact filters retain advanced values when collapsed and submit only search',async()=>{
 const h=await hookHarness('FeedbackFilterBar.tsx'),patches=[],filters={status:'',category:'',q:'',week:'',range:'all',date_basis:'feedback',product:'',user_uid:'000123',priority:'P1',view:'archived'},props={filters,query:'typed search',overview:{products:[{product:'MODEL',count:1}],reporters:[],modules:[],firmwares:[]},options:{issue_types:['TYPE'],customer_tiers:['TIER']},people:[],structuredSupported:true,workflowSupported:true,v2:true,v3:true,manualOnly:true,onQuery(){},onApply(value){patches.push(value);},onClear(){patches.push({reset:true});}};
 let tree=h.render(h.module.FeedbackFilterBar,props);let panel=nodes(tree).find(n=>n.type==='fieldset');assert.equal(panel.props.hidden,true);const toggle=nodes(tree).find(n=>n.props?.['aria-controls']);assert.equal(toggle.props['aria-expanded'],false);assert.equal(toggle.props['aria-controls'],panel.props.id);assert.equal(h.module.feedbackAdvancedCount(filters),3);toggle.props.onClick();tree=h.render(h.module.FeedbackFilterBar,props);assert.equal(nodes(tree).find(n=>n.type==='fieldset').props.hidden,false);assert.equal(nodes(tree).find(n=>n.props?.['aria-label']==='UID').props.value,'000123');nodes(tree).find(n=>n.props?.['aria-controls']).props.onClick();tree=h.render(h.module.FeedbackFilterBar,props);assert.equal(nodes(tree).find(n=>n.type==='fieldset').props.hidden,true);assert.equal(nodes(tree).find(n=>n.props?.['aria-label']==='UID').props.value,'000123');let prevented=false;tree.props.onSubmit({preventDefault(){prevented=true;}});assert(prevented);assert.deepEqual(patches,[{q:'typed search'}]);const buttons=nodes(tree).filter(n=>n.type==='button');assert.equal(buttons.filter(n=>n.props.type==='submit').length,1);assert(buttons.filter(n=>n.props.type!=='submit').every(n=>n.props.type==='button'));assert.deepEqual(h.module.feedbackDatePatch('7d'),{range:'7d',date_from:'',date_to:'',week:''});
});
test('compact bulk archive requires confirmation and preserves versioned payload',async()=>{
 const oldWindow=globalThis.window,h=await hookHarness('FeedbackListActions.tsx'),calls=[];let confirmed=false;globalThis.window={confirm:()=>confirmed,somnusApi:{async request(path,init){calls.push(JSON.parse(init.body));return{status:200,headers:{'content-type':'application/json'},body:JSON.stringify({results:[{id:'synthetic',ok:true}],succeeded:1,failed:0,replayed:false})};}}};
 try{const props={selected:[{id:'synthetic',version:3,title:'synthetic'}],supported:true,people:[],onSelection(){},onChanged(){}};let tree=h.render(h.module.FeedbackBulkActions,props);assert(nodes(tree).some(n=>n.props?.className==='fb-bulk-row'));assert(!nodes(tree).some(n=>n.props?.className==='fb-form-row'));nodes(tree).find(n=>n.props?.['aria-label']==='批量操作类型').props.onChange({target:{value:'archive'}});tree=h.render(h.module.FeedbackBulkActions,props);nodes(tree).find(n=>n.props?.className==='fb-button primary').props.onClick();await new Promise(resolve=>setImmediate(resolve));assert.equal(calls.length,0);confirmed=true;nodes(tree).find(n=>n.props?.className==='fb-button primary').props.onClick();await new Promise(resolve=>setImmediate(resolve));assert.equal(calls.length,1);assert.equal(calls[0].action,'archive');assert.deepEqual(calls[0].expected_versions,{synthetic:3});assert.equal(calls[0].changes.archived,true);}finally{globalThis.window=oldWindow;}
});

test('dialog focus stays inside the top modal and Escape closes only that modal before returning focus',async()=>{
 const behavior=await load('FeedbackDialogFocus.tsx'),listeners=new Map();let active,outerClosed=0,innerClosed=0;const doc={get activeElement(){return active;},querySelectorAll(){return this.dialogs;},dialogs:[],addEventListener(type,fn){if(!listeners.has(type))listeners.set(type,new Set());listeners.get(type).add(fn);},removeEventListener(type,fn){listeners.get(type)?.delete(fn);}};
 const control=()=>({isConnected:true,getClientRects:()=>[{}],closest:()=>null,focus(){active=this;}}),trigger=control(),first=control(),last=control(),innerButton=control();active=trigger;
 const dialog=items=>({isConnected:true,querySelector:()=>items[0],querySelectorAll:()=>items,contains(node){return node===this||items.includes(node);},focus(){active=this;}}),outer=dialog([first,last]),inner=dialog([innerButton]);doc.dialogs=[outer];const disposeOuter=behavior.installFeedbackDialogFocus(outer,()=>outerClosed++,doc);assert.equal(active,first);
 function dispatch(key,shiftKey=false){const event={key,shiftKey,repeat:false,isComposing:false,defaultPrevented:false,stopped:false,preventDefault(){this.defaultPrevented=true;},stopImmediatePropagation(){this.stopped=true;}};for(const listener of [...listeners.get('keydown')]){listener(event);if(event.stopped)break;}return event;}
 active=last;assert.equal(dispatch('Tab').defaultPrevented,true);assert.equal(active,first);dispatch('Tab',true);assert.equal(active,last);
 doc.dialogs.push(inner);const disposeInner=behavior.installFeedbackDialogFocus(inner,()=>{innerClosed++;},doc);assert.equal(active,innerButton);dispatch('Escape');assert.equal(innerClosed,1);assert.equal(outerClosed,0);inner.isConnected=false;doc.dialogs.pop();disposeInner();await new Promise(resolve=>queueMicrotask(resolve));assert.equal(active,last);dispatch('Escape');assert.equal(outerClosed,1);outer.isConnected=false;doc.dialogs=[];disposeOuter();await new Promise(resolve=>queueMicrotask(resolve));assert.equal(active,trigger);
});
test('detail drawer shows one complete business description and omits empty imported-text sections',async()=>{
 const drawer=await load('FeedbackIssueDrawer.tsx'),issue={id:'dialog-fixture',title:'Short title',summary:'SUMMARY_MUST_NOT_REPEAT',source:'manual',status:'new',product:'MODEL',author:{username:'account'},created_at:1,can_view_raw:true,has_raw:true,attachment_count:0},props={issue,raw:{id:issue.id,raw_text:'',structured:{...detail,description:'FULL_BUSINESS_DESCRIPTION'}},images:[],privateLoading:false,busy:false,people:[],onClose(){},onRaw(){},onImages(){},onHide(){},onStatus(){},onManage(){},onZoom(){}};const rendered=html(drawer.FeedbackIssueDrawer,props);assert.equal((rendered.match(/FULL_BUSINESS_DESCRIPTION/g)||[]).length,1);assert(!rendered.includes('SUMMARY_MUST_NOT_REPEAT'));assert(!rendered.includes('<summary>原始聊天 / 导入文本</summary>'));assert(rendered.includes('fb-drawer-detail'));assert(rendered.includes('aria-labelledby="feedback-detail-title"'));assert(rendered.includes('>关闭</button>'));const withText=html(drawer.FeedbackIssueDrawer,{...props,raw:{...props.raw,raw_text:'REAL_IMPORTED_SOURCE'}});assert(withText.includes('REAL_IMPORTED_SOURCE'));assert(withText.includes('<details class="fb-source-text">'));
});

test('feedback overlays share host caption inset, honor fullscreen zero and leave ordinary browser content unchanged',async()=>{
 const postcss=createRequire(require.resolve('vite/package.json'))('postcss'),css=postcss.parse(await readFile(new URL('../src/feedback/feedback.css',import.meta.url),'utf8'));let expression,shared;
 css.walkDecls('--fb-overlay-chrome-top',decl=>{expression=decl.value;});css.walkRules(rule=>{if(rule.selector==='.fb-workspace .fb-overlay,.fb-workspace .fb-lightbox')shared=rule;});assert(expression);assert.equal(shared.nodes.find(node=>node.prop==='inset').value,'var(--fb-overlay-chrome-top) 0 0');assert.equal(shared.nodes.find(node=>node.prop==='box-sizing').value,'border-box');
 function resolve(value,variables,env){value=value.trim();if(value.startsWith('var(')||value.startsWith('env(')){const native=value.startsWith('env('),body=value.slice(4,-1);let depth=0,comma=-1;for(let i=0;i<body.length;i++){if(body[i]==='(')depth++;if(body[i]===')')depth--;if(body[i]===','&&depth===0){comma=i;break;}}const name=(comma<0?body:body.slice(0,comma)).trim(),fallback=comma<0?'0px':body.slice(comma+1);return resolve((native?env?.[name]:variables[name])??fallback,variables,env);}return parseFloat(value);}
 assert.equal(resolve(expression,{'--dsh-frame-chrome-top':'40px','--dsh-windows-titlebar-height':'40px'},{}),40);assert.equal(resolve(expression,{'--dsh-frame-chrome-top':'0px','--dsh-windows-titlebar-height':'40px'},{'titlebar-area-height':'40px'}),0);assert.equal(resolve(expression,{},{}),0);assert.equal(resolve(expression,{}, {'titlebar-area-height':'41px'}),41);
});

test('distribution tabs support roving arrows/Home/End and honest filtered empty states',async()=>{
 const h=await hookHarness('FeedbackDistributionCard.tsx'),patches=[],overview={counts:{total:2},products:[{product:'MODEL_TEST',count:2}],modules:[],firmwares:[],top_uids:[{namespace:'app_userid',uid:'unrelated',count:2}]},props={overview,manualOnly:true,activeFilters:{product:'MODEL_TEST'},onFilter(value){patches.push(value);}};let tree=h.render(h.module.FeedbackDistributionCard,props),tabs=nodes(tree).filter(n=>n.props?.role==='tab');assert.equal(tabs.filter(n=>n.props.tabIndex===0).length,1);const focused=[];tabs.forEach((tab,index)=>tab.ref?.({focus(){focused.push(index);}}));const modelsPanel=nodes(tree).find(n=>n.props?.role==='tabpanel');const active=nodes(modelsPanel).find(n=>n.props?.className==='fb-distribution-bar');assert.equal(active.props['aria-current'],'true');active.props.onClick();assert.deepEqual(patches,[{product:'MODEL_TEST'}]);let prevented=false;tabs[0].props.onKeyDown({key:'ArrowRight',preventDefault(){prevented=true;}});assert(prevented);assert.equal(focused.at(-1),1);tree=h.render(h.module.FeedbackDistributionCard,props);tabs=nodes(tree).filter(n=>n.props?.role==='tab');assert.equal(tabs[1].props['aria-selected'],true);assert.equal(nodes(tree).filter(n=>n.props?.className==='fb-uid-row').length,0);assert(nodes(tree).some(n=>typeof n.type==='function'&&n.props?.text==='当前筛选下暂无记录'));assert.equal(nodes(tree).find(n=>n.props?.role==='tabpanel').props['aria-labelledby'],tabs[1].props.id);tabs[1].props.onKeyDown({key:'End',preventDefault(){}});tree=h.render(h.module.FeedbackDistributionCard,props);assert.equal(nodes(tree).filter(n=>n.props?.role==='tab')[3].props.tabIndex,0);nodes(tree).filter(n=>n.props?.role==='tab')[3].props.onKeyDown({key:'Home',preventDefault(){}});tree=h.render(h.module.FeedbackDistributionCard,props);assert.equal(nodes(tree).filter(n=>n.props?.role==='tab')[0].props.tabIndex,0);
});

test('source-scoped weekly reports remain disabled on both local and server views until explicitly supported',async()=>{
 for(const local of [true,false]){let index=0;const overview={enabled:true,schema_version:3,source_group:'manual',source_scoping_supported:true,weekly_supported:false,current_user:{id:'local-weekly-test',role:'admin',username:'test'},counts:{total:0,new:0,in_progress:0,resolved:0},products:[],categories:[],sources:[],...(local?{data_source:{kind:'local_legacy_test',label:'本机旧工具测试数据',production_writes:false}}:{})},fake={...React,useState(initial){index++;return React.useState(index===1?true:index===2?overview:initial);}},workspace=await load('FeedbackWorkspace.tsx',fake),rendered=html(workspace.TeamFeedback,{manualOnly:true,initialPage:'dashboard'});const weekly=rendered.match(/<button[^>]*>周报<\/button>/)?.[0];assert(weekly);assert.equal(weekly.includes('disabled'),true);assert(!rendered.includes('fb-weekly-browser'));}
});
