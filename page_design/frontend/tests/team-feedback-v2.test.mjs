import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../package.json',import.meta.url)),esbuild=createRequire(require.resolve('vite/package.json'))('esbuild');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
async function load(name){const result=await esbuild.build({entryPoints:[fileURLToPath(new URL('../src/feedback/'+name,import.meta.url))],bundle:true,write:false,format:'cjs',platform:'node',packages:'external',loader:{'.css':'empty'}});const module={exports:{}};new Function('module','exports','require',result.outputFiles[0].text)(module,module.exports,require);return module.exports;}
const imageHelpers=await load('feedbackImages.ts'),dash=await load('FeedbackDashboard.tsx'),details=await load('FeedbackIssueDrawer.tsx'),api=await load('feedbackApi.ts');
const files=['one','two','three'].map(id=>({id,file:new File(['x'],id+'.png',{type:'image/png'}),url:'blob:'+id}));

test('actual feedback pages use concise overview/list headings and collapse supporting privacy explanations',async()=>{
 const {TeamFeedback}=await load('FeedbackWorkspace.tsx');
 for(const [initialPage,title] of [['dashboard','反馈总览'],['issues','反馈明细']]){
  const html=renderToStaticMarkup(React.createElement(TeamFeedback,{initialPage}));
  assert.ok(html.includes('<h1>'+title+'</h1>'));assert.ok(!html.includes('fb-breadcrumb'));assert.ok(!html.includes('fb-account-line'));assert.ok(!html.includes('让一线问题被看见'));
  assert.ok(!html.includes('fb-bottom-note'));assert.ok(!html.includes('AI补充以具体报告为准'));
 }
});
test('partial upload retries only the same failed attachment, retaining original issue and all stable intent IDs',async()=>{
 const attempt=imageHelpers.newUploadAttempt(),calls=[];let fail=true,creates=0;
 const transport={async create(body){creates++;calls.push(['create',body.client_id]);return{issue:{id:'server_issue'}};},async upload(issue,image,pos){calls.push([issue,image.id,pos]);if(image.id==='two'&&fail){fail=false;throw Error('network');}}};
 await assert.rejects(imageHelpers.submitWithImages(attempt,{title:'real'},files,transport));
 assert.equal(attempt.issueId,'server_issue');assert.deepEqual([...attempt.uploadedIds],['one']);
 await imageHelpers.submitWithImages(attempt,{title:'same snapshot'},files,transport);
 assert.equal(creates,1);assert.deepEqual(calls.filter(row=>row[0]==='server_issue').map(row=>row[1]),['one','two','two','three']);
 assert.deepEqual([...attempt.uploadedIds],['one','two','three']);
});
test('closing a composer stops later uploads but retains confirmed in-flight progress for reopening',async()=>{
 const attempt=imageHelpers.newUploadAttempt();let active=true;const calls=[];
 const transport={active:()=>active,async create(){return{issue:{id:'persisted'}};},async upload(_id,image){calls.push(image.id);active=false;}};
 await assert.rejects(imageHelpers.submitWithImages(attempt,{},files,transport),error=>error.name==='AbortError');
 assert.deepEqual(calls,['one']);assert.deepEqual([...attempt.uploadedIds],['one']);
 active=true;transport.upload=async(_id,image)=>{calls.push(image.id);};
 await imageHelpers.submitWithImages(attempt,{},files,transport);assert.deepEqual(calls,['one','two','three']);
});
test('PNG/JPEG/WebP validation is local and rejects type spoofing, zero bytes and over5MiB',async()=>{
 await imageHelpers.validateScreenshot(new File([new Uint8Array([137,80,78,71,13,10,26,10,0])],'shot.png',{type:'image/png'}));
 await imageHelpers.validateScreenshot(new File([new Uint8Array([255,216,255,0])],'shot.jpg',{type:'image/jpeg'}));
 for(const file of [new File(['not png'],'bad.png',{type:'image/png'}),new File([],'empty.png',{type:'image/png'}),new File([new Uint8Array(5*1024*1024+1)],'large.png',{type:'image/png'}),new File(['<svg/>'],'bad.svg',{type:'image/svg+xml'})])await assert.rejects(imageHelpers.validateScreenshot(file));
});
test('trend drills cover complete buckets and clamp to common selected dates',()=>{
 assert.deepEqual(dash.trendCreatedInterval('2026-11-23','week','2026-11-25','2026-11-27'),{range:'custom',date_from:'2026-11-25',date_to:'2026-11-27'});
 assert.equal(dash.trendCreatedInterval('2026-02-01','month').date_to,'2026-02-28');
 assert.equal(dash.trendCreatedInterval('2026-01-01','year').date_to,'2026-12-31');
});
test('zero/one real aggregate renders correctly without inventing records, authors or resolved counts',()=>{
 const overview={enabled:true,schema_version:2,counts:{total:0,new:0,in_progress:0,resolved:0,high_priority_open:0},categories:[],products:[],assignees:[],trend:[],trend_bucket:'day'};
 const html=renderToStaticMarkup(React.createElement(dash.FeedbackDashboard,{overview,focus:[],onFilter(){},onIssue(){},onWeekly(){}}));
 for(const text of ['总反馈','待处理','跟进中','已解决','近7天新增','14天趋势尚未接入'])assert.ok(html.includes(text));
 assert.ok(!html.includes('林予安'));assert.ok(!html.includes('AirNest'));
 const one={...overview,counts:{...overview.counts,total:1,new:1},categories:[{category:'bug',count:1}],assignees:[{assignee:null,count:1}],trend:[{date:'2026-12-02',count:1,resolved:2}]};
 const single=renderToStaticMarkup(React.createElement(dash.FeedbackDashboard,{overview:one,focus:[],onFilter(){},onIssue(){},onWeekly(){}}));
 assert.ok(single.includes('按纳入日期'));assert.ok(single.includes('已解决 0 条'));assert.ok(single.includes('暂无可靠已解决样本'));assert.ok(!single.includes('NaN'));assert.ok(!single.includes('87%'));
});
test('unavailable server read capability never leaks cached data; enabled team reads retain independent write permissions',()=>{
 const issue={id:'issue',title:'public',summary:'shared',category:'other',product:'',source:'manual',status:'new',author:{id:'owner',username:'owner',display_name:'Owner'},created_at:1,updated_at:1,priority:'P2',assignee:{id:'worker',username:'worker',display_name:'Worker'},archived:false,has_raw:true,attachment_count:1,can_view_raw:false,can_manage:false,can_update_status:true};
 const props={issue,raw:{id:'issue',raw_text:'PRIVATE'},images:[{issueId:'issue',id:'image',url:'blob:PRIVATE',position:0}],privateLoading:false,busy:false,people:[],onClose(){},onRaw(){},onImages(){},onHide(){},onStatus(){},onManage(){},onZoom(){}};
 const html=renderToStaticMarkup(React.createElement(details.FeedbackIssueDrawer,props));
 assert.ok(!html.includes('PRIVATE'));assert.ok(!html.includes('blob:'));assert.ok(!html.includes('更新反馈状态'));assert.ok(html.includes('处理功能待服务器升级'));assert.ok(!html.includes('查看截图'));
 const noRaw=renderToStaticMarkup(React.createElement(details.FeedbackIssueDrawer,{...props,issue:{...issue,has_raw:false,attachment_count:0}}));
 assert.ok(noRaw.includes('未附截图'));assert.ok(!noRaw.includes('原始聊天 / 导入文本'));
 const owner=renderToStaticMarkup(React.createElement(details.FeedbackIssueDrawer,{...props,issue:{...issue,has_raw:false,can_view_raw:true,can_manage:true},images:[]}));
 const member=renderToStaticMarkup(React.createElement(details.FeedbackIssueDrawer,{...props,issue:{...issue,can_view_raw:true,can_manage:false,can_update_status:false},raw:{id:'issue',raw_text:'TEAM_SHARED_BODY'},images:[{issueId:'issue',id:'image',url:'blob:TEAM_SHARED_IMAGE',position:0}]}));assert.ok(member.includes('TEAM_SHARED_BODY'));assert.ok(member.includes('blob:TEAM_SHARED_IMAGE'));assert.ok(!member.includes('仅提交人'));assert.ok(!member.includes('仅管理员'));
 assert.ok(owner.includes('查看截图'));assert.ok(!owner.includes('原始聊天 / 导入文本'));
});
test('image transport uses raw ArrayBuffer and stable client header, never a filename or base64 JSON',async()=>{
 const previous=globalThis.window;const calls=[];
 globalThis.window={somnusApi:{async request(path,init){calls.push({path,...init});return{status:200,headers:{'content-type':'application/json'},body:new TextEncoder().encode('{"created":true,"attachment":{"id":"a"}}').buffer};}}};
 try{await api.feedbackApi.upload('issue',{id:'stable_image_id_123',file:new File([new Uint8Array([1,2,3])],'private_customer.png',{type:'image/png'})});assert.equal(calls[0].headers['x-attachment-id'],'stable_image_id_123');assert.equal(calls[0].body.byteLength,3);assert.ok(calls[0].body instanceof ArrayBuffer);assert.ok(!JSON.stringify(calls[0].headers).includes('private_customer'));}finally{globalThis.window=previous;}
});
