import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../package.json',import.meta.url)),esbuild=createRequire(require.resolve('vite/package.json'))('esbuild');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
async function load(relative,react=React){const out=await esbuild.build({entryPoints:[fileURLToPath(new URL(relative,import.meta.url))],bundle:true,write:false,format:'cjs',platform:'node',packages:'external',jsx:'automatic'});const module={exports:{}};new Function('module','exports','require',out.outputFiles[0].text)(module,module.exports,id=>id==='react'?react:require(id));return module.exports;}
const helpers=await load('../src/login/loginApi.ts');
test('only backend-confirmed authenticated reconnecting state displays retained-work notice',async()=>{
 for(const gate of [{authenticated:false,connectivity:'reconnecting'},{authenticated:false,connectivity:'locked',reason:'tls_error'},{authenticated:true,connectivity:'online'}])assert.equal(helpers.reconnectionNotice(gate),undefined);
 const gate={authenticated:true,connectivity:'reconnecting',reason:'timeout',retryable:true};
 const component=await load('../../../desktop/dsh_next/client/NativeAccountReconnection.tsx',{...React,useState(initial){const actual=React.useState(initial);return[gate,actual[1]];}});
 const html=renderToStaticMarkup(React.createElement(component.NativeAccountReconnection));
 assert.ok(html.includes('正在重新连接账号服务，已保留当前工作'));assert.ok(html.includes('在线验证尚未恢复'));
 assert.match(helpers.loginGateNotice({authenticated:false,reason:'network_verification_unavailable',retryable:true}),/账号仍保留/);
 assert.match(helpers.verificationMessage('session_expired'),/重新登录/);
 assert.match(helpers.verificationMessage('settings_changed'),/身份已改变/);
 assert.match(helpers.verificationMessage('verification_required'),/在线验证/);
 assert.match(helpers.verificationMessage('invalid_account_response'),/服务器响应异常/);
 assert.match(helpers.verificationMessage('forbidden'),/没有使用权限/);
});
test('native status strip polls read-only local status and never triggers a remote verify',async()=>{
 const effects=[],updates=[],requests=[];const previous=globalThis.window;
 const component=await load('../../../desktop/dsh_next/client/NativeAccountReconnection.tsx',{...React,useState:()=>[undefined,value=>updates.push(value)],useEffect:effect=>effects.push(effect)});
 globalThis.window={setInterval:()=>1,somnusApi:{async request(path,init){requests.push({path,method:init.method});return{status:200,headers:{'content-type':'application/json'},body:new TextEncoder().encode('{"authenticated":true,"connectivity":"reconnecting","reason":"timeout"}').buffer};}}};
 try{component.NativeAccountReconnection();const cleanup=effects[0]();await new Promise(resolve=>setImmediate(resolve));cleanup();assert.deepEqual(requests,[{path:'/api/desktop-login/status',method:'GET'}]);assert.equal(updates[0].connectivity,'reconnecting');}finally{globalThis.window=previous;}
});
