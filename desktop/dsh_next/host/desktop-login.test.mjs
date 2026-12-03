import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { DesktopLoginController, requestLoginState, stopOwnedProcessTree } from './desktop-login.mjs';
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return{promise,resolve,reject}};
const settle=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(overrides={}){
  const events=[];let state={authenticated:false};let now=100000,elapsed=100000;
  const controller=new DesktopLoginController({now:()=>now,elapsedNow:()=>elapsed,request:async action=>{events.push(action);return state},
    start:async guard=>{if(guard())events.push('start')},stop:async()=>events.push('stop'),
    showLogin:async()=>events.push('login'),hideLogin:async()=>events.push('hide'),...overrides});
  return{controller,events,unlock(){state={authenticated:true,verified_until:(now+60000)/1000}},
    revoke(){state={authenticated:false}},advance(value){now+=value;elapsed+=value},
    reconnect(milliseconds){state={authenticated:true,verified_until:(now+milliseconds)/1000,
      valid_for_seconds:milliseconds/1000,connectivity:'reconnecting',retryable:true}},
    rollback(value){now-=value}};
}

test('startup remains at login until server-verified proof, not a renderer notification',async()=>{
  const f=fixture();await f.controller.poll();assert.ok(!f.events.includes('start'));
  f.unlock();await f.controller.verify({force:true});await settle();
  assert.ok(f.events.includes('start'));assert.ok(f.events.includes('hide'));assert.equal(f.controller.unlocked,true);
});

test('late runtime startup cannot hide login after logout epoch changes',async()=>{
  const pending=deferred(),shown=[];
  const f=fixture({start:async guard=>{await pending.promise;if(guard())shown.push('main')},hideLogin:async()=>shown.push('hide')});
  f.unlock();await f.controller.verify({force:true});await settle();
  f.revoke();await f.controller.poll();pending.resolve();await settle();
  assert.deepEqual(shown,[]);assert.equal(f.controller.unlocked,false);assert.ok(f.events.includes('stop'));
});

test('failed login HTML display never prevents owned runtime shutdown',async()=>{
  const f=fixture({showLogin:async()=>{throw Error('missing login.html')}});
  f.unlock();await f.controller.verify({force:true});await settle();f.revoke();await f.controller.poll();
  assert.ok(f.events.includes('stop'));assert.equal(f.controller.unlocked,false);
});

test('old-backend proof returned after stop completes is discarded',async()=>{
  const stopped=deferred(),late=deferred();const f=fixture({stop:()=>stopped.promise});
  f.unlock();await f.controller.verify({force:true});await settle();
  const locking=f.controller.lock();await settle();
  f.controller.request=()=>late.promise;
  const poll=f.controller.poll();stopped.resolve();await locking;
  late.resolve({authenticated:true,verified_until:1000});await poll;await settle();
  assert.equal(f.controller.unlocked,false);assert.equal(f.events.filter(x=>x==='start').length,1);
});

test('a failed owned shutdown permanently prevents runtime resurrection',async()=>{
  const f=fixture({stop:async()=>{throw Error('taskkill failed')}});
  f.unlock();await f.controller.verify({force:true});await settle();
  await assert.rejects(f.controller.lock(),/taskkill failed/);
  f.unlock();await f.controller.verify({force:true});await settle();
  assert.equal(f.controller.unlocked,false);assert.equal(f.events.filter(x=>x==='start').length,1);
});

test('revalidation is single-flight and transient local failure preserves only its current bounded proof',async()=>{
  const f=fixture();f.unlock();await f.controller.verify({force:true});await settle();
  const checks=deferred();let count=0;f.controller.request=()=>{count++;return checks.promise};f.advance(30000);
  const a=f.controller.verify(),b=f.controller.verify();assert.equal(a,b);assert.equal(count,1);
  checks.reject(Error('network unavailable'));await a;assert.equal(f.controller.unlocked,true);assert.ok(!f.events.includes('stop'));
  await f.controller.require();assert.ok(!f.events.includes('stop'));
  f.advance(30000);await assert.rejects(f.controller.require(),/network unavailable/);await settle();
  assert.equal(f.controller.unlocked,false);assert.ok(f.events.includes('stop'));await f.controller.close();
});

test('a fatal local authority rejection locks immediately even with a valid cached proof',async()=>{
  const f=fixture();f.unlock();await f.controller.verify({force:true});await settle();
  f.controller.request=async()=>{throw Object.assign(Error('login_authority_rejected'),{fatal:true})};
  await f.controller.poll();assert.equal(f.controller.unlocked,false);assert.ok(f.events.includes('stop'));
});

test('IPC adopts an already-issued backend grace before comparing its previous local deadline',async()=>{
  const f=fixture();f.unlock();await f.controller.verify({force:true});await settle();
  f.advance(65000);f.reconnect(235000);await f.controller.require();
  assert.equal(f.controller.unlocked,true);assert.ok(!f.events.includes('stop'));
  assert.equal(f.controller.until,400000);
});

test('late old-account IPC status cannot lock a newly authenticated epoch',async()=>{
  const f=fixture();f.unlock();await f.controller.verify({force:true});await settle();
  const original=f.controller.request,pending=deferred();f.controller.request=()=>pending.promise;
  const oldRequire=f.controller.require();await f.controller.lock();
  f.controller.request=original;f.unlock();await f.controller.verify({force:true});await settle();
  const stops=f.events.filter(x=>x==='stop').length;
  pending.resolve({authenticated:false});await assert.rejects(oldRequire,/login changed/);
  assert.equal(f.controller.unlocked,true);assert.equal(f.events.filter(x=>x==='stop').length,stops);
});

test('local fallback cannot be extended by rolling the wall clock backwards',async()=>{
  const f=fixture();f.unlock();await f.controller.verify({force:true});await settle();
  f.controller.request=async()=>{throw Error('temporary local failure')};
  f.advance(60000);f.rollback(120000);
  await assert.rejects(f.controller.require(),/temporary local failure/);await settle();
  assert.equal(f.controller.unlocked,false);await f.controller.close();
});

test('local transport diagnostics are fixed codes and invalid authority/data are fatal',async()=>{
  const service={origin:'http://127.0.0.1:10001',token:'synthetic-private-token'};
  await assert.rejects(requestLoginState(async()=>{throw Error('PRIVATE_TOKEN')},service,'status'),error=>{
    assert.equal(error.message,'local_connection_failed');assert.equal(error.fatal,false);return true;
  });
  await assert.rejects(requestLoginState(async()=>({ok:false,status:403}),service,'status'),error=>error.fatal===true);
  await assert.rejects(requestLoginState(async()=>({ok:true,text:async()=>'{PRIVATE'}),service,'status'),error=>error.fatal===true&&error.code==='invalid_login_response');
});

test('expired local lease cannot authorize an IPC operation',async()=>{
  const f=fixture();f.unlock();await f.controller.verify({force:true});await settle();f.advance(60000);
  await assert.rejects(f.controller.require(),/login is required/);assert.equal(f.controller.unlocked,false);
});

test('authority and native header are rebuilt from each restarted service',async()=>{
  const calls=[];const fetch=async(url,init)=>{calls.push([url,init]);return{ok:true,text:async()=>'{"authenticated":false}'}};
  await requestLoginState(fetch,{origin:'http://127.0.0.1:10001',token:'synthetic-old'},'status');
  await requestLoginState(fetch,{origin:'http://127.0.0.1:10002',token:'synthetic-new'},'verify');
  assert.match(calls[1][0],/:10002\/api\/desktop-login\/verify$/);
  assert.equal(calls[1][1].headers['X-Data-Agent-Native'],'synthetic-new');assert.equal(calls[1][1].redirect,'error');
});

test('Windows logout terminates only the explicit owned PID tree, hidden and without shell interpolation',async()=>{
  const calls=[];const child={pid:4321,exitCode:null};
  const spawnProcess=(exe,args,options)=>{calls.push({exe,args,options});const event=new EventEmitter();queueMicrotask(()=>event.emit('exit',0));return event};
  await stopOwnedProcessTree(child,{platform:'win32',spawnProcess});
  assert.deepEqual(calls[0].args,['/PID','4321','/T','/F']);assert.equal(calls[0].exe,'taskkill.exe');assert.equal(calls[0].options.windowsHide,true);
  await stopOwnedProcessTree({pid:-1,exitCode:null},{platform:'win32',spawnProcess});
  await stopOwnedProcessTree({pid:4322,exitCode:0},{platform:'win32',spawnProcess});assert.equal(calls.length,1);
});
