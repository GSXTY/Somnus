import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require=createRequire(new URL('../package.json',import.meta.url));
const esbuild=createRequire(require.resolve('vite/package.json'))('esbuild');
const React=require('react');const {renderToStaticMarkup}=require('react-dom/server');
async function load(file,states){
 const result=await esbuild.build({entryPoints:[fileURLToPath(new URL('../src/feedback/'+file,import.meta.url))],bundle:true,write:false,format:'cjs',platform:'node',packages:'external',loader:{'.css':'empty'}});
 const module={exports:{}};let cursor=0;
 new Function('module','exports','require',result.outputFiles[0].text)(module,module.exports,id=>id==='react'&&states?{...React,useState(initial){const actual=React.useState(initial);const index=cursor++;return[index in states?states[index]:actual[0],actual[1]];}}:require(id));
 return module.exports;
}
const imports=await load('feedbackImport.ts');const client=await load('feedbackApi.ts');const details=await load('FeedbackDetails.tsx');const draft=await load('FeedbackDraft.tsx');
const base={id:'a'.repeat(32),title:'产品问题',summary:'已审核的共享摘要',category:'other',product:'Product',source:'manual',status:'new',author:{id:'b'.repeat(32),username:'member',display_name:'同事'},created_at:1,updated_at:1,can_view_raw:false,can_update_status:false,classification:'manual'};
const nop=()=>{};
test('TXT CSV JSON imports are local UTF8 previews, preserve text, remove BOM, reject binary/invalid/oversize',async()=>{
 const text='\ufeff客户问题\n<script>not executable</script>';
 const result=await imports.previewFeedbackFile(new File([text],'chat.TXT'));
 assert.equal(result.text,'客户问题\n<script>not executable</script>');
 assert.equal((await imports.previewFeedbackFile(new File(['time,text\n0,hello'],'chat.csv'))).name,'chat.csv');
 assert.equal((await imports.previewFeedbackFile(new File(['{"messages":[]}'],'chat.json'))).text,'{"messages":[]}');
 for(const file of [new File(['x'],'file.exe'),new File(['{invalid'],'bad.json'),new File([new Uint8Array([0xff,0xff])],'bad.txt'),new File(['\0binary'],'bad.txt'),new File(['x'.repeat(256*1024+1)],'large.txt')])await assert.rejects(imports.previewFeedbackFile(file));
});
test('draft requires public-summary review and enforces pasted UTF8 bytes without copying raw to summary',()=>{
 const valid={title:'问题',summary:'共享摘要',category:'other',product:'P',source:'manual',raw_text:'PRIVATE'};
 assert.match(draft.validateFeedbackDraft(valid,false),/审核/);
 assert.equal(draft.validateFeedbackDraft(valid,true),'');
 assert.match(draft.validateFeedbackDraft({...valid,summary:''},true),/摘要/);
 assert.match(draft.validateFeedbackDraft({...valid,raw_text:'汉'.repeat(100000)},true),/256KB/);
 assert.equal(valid.summary,'共享摘要');
});
test('import preview stays separate from shared summary, safely escapes HTML and requires explicit use/submit',async()=>{
 const ui=await load('FeedbackDraft.tsx',['标题','共享摘要','PRIVATE RAW','other','产品',false,{name:'chat.txt',text:'<script>SECRET</script>',bytes:22},'chat.txt','']);
 const html=renderToStaticMarkup(React.createElement(ui.FeedbackDraft,{busy:false,onSubmit:async()=>true}));
 for(const label of ['本机导入预览','尚未上传','使用预览内容作为原文','确认提交到团队服务器','我已审核标题、产品和共享摘要'])assert.ok(html.includes(label));
 assert.ok(html.includes('&lt;script&gt;SECRET&lt;/script&gt;'));assert.ok(!html.includes('<script>SECRET'));
 assert.match(html,/<textarea[^>]*>共享摘要<\/textarea>/);
});
test('other members never render private raw even if stale raw state is supplied; owner/admin permission is explicit',()=>{
 const raw={id:base.id,raw_text:'PRIVATE_MARKER',source_name:'private.txt',source:'chat_import',raw_bytes:14};
 const props={issue:base,raw,rawLoading:false,onRaw:nop,onHideRaw:nop,onStatus:nop,onClose:nop,busy:false};
 const member=renderToStaticMarkup(React.createElement(details.FeedbackIssueDetail,props));
 assert.ok(!member.includes('PRIVATE_MARKER'));assert.ok(!member.includes('private.txt'));assert.ok(!member.includes('更新处理状态'));
 const allowed=renderToStaticMarkup(React.createElement(details.FeedbackIssueDetail,{...props,issue:{...base,can_view_raw:true,can_update_status:true}}));
 assert.ok(allowed.includes('PRIVATE_MARKER'));assert.ok(allowed.includes('隐藏原文'));assert.ok(allowed.includes('更新处理状态'));
 const changed=renderToStaticMarkup(React.createElement(details.FeedbackIssueDetail,{...props,issue:{...base,id:'c'.repeat(32),can_view_raw:true}}));
 assert.ok(!changed.includes('PRIVATE_MARKER'));
});
test('weekly report shows actual rule method, Top10/truncation and original source IDs with full week path',()=>{
 const report={id:'week_2026-11-23',week_start:'2026-11-23',week_end:'2026-11-30',generated_at:1,issue_count:300,method:'rules-v1',model_status:'not_enabled',counts:{total:300,new:300,in_progress:0,resolved:0},categories:[],products:[],questions:[],questions_truncated:true,question_group_count:24,summary_text:'规则统计',source_issue_ids:[base.id],source_issue_count:300,source_ids_truncated:true};
 const html=renderToStaticMarkup(React.createElement(details.FeedbackWeeklyDetail,{report,onIssue:nop,onWeek:nop}));
 for(const value of ['基础统计说明','未附AI总结','高频问题','前 20 项','共 24 组','300','列出 1 条','查看本期反馈','2026-11-23 — 2026-11-29',base.id.slice(0,8)])assert.ok(html.includes(value),value);
});
test('native API uses server filters/pages, reads summaries without raw or generation requests, keeps idempotency id',async()=>{
 const previous=globalThis.window;const calls=[];
 globalThis.window={somnusApi:{async request(path,init){calls.push({path,method:init.method,body:init.body});return{status:200,headers:{'content-type':'application/json'},body:new TextEncoder().encode('{}').buffer};}}};
 try{
  await client.feedbackApi.overview();await client.feedbackApi.issues({q:'查询',status:'new',category:'bug',week:'2026-11-23'},10);await client.feedbackApi.issue(base.id);await client.feedbackApi.reports();
  assert.ok(calls.every(call=>call.method==='GET'&&!call.path.endsWith('/raw')&&!call.body));
  const params=new URL('http://local'+calls[1].path).searchParams;assert.equal(params.get('q'),'查询');assert.equal(params.get('offset'),'10');assert.equal(params.get('week'),'2026-11-23');
  await client.feedbackApi.create({client_id:'same_intent_123456',title:'T',summary:'S',category:'other',product:'',source:'manual',raw_text:''});
  assert.equal(JSON.parse(calls.at(-1).body).client_id,'same_intent_123456');
  const before=calls.length;await assert.rejects(client.feedbackApi.create({raw_text:'\0'.repeat(100000)}),/512KB/);assert.equal(calls.length,before);
 }finally{globalThis.window=previous;}
});
test('abort during JSON parsing rejects delayed private raw instead of re-showing hidden content',async()=>{
 const previousWindow=globalThis.window,previousFetch=globalThis.fetch;delete globalThis.window;
 let resolve;const json=new Promise(done=>resolve=done);let started;const reading=new Promise(done=>started=done);
 globalThis.fetch=async()=>({ok:true,json(){started();return json;}});
 const control=new AbortController();
 try{const result=client.feedbackApi.raw(base.id,control.signal);await reading;control.abort();resolve({id:base.id,raw_text:'PRIVATE_MARKER'});await assert.rejects(result,error=>error.name==='AbortError');}
 finally{globalThis.window=previousWindow;globalThis.fetch=previousFetch;}
});
