import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(new URL('../package.json', import.meta.url));
const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
async function load(name) {
 const result = await esbuild.build({entryPoints:[fileURLToPath(new URL('../src/login/'+name,import.meta.url))],bundle:true,write:false,metafile:true,format:'cjs',platform:'node',packages:'external',loader:{'.png':'dataurl'}});
 const module={exports:{}};
 new Function('module','exports','require',result.outputFiles[0].text)(module,module.exports,require);
 return {api:module.exports,inputs:Object.keys(result.metafile.inputs)};
}
test('dedicated login entry imports no workbench, chat, plugin, history or configuration effects',async()=>{
 const {api,inputs}=await load('LoginScreen.tsx');
 assert.ok(inputs.every(name=>!/(app\/App|configuration\/|chat\/|plugins\/|useWorkbench|runtime\/)/.test(name)));
 const html=renderToStaticMarkup(React.createElement(api.LoginScreen));
 assert.match(html,/type="password"/);assert.match(html,/autocomplete="off"/i);
 for(const label of ['登录 Somnus','账号','服务器设置','导入可信证书'])assert.ok(html.includes(label));
 for(const label of ['手动令牌','跳过登录','进入演示','成员管理'])assert.ok(!html.includes(label));
});
test('login exchanges credentials then requires server verification; local success alone is not authentication',async()=>{
 const {api}=await load('loginApi.ts');const calls=[];const previous=globalThis.window;
 globalThis.window={somnusApi:{async request(path,init){calls.push({path,body:init.body&&JSON.parse(init.body)});return{status:200,headers:{'content-type':'application/json'},body:new TextEncoder().encode(JSON.stringify(path.endsWith('/verify')?{authenticated:false,reason:'connection_failed'}:{account:{authenticated:true}})).buffer}}}};
 try{
  const result=await api.submitDesktopLogin('synthetic','synthetic_password');
  assert.equal(result.authenticated,false);
  assert.deepEqual(calls.map(c=>c.path),['/api/assistant/business-server/account/login','/api/desktop-login/verify']);
  assert.deepEqual(calls[1].body,{});assert.ok(!JSON.stringify(calls[1]).includes('synthetic_password'));
 }finally{globalThis.window=previous;}
});
test('failed login cannot call verify, and expired or unavailable account state never becomes authenticated',async()=>{
 const {api}=await load('loginApi.ts');let calls=0;const previous=globalThis.window;
 globalThis.window={somnusApi:{async request(){calls++;return{status:401,headers:{'content-type':'application/json'},body:new TextEncoder().encode(JSON.stringify({error:{code:'invalid_credentials',message:'账号或密码错误'}})).buffer}}}};
 try{await assert.rejects(api.submitDesktopLogin('synthetic','synthetic_password'),/账号或密码错误/);assert.equal(calls,1);}
 finally{globalThis.window=previous;}
 assert.match(api.verificationMessage('session_expired'),/重新登录/);
 assert.match(api.verificationMessage('account_api_unavailable'),/管理员/);
});
test('login presentation preserves a private password field, collapsed connection settings and stable accessible feedback',async()=>{
 const {api}=await load('LoginScreen.tsx');
 const html=renderToStaticMarkup(React.createElement(api.LoginScreen));
 assert.match(html,/<h1 id="somnus-login-heading">/);
 assert.match(html,/<input[^>]+id="somnus-password"[^>]+type="password"[^>]+autoComplete="current-password"/i);
 assert.match(html,/name="username"[^>]+autoComplete="username"/i);
 assert.match(html,/class="somnus-login-feedback" aria-live="polite" aria-atomic="true"/);
 assert.match(html,/<details class="somnus-login-settings">/);
 assert.ok(!/<details[^>]+open/.test(html));
 assert.match(html,/type="file" accept="\.crt,\.pem,\.cer"/);
 assert.ok(!html.includes('type="checkbox"'));
 assert.ok(!html.includes('localStorage'));
 const {readFile}=await import('node:fs/promises');
 const source=await readFile(new URL('../src/login/LoginScreen.tsx',import.meta.url),'utf8');
 assert.ok(source.includes("if (busy || loading) return;"));
 assert.ok(source.includes("setPassword('')"));
 assert.ok(source.includes("file.size > 65536"));
 assert.ok(source.includes("'/api/desktop-login/status',undefined,control.signal"));
 const css=await readFile(new URL('../src/login/login.css',import.meta.url),'utf8');
 for(const token of ['#1f6d5c','#172824','#6d7c77','#f5f7f6','#dfe7e3',':focus-visible','prefers-reduced-motion','max-height:700px'])assert.ok(css.includes(token));
 assert.ok(!/\.somnus-login-page\s*\{[^}]*overflow:\s*hidden/.test(css));
});
test('status is read-only, saved-account verification sends no credentials and certificate import stays explicit',async()=>{
 const {api}=await load('loginApi.ts'),calls=[];const previous=globalThis.window;
 globalThis.window={somnusApi:{async request(path,init){calls.push({path,init});return{status:200,headers:{'content-type':'application/json'},body:new TextEncoder().encode(JSON.stringify({authenticated:false,reason:'tls_error'})).buffer};}}};
 try{
  await api.loginRequest(api.businessRoot+'/status');
  const gate=await api.verifyDesktopLogin();
  await api.loginRequest(api.businessRoot+'/certificate',{name:'synthetic.crt',pem:'SYNTHETIC_CERTIFICATE'});
  assert.equal(calls[0].init.method,'GET');assert.equal(calls[0].init.body,undefined);
  assert.equal(calls[1].path,'/api/desktop-login/verify');assert.deepEqual(JSON.parse(calls[1].init.body),{});
  assert.equal(gate.authenticated,false);assert.equal(gate.reason,'tls_error');
  assert.equal(calls[2].path,api.businessRoot+'/certificate');assert.equal(calls[2].init.method,'POST');
  assert.deepEqual(JSON.parse(calls[2].init.body),{name:'synthetic.crt',pem:'SYNTHETIC_CERTIFICATE'});
  assert.ok(!JSON.stringify(calls).includes('password'));
 }finally{globalThis.window=previous;}
});
