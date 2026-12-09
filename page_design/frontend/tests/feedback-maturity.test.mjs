import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../package.json',import.meta.url));
const esbuild=createRequire(require.resolve('vite/package.json'))('esbuild'),React=require('react');
async function compile(name){return(await esbuild.build({entryPoints:[fileURLToPath(new URL('../src/feedback/'+name,import.meta.url))],bundle:true,write:false,format:'cjs',platform:'node',packages:'external',loader:{'.css':'empty'}})).outputFiles[0].text;}
function load(code,react=React){const module={exports:{}};new Function('module','exports','require',code)(module,module.exports,id=>id==='react'?react:require(id));return module.exports;}
const apiCode=await compile('feedbackApi.ts'),weeklyCode=await compile('FeedbackWeeklyBrowser.tsx'),drawerCode=await compile('FeedbackIssueDrawer.tsx'),optionsCode=await compile('FeedbackOptionsEditor.tsx');
const api=load(apiCode);
const reply=(body,status=200,type='application/json')=>({status,headers:{'content-type':type},body:new TextEncoder().encode(typeof body==='string'?body:JSON.stringify(body)).buffer});
const settle=()=>new Promise(resolve=>setImmediate(resolve));
function nodes(tree){return tree&&typeof tree==='object'?[tree,...[tree.props?.children].flat(30).flatMap(nodes)]:[];}
function harness(code,name,props){
  const states=[],effects=[];let si=0,ei=0,pending=[];
  const fake={...React,useState(initial){const i=si++;if(!(i in states))states[i]=typeof initial==='function'?initial():initial;return[states[i],next=>{states[i]=typeof next==='function'?next(states[i]):next;}];},useEffect(fn,deps){const i=ei++,before=effects[i];if(!before||deps.some((v,j)=>!Object.is(v,before.deps[j]))){pending.push(()=>{before?.cleanup?.();effects[i]={deps,cleanup:fn()};});}}};
  const component=load(code,fake)[name];return {render(){si=0;ei=0;const tree=component(props);const queue=pending;pending=[];queue.forEach(fn=>fn());return tree;},close(){effects.forEach(value=>value?.cleanup?.());}};
}
function button(tree,label){const node=nodes(tree).find(node=>node.type==='button'&&node.props.children===label);assert.ok(node,label);return node;}

test('proxy HTML, auth errors and invalid packets are recoverable without leaking proxy text',async()=>{
  const old=globalThis.window;
  try{
    for(const [status,code] of [[502,'feedback_unavailable'],[401,'not_authenticated'],[413,'request_too_large'],[429,'rate_limited']]){
      globalThis.window={somnusApi:{request:async()=>reply('<html>PRIVATE_PROXY_MARKER</html>',status,'text/html')}};
      await assert.rejects(api.feedbackApi.overview(),error=>error.code===code&&!api.feedbackErrorMessage(error).includes('PRIVATE_PROXY_MARKER')&&!api.feedbackErrorMessage(error).includes('Unexpected token'));
    }
    globalThis.window={somnusApi:{request:async()=>reply({error:{code:'issue_version_conflict',message:'version changed'}},409)}};
    await assert.rejects(api.feedbackApi.status('a'.repeat(32),'resolved','',1),error=>error.code==='issue_version_conflict');
    globalThis.window={somnusApi:{request:async()=>reply('null')}};
    await assert.rejects(api.feedbackApi.overview(),error=>error.code==='invalid_response');
    globalThis.window={somnusApi:{request:async()=>reply('[]')}};
    await assert.rejects(api.feedbackApi.overview(),error=>error.code==='invalid_response');
    await assert.rejects(api.readFeedbackPacket(new Response('{}',{headers:{'content-length':String(3*1024*1024)}})),error=>error.code==='invalid_response');
    assert.ok(!api.feedbackErrorMessage(new api.FeedbackError('unknown_server_error','PRIVATE_SERVER_DIAGNOSTIC')).includes('PRIVATE_SERVER_DIAGNOSTIC'));
    assert.ok(!api.feedbackErrorMessage(new Error('Error invoking remote method http://PRIVATE_NATIVE_PATH')).includes('PRIVATE_NATIVE_PATH'));
  }finally{globalThis.window=old;}
});

test('failed writes are not automatically retried and keep their stable intent',async()=>{
  const old=globalThis.window,calls=[];
  globalThis.window={somnusApi:{async request(path,init){calls.push({path,body:JSON.parse(init.body)});return reply('bad gateway',502,'text/plain');}}};
  try{await assert.rejects(api.feedbackApi.create({client_id:'retained-intent-123',title:'Synthetic',summary:'Synthetic',source:'manual',category:'other',product:''}));assert.equal(calls.length,1);assert.equal(calls[0].body.client_id,'retained-intent-123');assert.match(api.feedbackErrorMessage(new TypeError('Failed to fetch')),/网络/);}finally{globalThis.window=old;}
});

test('a hanging native submission times out without retry or changing the submission intent',async()=>{
  const old=globalThis.window,oldTimer=globalThis.setTimeout,calls=[],deadlines=[];
  globalThis.setTimeout=(fn,ms,...args)=>{deadlines.push(ms);return oldTimer(fn,ms===45000?5:ms,...args);};
  globalThis.window={somnusApi:{request(path,init){calls.push({path,body:JSON.parse(init.body)});return new Promise(()=>{});}}};
  try{
    await assert.rejects(api.feedbackApi.create({client_id:'keep-unknown-intent-123',title:'Synthetic',summary:'Synthetic',source:'manual',category:'other',product:''}),error=>error.code==='request_timeout');
    assert.equal(calls.length,1);assert.equal(calls[0].body.client_id,'keep-unknown-intent-123');assert.ok(deadlines.includes(45000));
    const controller=new AbortController();const wait=api.feedbackTransport(()=>new Promise(()=>{}),controller.signal);controller.abort();await assert.rejects(wait,error=>error.name==='AbortError');
  }finally{globalThis.window=old;globalThis.setTimeout=oldTimer;}
});

test('chunked JSON without content-length stops reading at the byte cap and cancels the stream',async()=>{
  let pulled=0,cancelled=false;
  const body=new ReadableStream({pull(controller){pulled++;controller.enqueue(new Uint8Array(65536));if(pulled===200)controller.close();},cancel(){cancelled=true;}});
  await assert.rejects(api.readFeedbackPacket(new Response(body,{headers:{'content-type':'application/json'}})),error=>error.code==='invalid_response');
  assert.equal(cancelled,true);assert.ok(pulled<40,'must not read the full oversized body');
});

test('weekly list and selected report have in-window explicit retries, no write requests',async()=>{
  const old=globalThis.window,calls=[];let listAttempt=0,detailAttempt=0;
  const meta={id:'week_2026-11-23',week_start:'2026-11-23',week_end:'2026-11-30',issue_count:4};
  globalThis.window={somnusApi:{async request(path,init){calls.push({path,method:init.method});if(path.includes('/weekly-reports?'))return ++listAttempt===1?reply('proxy failed',502,'text/html'):reply({items:[meta],total:1,offset:0,limit:10});return ++detailAttempt===1?reply('proxy failed',502,'text/html'):reply({report:{...meta,summary_text:'Synthetic'}});}}};
  const h=harness(weeklyCode,'FeedbackWeeklyBrowser',{onClose(){},onIssue(){},onWeek(){}});
  try{
    h.render();await settle();let tree=h.render();assert.ok(nodes(tree).some(node=>node.props?.role==='alert'));
    button(tree,'重试加载').props.onClick();h.render();await settle();tree=h.render();
    const choice=nodes(tree).find(node=>node.type==='button'&&node.props['aria-pressed']===false);assert.ok(choice);choice.props.onClick();h.render();await settle();tree=h.render();
    button(tree,'重试报告').props.onClick();h.render();await settle();tree=h.render();
    assert.ok(nodes(tree).some(node=>node.props?.report?.id===meta.id));assert.equal(listAttempt,2);assert.equal(detailAttempt,2);assert.ok(calls.every(call=>call.method==='GET'));
    assert.ok(nodes(tree).some(node=>node.type?.name==='FeedbackDialogFocus'));
  }finally{h.close();globalThis.window=old;}
});

test('weekly close ignores late list responses and aborts its pending read',async()=>{
  const old=globalThis.window;let resolve;
  globalThis.window={somnusApi:{request:()=>new Promise(done=>{resolve=done;})}};
  const h=harness(weeklyCode,'FeedbackWeeklyBrowser',{onClose(){},onIssue(){},onWeek(){}});
  try{h.render();h.close();resolve(reply({items:[],total:0,offset:0,limit:10}));await settle();assert.ok(!nodes(h.render()).some(node=>node.props?.children==='暂无周报，生成后会显示在这里。'));}finally{h.close();globalThis.window=old;}
});

test('weekly network refresh retains cached reports, but expired access clears cached content',async()=>{
 const old=globalThis.window,meta={id:'week_synthetic',week_start:'2026-11-23',week_end:'2026-11-30',issue_count:4};let attempt=0;
 globalThis.window={somnusApi:{async request(path){if(!path.includes('/weekly-reports?'))return reply({report:{...meta,summary_text:'Synthetic private report'}});attempt++;return attempt===1?reply({items:[meta],total:1,offset:0,limit:10}):attempt===2?reply('network proxy',502,'text/plain'):reply({error:{code:'session_expired'}},401);}}};
 const h=harness(weeklyCode,'FeedbackWeeklyBrowser',{onClose(){},onIssue(){},onWeek(){}});
 try{h.render();await settle();let tree=h.render();nodes(tree).find(n=>n.props?.['aria-pressed']===false).props.onClick();h.render();await settle();tree=h.render();assert(nodes(tree).some(n=>n.props?.report?.id===meta.id));
 button(tree,'刷新周报').props.onClick();h.render();await settle();tree=h.render();assert(nodes(tree).some(n=>n.props?.report?.id===meta.id));assert(nodes(tree).some(n=>n.props?.['aria-pressed']===true));
 button(tree,'刷新周报').props.onClick();h.render();await settle();tree=h.render();assert(!nodes(tree).some(n=>n.props?.report));assert(!nodes(tree).some(n=>n.props?.['aria-pressed']!==undefined));assert(nodes(tree).some(n=>n.props?.role==='alert'));
 }finally{h.close();globalThis.window=old;}
});

test('weekly dialog has consistent close controls and keeps the backdrop out of keyboard order',()=>{
 let closed=0;const h=harness(weeklyCode,'FeedbackWeeklyBrowser',{onClose(){closed++;},onIssue(){},onWeek(){}});const old=globalThis.window;globalThis.window={somnusApi:{request:()=>new Promise(()=>{})}};
 try{const tree=h.render(),backdrop=nodes(tree).find(n=>n.props?.className==='fb-backdrop'),focus=nodes(tree).find(n=>n.props?.['data-dialog-initial-focus']===true);assert.equal(backdrop.props.tabIndex,-1);assert.equal(focus.props['aria-label'],'关闭周报');button(tree,'关闭').props.onClick();assert.equal(closed,1);}finally{h.close();globalThis.window=old;}
});
test('local weekly preview selects the latest available week and reads detail only after explicit generation',async()=>{
 const old=globalThis.window,calls=[],meta={id:'week_2026-11-23',week_start:'2026-11-23',week_end:'2026-11-30',issue_count:4,local_preview:true,local_weekly_date_basis:'feedback_date'};
 globalThis.window={somnusApi:{async request(path,init){calls.push({path,method:init.method});return path.includes('/weekly-reports?')?reply({items:[meta],total:1,offset:0,limit:10}):reply({report:{...meta,summary_text:'Synthetic local preview'}});}}};
 const h=harness(weeklyCode,'FeedbackWeeklyBrowser',{localPreview:true,onClose(){},onIssue(){},onWeek(){}});
 try{h.render();await settle();let tree=h.render();assert.equal(calls.length,1);assert(nodes(tree).some(n=>n.props?.['aria-pressed']===true));assert.equal(button(tree,'生成本地预览').props.disabled,false);button(tree,'生成本地预览').props.onClick();h.render();await settle();tree=h.render();assert.equal(calls.length,2);assert(nodes(tree).some(n=>n.props?.report?.local_preview===true));assert(calls.every(call=>call.method==='GET'));}finally{h.close();globalThis.window=old;}
});
test('local weekly preview refuses an unmarked remote report list',async()=>{
 const old=globalThis.window,calls=[];globalThis.window={somnusApi:{async request(path){calls.push(path);return reply({items:[{id:'week_2026-11-23',week_start:'2026-11-23',week_end:'2026-11-30',issue_count:4}],total:1,offset:0,limit:10});}}};
 const h=harness(weeklyCode,'FeedbackWeeklyBrowser',{localPreview:true,onClose(){},onIssue(){},onWeek(){}});
 try{h.render();await settle();const tree=h.render();assert.equal(calls.length,1);assert(nodes(tree).some(n=>n.props?.role==='alert'));assert.equal(button(tree,'生成本地预览').props.disabled,true);assert(!nodes(tree).some(n=>n.props?.report));}finally{h.close();globalThis.window=old;}
});

test('options trap focus and block Escape close while saving; detail errors render inside the dialog',async()=>{
  let closed=0;const h=harness(optionsCode,'FeedbackOptionsEditor',{value:{product_models:[],firmware_versions:[],issue_types:[],modules:[],customer_tiers:[]},canManage:true,onClose(){closed++;},onSaved(){}});
  let tree=h.render();const focus=nodes(tree).find(node=>node.type?.name==='FeedbackDialogFocus');assert.ok(focus);focus.props.onClose();assert.equal(closed,1);
  const old=globalThis.window;let finish;
  globalThis.window={somnusApi:{request:()=>new Promise(resolve=>{finish=resolve;})}};
  try{
    button(tree,'保存选项').props.onClick();tree=h.render();
    assert.equal(button(tree,'保存中…').props.disabled,true);
    nodes(tree).find(node=>node.type?.name==='FeedbackDialogFocus').props.onClose();assert.equal(closed,1);
    finish(reply({options:{product_models:[],firmware_versions:[],issue_types:[],modules:[],customer_tiers:[]}}));await settle();assert.equal(closed,2);
  }finally{globalThis.window=old;}
  const issue={id:'a'.repeat(32),title:'Synthetic',summary:'Synthetic',category:'other',product:'',source:'manual',status:'new',author:{id:'b'.repeat(32),username:'synthetic',display_name:''},created_at:1,updated_at:1,can_view_raw:false};
  const drawer=load(drawerCode,{...React,useState:v=>[typeof v==='function'?v():v,()=>{}],useRef:v=>({current:v}),useEffect(){}}).FeedbackIssueDrawer({issue,images:[],privateLoading:false,busy:false,people:[],onClose(){},onRaw(){},onImages(){},onHide(){},onStatus(){},onManage(){},onZoom(){},error:'Synthetic connection failure',onDismissError(){}});
  const dialog=nodes(drawer).find(node=>node.props?.role==='dialog');assert.ok(nodes(dialog).some(node=>node.props?.role==='alert'&&nodes(node).some(child=>child.props?.children==='Synthetic connection failure')));
  h.close();
});
