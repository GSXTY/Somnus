import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../package.json',import.meta.url)),esbuild=createRequire(require.resolve('vite/package.json'))('esbuild'),React=require('react');
async function compile(name){return(await esbuild.build({entryPoints:[fileURLToPath(new URL('../src/feedback/'+name,import.meta.url))],bundle:true,write:false,format:'cjs',platform:'node',packages:'external',loader:{'.css':'empty'}})).outputFiles[0].text;}
const code=await compile('FeedbackAiDraft.tsx'),composerCode=await compile('FeedbackComposer.tsx'),apiCode=await compile('feedbackApi.ts');
function load(text,react=React){const m={exports:{}};new Function('module','exports','require',text)(m,m.exports,id=>id==='react'?react:require(id));return m.exports;}
function nodes(tree){if(!tree||typeof tree!=='object')return[];return[tree,...[tree.props?.children].flat(30).flatMap(nodes)];}
function harness(text,name,props){const states=[],refs=[],effects=[];let si=0,ri=0,ei=0,pending=[];const fake={...React,useState(initial){const i=si++;if(!(i in states))states[i]=typeof initial==='function'?initial():initial;return[states[i],value=>states[i]=typeof value==='function'?value(states[i]):value];},useRef(initial){return refs[ri++]||=({current:initial});},useEffect(fn,deps){const i=ei++,old=effects[i];if(!old||deps.some((v,j)=>v!==old.deps[j]))pending.push(()=>{old?.cleanup?.();effects[i]={deps,cleanup:fn()};});}};const component=load(text,fake)[name];return{states,render(next){if(next)props={...props,...next};si=0;ri=0;ei=0;pending=[];const tree=component(props);for(const run of pending)run();return tree;},close(){for(const effect of effects)effect?.cleanup?.();}};}
const profile={id:'team',label:'团队模型',model:'configured-model',vision:true},status={enabled:true,active_profile:profile,profiles:[]},response={draft:{title:'整理标题',summary:'人工待审摘要',product:'YA70',category:'bug'},profile,warnings:['请人工核对']};
const props={owner:'owner-one',revision:0,images:[],rawText:'明确选择的私密原文',title:'',product:'',disabled:false,isCurrent:()=>true,onApply(){}};
const reply=value=>({status:200,headers:{'content-type':'application/json'},body:new TextEncoder().encode(JSON.stringify(value)).buffer});
const settle=()=>new Promise(resolve=>setImmediate(resolve));
function action(tree,label){const found=nodes(tree).find(n=>n.type==='button'&&n.props.children===label);assert.ok(found,label);return found.props.onClick();}

test('explicit AI request previews result without submission; only explicit apply delivers draft',async t=>{
 const old=globalThis.window,oldTimer=globalThis.setTimeout;const deadlines=[];globalThis.setTimeout=(fn,ms,...args)=>{deadlines.push(ms);return oldTimer(fn,ms,...args);};t.after(()=>{globalThis.window=old;globalThis.setTimeout=oldTimer;});const calls=[],applied=[];
 globalThis.window={somnusApi:{async request(path,init){calls.push({path,init});return reply(path.endsWith('/status')?status:response);}}};
 const h=harness(code,'FeedbackAiDraft',{...props,onApply:value=>applied.push(value)});t.after(()=>h.close());h.render();await settle();h.render();
 assert.equal(calls.length,1);assert.ok(calls[0].path.endsWith('/ai/status'));
 action(h.render(),'AI整理');await settle();let tree=h.render();assert.equal(applied.length,0);assert.ok(nodes(tree).some(n=>n.props?.['aria-label']==='AI草稿审阅'));
 assert.ok(deadlines.includes(150000));assert.ok(!deadlines.includes(75000));
 assert.deepEqual(JSON.parse(calls[1].init.body),{raw_text:props.rawText,title:'',product:'',images:[]});assert.ok(!calls.some(c=>/\/issues/.test(c.path)));
 action(tree,'应用到表单');assert.deepEqual(applied,[response.draft]);
});

test('edit, account change, cancel and unmount discard late AI responses',async t=>{
 const old=globalThis.window;t.after(()=>globalThis.window=old);
 for(const change of ['edit','owner','cancel','close']){
  let resolve;globalThis.window={somnusApi:{request:path=>path.endsWith('/status')?Promise.resolve(reply(status)):new Promise(r=>resolve=r)}};
  let current=true;const h=harness(code,'FeedbackAiDraft',{...props,isCurrent:()=>current});h.render();await settle();h.render();action(h.render(),'AI整理');await settle();
  if(change==='edit'){current=false;h.render({revision:1});}if(change==='owner')h.render({owner:'other-owner'});if(change==='cancel')action(h.render(),'取消整理');if(change==='close')h.close();
  resolve(reply(response));await settle();if(change!=='close'){assert.ok(!nodes(h.render()).some(n=>n.props?.['aria-label']==='AI草稿审阅'));h.close();}
 }
});

test('member cannot select profiles; owner-scoped status reload ignores stale response and admin switching is explicit',async t=>{
 const old=globalThis.window;t.after(()=>globalThis.window=old);let resolveOld;const calls=[];
 globalThis.window={somnusApi:{request(path,init){calls.push(path);if(calls.length===1)return new Promise(r=>resolveOld=r);return Promise.resolve(reply(status));}}};
 const h=harness(code,'FeedbackAiDraft',props);t.after(()=>h.close());h.render();h.render({owner:'member-two'});await settle();resolveOld(reply({...status,profiles:[profile]}));await settle();
 const tree=h.render();assert.ok(!nodes(tree).some(n=>n.type==='summary'&&String(n.props.children).includes('管理员')));assert.ok(!calls.some(c=>c.endsWith('/profile')));
});

test('administrator can explicitly activate the only configured profile from an initially empty selection',async t=>{
 const old=globalThis.window;t.after(()=>globalThis.window=old);const calls=[];
 globalThis.window={somnusApi:{async request(path,init){calls.push({path,init});return reply(path.endsWith('/status')?{enabled:false,active_profile:null,profiles:[profile]}:{...status,profiles:[profile]});}}};
 const h=harness(code,'FeedbackAiDraft',props);t.after(()=>h.close());h.render();await settle();let tree=h.render();
 const select=nodes(tree).find(n=>n.type==='select');assert.equal(select.props.value,'');assert.ok(nodes(select).some(n=>n.type==='option'&&n.props.value===''&&n.props.disabled));
 assert.equal(calls.length,1);select.props.onChange({target:{value:profile.id}});tree=h.render();action(tree,'设为团队模型');await settle();h.render();
 assert.ok(calls[1].path.endsWith('/ai/profile'));assert.deepEqual(JSON.parse(calls[1].init.body),{profile_id:profile.id});assert.ok(!calls.some(c=>c.path.endsWith('/ai/draft')));
});

test('AI image choices enforce 4x2MiB and vision restriction; title alone does not trigger a request',async t=>{
 const helpers=load(code);const files=[0,1,2,3,4].map(i=>({id:'image-'+i,file:new File(['png'],'x.png',{type:'image/png'}),url:'blob:test'}));files.push({id:'large',file:new File([new Uint8Array(2*1024*1024+1)],'large.png',{type:'image/png'}),url:'blob:large'});
 assert.deepEqual(helpers.defaultAiImages(files),['image-0','image-1','image-2','image-3']);await assert.rejects(helpers.aiImagePayload(files.slice(0,5),new AbortController().signal),/4/);await assert.rejects(helpers.aiImagePayload([files.at(-1)],new AbortController().signal),/2MiB/);
 assert.deepEqual(await helpers.aiImagePayload([files[0]],new AbortController().signal),[{mime:'image/png',data_base64:btoa('png')}]);
 const old=globalThis.window;t.after(()=>globalThis.window=old);let calls=0;
 globalThis.window={somnusApi:{async request(){calls++;return reply({...status,active_profile:{...profile,vision:false}});}}};
 const h=harness(code,'FeedbackAiDraft',{...props,images:files,rawText:'',title:'只有标题'});t.after(()=>h.close());h.render();await settle();h.render();let tree=h.render();assert.equal(nodes(tree).filter(n=>n.type==='input'&&n.props.checked).length,0);
 action(tree,'AI整理');await settle();assert.equal(calls,1);assert.ok(nodes(h.render()).some(n=>n.props?.role==='alert'));
});

test('native chat draft preserves human edits and stable intent until explicit confirmation',async()=>{
 const helper=load(await compile('feedbackChatDraft.ts')),composer=load(composerCode);
 const value={draft_ref:'fd_'+'a'.repeat(64),draft_scope:'b'.repeat(64),client_id:'chat_'+'c'.repeat(32),status:'prepared',draft:{description:'Synthetic reviewed issue',raw_text:'Synthetic original conversation',product:'YA70A'},warnings:[]};
 const session=helper.seedChatFeedbackSession('synthetic-owner',value),attempt=session.attempt;
 session.fields.priority='P0';session.fields.assignee_id='synthetic-assignee';session.tracker.description='Human edited description';session.reviewed=true;
 helper.applyAuthoritativeChatSnapshot(session,value);
 assert.equal(session.fields.priority,'P0');assert.equal(session.fields.assignee_id,'synthetic-assignee');assert.equal(session.attempt,attempt);assert.equal(session.attempt.clientId,value.client_id);assert.equal(session.attempt.issueId,undefined);assert.equal(session.tracker.description,'Human edited description');
 const payload=helper.chatFeedbackSubmission({...session.fields,raw_text:'must not replace original'},value);
 assert.equal(payload.raw_text,value.draft.raw_text);assert.equal(payload.ai_draft_ref,value.draft_ref);assert.equal(payload.expected_draft_scope,value.draft_scope);
 assert.equal(composer.feedbackRejectionEditable('request_timeout'),false);assert.equal(composer.feedbackRejectionEditable('invalid_request'),true);
});

test('AI uses dedicated 12MiB request ceiling while ordinary issue creation retains 512KiB limit',async t=>{
 const old=globalThis.window;t.after(()=>globalThis.window=old);const calls=[];globalThis.window={somnusApi:{async request(path){calls.push(path);return reply(response);}}};
 const api=load(apiCode).feedbackApi,payload={raw_text:'x'.repeat(600000),images:[]};await api.aiDraft(payload);assert.equal(calls.length,1);
 await assert.rejects(api.create({...payload,title:'t',summary:'s',category:'other',product:'',source:'manual',client_id:'synthetic'}),e=>e.code==='request_too_large');
 await assert.rejects(api.aiDraft({raw_text:'',images:[{mime:'image/png',data_base64:'x'.repeat(12*1024*1024)}]}),e=>e.code==='request_too_large');assert.equal(calls.length,1);
});
