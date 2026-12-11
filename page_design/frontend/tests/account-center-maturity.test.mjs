import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../package.json',import.meta.url)),esbuild=require('esbuild'),React=require('react');
async function load(file,fake=React){
 const result=await esbuild.build({entryPoints:[fileURLToPath(new URL('../src/configuration/'+file,import.meta.url))],bundle:true,write:false,format:'cjs',platform:'node',packages:'external',loader:{'.css':'empty'},logLevel:'silent'});
 const module={exports:{}};new Function('module','exports','require',result.outputFiles[0].text)(module,module.exports,id=>id==='react'?fake:require(id));return module.exports;
}
const helpers=await load('accountCenterState.ts');
const actor=(role='admin',active=true)=>({id:'a'.repeat(32),username:'synthetic',display_name:'Synthetic Member',role,active});
const connection=(role='admin',active=true)=>({url:'https://synthetic.invalid',auth_mode:'account',token_saved:false,certificate_name:'Synthetic certificate',certificate_sha256:'f'.repeat(64),account:{authenticated:true,needs_login:false,user:actor(role,active)},last_test:null,data_routing_enabled:false});
const response=(value,status=200)=>({status,headers:{'content-type':'application/json'},body:new TextEncoder().encode(JSON.stringify(value)).buffer});
function nodes(value){return !value||typeof value!=='object'?[]:[value,...[value.props?.children].flat(40).flatMap(nodes)];}
function button(tree,label){return nodes(tree).find(n=>n.props?.children===label&&typeof n.props?.onClick==='function');}
async function harness(t,handler){
 const old=globalThis.window,cells=[],effects=[];let cursor=0;
 const fake={...React,useState(init){const index=cursor++;if(!(index in cells))cells[index]=typeof init==='function'?init():init;return[cells[index],update=>{cells[index]=typeof update==='function'?update(cells[index]):update;}];},useRef(init){const index=cursor++;return cells[index]??={current:init};},
 useEffect(setup,deps){const index=cursor++,last=cells[index];if(!last||deps.some((value,i)=>last.deps[i]!==value))effects.push(()=>{last?.off?.();cells[index]={deps,off:setup()};});}};
 globalThis.window={somnusApi:{request:handler}};
 const {BusinessServerConnection}=await load('BusinessServerConnection.tsx',fake);
 const h={render(){cursor=0;const tree=BusinessServerConnection({windowsDesktop:true});while(effects.length)effects.shift()();return tree;},async settle(){for(let i=0;i<5;i++){await new Promise(resolve=>setImmediate(resolve));h.render();}return h.render();}};
 t.after(()=>{for(const cell of cells)cell?.off?.();globalThis.window=old;});h.render();await h.settle();return h;
}

test('password policy preserves original values, codepoints and historical current passwords',()=>{
 assert.equal(helpers.accountPasswordErrors('old','abcdef','abcdef').current,'');
 assert.equal(helpers.accountPasswordErrors('old','abcdef','abcdeg').confirmation,'两次输入的新密码不一致');
 for(const length of [6,128])assert.equal(helpers.accountPasswordErrors('old','😀'.repeat(length),'😀'.repeat(length)).next,'');
 for(const length of [5,129])assert.ok(helpers.accountPasswordErrors('old','😀'.repeat(length),'😀'.repeat(length)).next);
 assert.ok(helpers.accountPasswordErrors('','abcdef','abcdef').current);
 assert.equal(helpers.accountPasswordErrors(' ',' a b c',' a b c').confirmation,'');
});
test('ordinary member conflict is not identity loss; timeout and unknown write outcomes remain uncertain',()=>{
 assert.equal(helpers.accountIdentityFailure(new helpers.AccountRequestError('conflict','exists',409)),false);
 for(const [code,status] of [['settings_changed',409],['unknown',403],['session_expired',401]])assert.equal(helpers.accountIdentityFailure(new helpers.AccountRequestError(code,'denied',status)),true);
 for(const code of ['timeout','request_timeout','connection_failed','invalid_response'])assert.equal(helpers.accountUncertainWrite(new helpers.AccountRequestError(code,'unknown')),true);
 assert.equal(helpers.accountIdentityFailure(new helpers.AccountRequestError('invalid_current_password','wrong',400)),false);
});
test('member search and strict list validation never accept malformed or duplicate identities',()=>{
 const member=actor();assert.deepEqual(helpers.filterAccountMembers([member],'MEMBER'),[member]);
 assert.equal(helpers.validAccountMembers([member]),true);
 for(const bad of [undefined,{},[member,member],[{...member,active:'yes'}],[{...member,id:''}]])assert.equal(helpers.validAccountMembers(bad),false);
 assert.equal(helpers.accountTime(1e20),'');assert.equal(helpers.accountTime(Infinity),'');
});

test('members load only on explicit tab activation, and destructive actions require a second confirmation',async t=>{
 const base=connection(),other={...actor('member'),id:'b'.repeat(32),username:'other'},calls=[];
 const h=await harness(t,async(path,init)=>{calls.push({path,...init});return response(path.endsWith('/account/members')?{members:[base.account.user,other]}:base);});
 assert.equal(calls.some(row=>row.path.endsWith('/account/members')),false);
 button(h.render(),'团队成员').props.onClick();await h.settle();assert.equal(calls.filter(row=>row.path.endsWith('/account/members')&&row.method==='GET').length,1);
 nodes(h.render()).find(row=>row.props?.children==='停用'&&!row.props.disabled).props.onClick();assert.equal(calls.filter(row=>row.method==='POST').length,0);
 const modal=nodes(h.render()).find(row=>row.props?.title==='停用成员'&&row.props.open);assert.ok(modal);
 modal.props.onCancel();assert.equal(calls.filter(row=>row.method==='POST').length,0);
 nodes(h.render()).find(row=>row.props?.children==='停用'&&!row.props.disabled).props.onClick();const confirm=nodes(h.render()).find(row=>row.props?.title==='停用成员'&&row.props.open);
 confirm.props.onOk();confirm.props.onOk();await h.settle();
 const posts=calls.filter(row=>row.method==='POST');assert.equal(posts.length,1);assert.deepEqual(JSON.parse(posts[0].body),{action:'status',id:other.id,active:false});
});

test('password mismatch sends no request; rapid confirmed submissions send one POST and 400 keeps identity',async t=>{
 const base=connection('member'),calls=[];
 const h=await harness(t,async(path,init)=>{calls.push({path,...init});if(path.endsWith('/account/password'))return response({error:{code:'invalid_current_password',message:'当前密码不正确'}},400);return response(base);});
 button(h.render(),'修改密码').props.onClick();
 const input=(name,value)=>nodes(h.render()).find(row=>row.props?.['aria-label']===name&&row.props?.onChange).props.onChange({target:{value}});
 input('当前密码','old');input('新密码','newnew');input('确认新密码','wrong');
 const form=()=>nodes(h.render()).find(row=>row.type==='form'&&row.props['aria-label']==='修改密码表单');
 const oldRaf=globalThis.requestAnimationFrame;const frames=[];globalThis.requestAnimationFrame=fn=>{frames.push(fn);return 1;};t.after(()=>globalThis.requestAnimationFrame=oldRaf);
 let focused=0;const invalidEvent={preventDefault(){},currentTarget:{querySelector(){return{focus(){focused++;}};}}};form().props.onSubmit(invalidEvent);invalidEvent.currentTarget=null;frames.shift()();assert.equal(focused,1);assert.equal(calls.filter(row=>row.method==='POST').length,0);
 input('确认新密码','newnew');const submit=form().props.onSubmit,event={preventDefault(){},currentTarget:{}};
 submit(event);submit(event);await h.settle();assert.equal(calls.filter(row=>row.method==='POST').length,1);
 assert.ok(button(h.render(),'退出登录'));assert.equal(nodes(h.render()).find(row=>row.props?.['aria-label']==='当前密码')?.props.value,'');
});

test('inactive cached admin has no member management, password or routing mutations',async t=>{
 const base=connection('admin',false),calls=[];
 const h=await harness(t,async(path,init)=>{calls.push({path,...init});return response(base);});
 assert.equal(button(h.render(),'团队成员'),undefined);
 assert.equal(button(h.render(),'修改密码').props.disabled,true);
 assert.equal(button(h.render(),'启用服务器只读查询'),undefined);
 assert.ok(button(h.render(),'退出登录'));assert.equal(calls.filter(row=>row.method==='POST').length,0);
});

test('an older member read cannot restore a table after the current account loses permission',async t=>{
 let resolveMembers,deny=false;const base=connection(),calls=[];
 const h=await harness(t,async(path,init)=>{calls.push({path,...init});if(path.endsWith('/account/members'))return new Promise(resolve=>resolveMembers=resolve);if(path.endsWith('/account/me')&&deny)return response({error:{code:'forbidden',message:'权限已变化'}},403);return response(base);});
 button(h.render(),'团队成员').props.onClick();await h.settle();
 deny=true;button(h.render(),'账号与安全').props.onClick();button(h.render(),'刷新账号').props.onClick();await h.settle();
 resolveMembers(response({members:[{...actor('member'),id:'b'.repeat(32),display_name:'PRIVATE_LATE_MEMBER'}]}));await h.settle();
 assert.equal(button(h.render(),'团队成员'),undefined);
 assert.equal(nodes(h.render()).some(row=>row.props?.children==='PRIVATE_LATE_MEMBER'),false);
 assert.equal(calls.some(row=>row.path.endsWith('/account/logout')),false);
});

test('generic write transport failure is not retried and blocks further mutations until read confirmation',async t=>{
 const base=connection(),other={...actor('member'),id:'b'.repeat(32),username:'other'},calls=[];
 const h=await harness(t,async(path,init)=>{calls.push({path,...init});if(path.endsWith('/account/members')){if(init.method==='POST')throw Error('transport');return response({members:[other]});}return response(base);});
 button(h.render(),'团队成员').props.onClick();await h.settle();button(h.render(),'停用').props.onClick();
 nodes(h.render()).find(row=>row.props?.title==='停用成员'&&row.props.open).props.onOk();await h.settle();
 assert.equal(calls.filter(row=>row.method==='POST').length,1);
 assert.equal(button(h.render(),'停用').props.disabled,true);
 assert.ok(nodes(h.render()).some(row=>row.props?.message==='操作结果尚未确认，请刷新账号或成员列表核对后再操作。'));
 button(h.render(),'刷新成员列表').props.onClick();await h.settle();assert.equal(button(h.render(),'停用').props.disabled,false);
});


test('an identity failure during read-only recovery cannot retain a previous account after a rejected password change',async t=>{
 const base=connection('member');let posted=false;
 const h=await harness(t,async(path,init)=>{if(init.method==='POST'){posted=true;return response({error:{code:'invalid_current_password',message:'wrong'}},400);}if(posted&&path.endsWith('/status'))return response({error:{code:'forbidden',message:'permission changed'}},403);return response(base);});
 button(h.render(),'业务连接').props.onClick();
 nodes(h.render()).find(row=>row.props?.['aria-label']==='业务服务器地址'&&row.props.onChange).props.onChange({target:{value:'https://draft.invalid'}});
 button(h.render(),'放弃未保存修改').props.onClick();
 assert.ok(nodes(h.render()).some(row=>row.props?.message==='已放弃未保存的连接修改'));
 button(h.render(),'账号与安全').props.onClick();
 button(h.render(),'修改密码').props.onClick();
 for(const [name,value] of [['当前密码','old'],['新密码','newnew'],['确认新密码','newnew']])nodes(h.render()).find(row=>row.props?.['aria-label']===name&&row.props?.onChange).props.onChange({target:{value}});
 nodes(h.render()).find(row=>row.type==='form'&&row.props['aria-label']==='修改密码表单').props.onSubmit({preventDefault(){},currentTarget:{}});
 await h.settle();assert.equal(button(h.render(),'退出登录'),undefined);
 assert.ok(nodes(h.render()).some(row=>row.props?.children==='需要重新确认账号'));
 assert.equal(nodes(h.render()).some(row=>row.props?.message==='已放弃未保存的连接修改'),false);
});

test('timeout normalization survives a synchronous fetch abort rejection and never repeats a paid mutation',async t=>{
 const base=connection('member'),h=await harness(t,async()=>response(base));
 button(h.render(),'修改密码').props.onClick();
 for(const [name,value] of [['当前密码','old'],['新密码','newnew'],['确认新密码','newnew']])nodes(h.render()).find(row=>row.props?.['aria-label']===name&&row.props?.onChange).props.onChange({target:{value}});
 const oldFetch=globalThis.fetch,oldTimeout=globalThis.setTimeout;let posts=0;
 globalThis.window={};globalThis.fetch=async(_path,init)=>{if(init.method==='POST'){posts++;return new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(new DOMException('aborted','AbortError')),{once:true}));}return new Response(JSON.stringify(base),{status:200,headers:{'content-type':'application/json'}});};
 globalThis.setTimeout=(callback,ms,...args)=>{if(ms===45000){queueMicrotask(()=>callback(...args));return 999999;}return oldTimeout(callback,ms,...args);};
 t.after(()=>{globalThis.fetch=oldFetch;globalThis.setTimeout=oldTimeout;});
 nodes(h.render()).find(row=>row.type==='form'&&row.props['aria-label']==='修改密码表单').props.onSubmit({preventDefault(){},currentTarget:{}});
 await h.settle();assert.equal(posts,1);
 assert.ok(nodes(h.render()).some(row=>row.props?.message==='操作结果尚未确认，请刷新账号或成员列表核对后再操作。'));
});

test('unsaved connection edits have a local discard path that restores confirmed settings without a POST',async t=>{
 const base=connection('member'),calls=[];
 const h=await harness(t,async(path,init)=>{calls.push({path,...init});return response(base);});
 button(h.render(),'业务连接').props.onClick();
 nodes(h.render()).find(row=>row.props?.['aria-label']==='业务服务器地址'&&row.props.onChange).props.onChange({target:{value:'https://draft.invalid'}});
 assert.ok(button(h.render(),'放弃未保存修改'));
 assert.ok(nodes(h.render()).some(row=>row.props?.children==='连接设置尚未保存，账号密码、成员和数据接入操作暂不可用。'));
 button(h.render(),'放弃未保存修改').props.onClick();
 assert.equal(nodes(h.render()).find(row=>row.props?.['aria-label']==='业务服务器地址'&&row.props.onChange).props.value,base.url);
 assert.equal(calls.filter(row=>row.method==='POST').length,0);
 assert.equal(button(h.render(),'放弃未保存修改'),undefined);
});

test('switching the verified server identity clears old member creation drafts and resets the role',async t=>{
 const first=connection(),second={...connection(),url:'https://second.invalid',account:{authenticated:true,needs_login:false,user:{...actor(),id:'c'.repeat(32),username:'second'}}};
 let switched=false;const calls=[];
 const h=await harness(t,async(path,init)=>{calls.push({path,...init});if(path.endsWith('/account/members'))return response({members:[]});return response(switched?second:first);});
 button(h.render(),'团队成员').props.onClick();await h.settle();button(h.render(),'创建成员').props.onClick();
 const field=name=>nodes(h.render()).find(row=>row.props?.['aria-label']===name&&row.props.onChange);
 field('新成员用户名').props.onChange({target:{value:'old_draft'}});
 field('新成员显示名称').props.onChange({target:{value:'OLD_PRIVATE_DRAFT'}});
 field('新成员角色').props.onChange('admin');
 button(h.render(),'账号与安全').props.onClick();switched=true;button(h.render(),'刷新账号').props.onClick();await h.settle();
 button(h.render(),'团队成员').props.onClick();await h.settle();button(h.render(),'创建成员').props.onClick();
 assert.equal(field('新成员用户名').props.value,'');assert.equal(field('新成员显示名称').props.value,'');assert.equal(field('新成员角色').props.value,'member');
 assert.equal(calls.filter(row=>row.method==='POST').length,0);
});
