import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../package.json',import.meta.url)),esbuild=createRequire(require.resolve('vite/package.json'))('esbuild');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const compiled=await esbuild.build({entryPoints:[fileURLToPath(new URL('../src/configuration/BusinessServerConnection.tsx',import.meta.url))],bundle:true,write:false,format:'cjs',platform:'node',packages:'external',loader:{'.css':'empty'}});
const base=role=>({url:'https://example.test',auth_mode:'account',token_saved:false,certificate_name:'Trusted test certificate',certificate_sha256:'synthetic',account:{authenticated:true,user:{id:'a'.repeat(32),username:'person',display_name:'Person',role,active:true}},last_test:null,data_routing_enabled:false,data_routing:{sql_enabled:null,sql_proposal_enabled:null,code:'disabled',checked_at:null}});
function load(react=React){const module={exports:{}};new Function('module','exports','require',compiled.outputFiles[0].text)(module,module.exports,id=>id==='react'?react:require(id));return module.exports;}
function renderSnapshot(value){let count=0;const ui=load({...React,useState(initial){const pair=React.useState(initial);const index=count++;return index===0?[value,pair[1]]:index===28?[true,pair[1]]:pair;}});return renderToStaticMarkup(React.createElement(ui.BusinessServerConnection,{windowsDesktop:true}));}
function harness(value){const states=[value,value.url,'','account',false,false];states[28]=true;let cursor=0;const refs=[];let refIndex=0;const ui=load({...React,useState(initial){const at=cursor++;if(!(at in states))states[at]=typeof initial==='function'?initial():initial;return[states[at],next=>states[at]=typeof next==='function'?next(states[at]):next];},useRef(initial){const index=refIndex++;return refs[index]||=( {current:index===6?true:initial});},useEffect(){}});return {states,render(){cursor=0;refIndex=0;return ui.BusinessServerConnection({windowsDesktop:true});}};}
function nodes(tree){if(!tree||typeof tree!=='object')return[];return[tree,...[tree.props?.children].flat(30).flatMap(nodes)];}
const settle=()=>new Promise(resolve=>setImmediate(resolve));

test('grouped account navigation switches panels locally and never preloads member records',()=>{
 const h=harness(base('admin'));
 let tree=h.render(),all=nodes(tree);
 assert.equal(all.filter(n=>n.props?.role==='tab').length,3);
 assert.equal(all.find(n=>n.props?.['aria-label']==='账号与安全'&&n.type==='section').props.hidden,false);
 assert.equal(all.find(n=>n.props?.['aria-label']==='成员管理').props.hidden,true);
 all.find(n=>n.props?.role==='tab'&&n.props.children==='团队成员').props.onClick();
 all=nodes(h.render());assert.equal(all.find(n=>n.props?.['aria-label']==='成员管理').props.hidden,false);assert.deepEqual(h.states[9],[]);
 all.find(n=>n.props?.role==='tab'&&n.props.children==='业务连接').props.onClick();
 all=nodes(h.render());assert.equal(all.find(n=>n.props?.['aria-label']==='业务数据接入').props.hidden,false);
 assert.equal(nodes(harness(base('member')).render()).filter(n=>n.props?.role==='tab').length,2);
 assert.ok(all.some(n=>n.props?.danger===true&&n.props.children==='退出登录'));
});
test('admin and member active accounts both receive explicit controls; inactive accounts have no routing switch',()=>{
 for(const role of ['admin','member']){const html=renderSnapshot(base(role));assert.ok(html.includes('启用服务器只读查询'));assert.ok(!html.includes('数据库密码</label>'));}
 const inactive=base('member');inactive.account.user.active=false;
 assert.ok(!renderSnapshot(inactive).includes('启用服务器只读查询</span>'));
});
test('stored default preference does not pretend remote SQL is available until true capability is returned',()=>{
 const value=base('member');value.data_routing_enabled=true;
 let html=renderSnapshot(value);assert.ok(html.includes('能力待确认'));assert.ok(!html.includes('服务器只读查询已启用'));
 value.data_routing.sql_enabled=false;html=renderSnapshot(value);assert.ok(html.includes('服务器SQL能力未开放'));
 value.data_routing.sql_enabled=true;value.data_routing.sql_proposal_enabled=true;html=renderSnapshot(value);
 assert.ok(html.includes('服务器只读查询已启用'));assert.ok(html.includes('不会启用深度分析Deep服务'));assert.ok(html.includes('不会悄悄回退到本地SQL'));
});
test('actual toggle posts the strict preference and renders server-returned status, without credentials or optimistic change',async()=>{
 const old=globalThis.window,value=base('member'),h=harness(value),calls=[];
 const reply={...value,data_routing_enabled:true,data_routing:{sql_enabled:true,sql_proposal_enabled:true,code:'ok',checked_at:1}};
 globalThis.window={somnusApi:{async request(path,init){calls.push({path,...init});return{status:200,headers:{'content-type':'application/json'},body:new TextEncoder().encode(JSON.stringify(reply)).buffer};}}};
 try{const action=nodes(h.render()).find(n=>n.props?.children==='启用服务器只读查询');action.props.onClick();assert.equal(h.states[0].data_routing_enabled,false);await settle();assert.equal(calls[0].path,'/api/assistant/business-server/data-routing');assert.equal(calls[0].method,'POST');assert.deepEqual(JSON.parse(calls[0].body),{enabled:true});assert.equal(h.states[0].data_routing_enabled,true);assert.ok(nodes(h.render()).some(n=>n.props?.children==='停用服务器查询'));}finally{globalThis.window=old;}
});
test('failed routing request preserves confirmed preference and reports the error rather than a fake success',async()=>{
 const old=globalThis.window,value=base('member'),h=harness(value),calls=[];
 globalThis.window={somnusApi:{async request(path,init){calls.push({path,...init});const failed=path.endsWith('/data-routing');return{status:failed?504:200,headers:{'content-type':'application/json'},body:new TextEncoder().encode(JSON.stringify(failed?{error:{message:'服务器连接超时'}}:value)).buffer};}}};
 try{nodes(h.render()).find(n=>n.props?.children==='启用服务器只读查询').props.onClick();await settle();assert.equal(h.states[0].data_routing_enabled,false);assert.equal(h.states[6],'服务器连接超时');assert.match(h.states[7],/操作结果尚未确认/);assert.equal(calls.filter(c=>c.method==='POST').length,1);assert.ok(calls.some(c=>c.path.endsWith('/status')));}finally{globalThis.window=old;}
});
