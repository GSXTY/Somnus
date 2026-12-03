import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { installTaskNotifications } from './task-notifications.mjs';

function harness(){
  const handlers=new Map(),notices=[],sent=[];let locked=false,supported=true,focused=false,logins=0,loginImpl=async()=>{};
  const webContents=new EventEmitter();webContents.mainFrame={url:'http://127.0.0.1:4444/',detached:false};webContents.send=(...args)=>sent.push(args);
  const window=new EventEmitter();Object.assign(window,{webContents,isDestroyed:()=>false,isFocused:()=>focused,isMinimized:()=>false,show(){},focus(){focused=true}});
  class Notification extends EventEmitter{static isSupported(){return supported}constructor(options){super();this.options=options;notices.push(this)}show(){}close(){this.closed=true}}
  const dispose=installTaskNotifications({ipcMain:{handle:(name,fn)=>handlers.set(name,fn),removeHandler:name=>handlers.delete(name)},Notification,getWindow:()=>window,getOrigin:()=> 'http://127.0.0.1:4444',requireLogin:async()=>{logins++;if(locked)throw Error('locked');await loginImpl()}});
  const event={sender:webContents,senderFrame:webContents.mainFrame};
  return{window,webContents,event,notices,sent,handlers,dispose,loginCount:()=>logins,setLocked:v=>locked=v,setSupported:v=>supported=v,setFocused:v=>focused=v,
    setLoginImpl:fn=>loginImpl=fn,show:(value,eventOverride=event)=>handlers.get('somnus:task-notification:show')(eventOverride,value)};
}
const value={id:'task-1',sessionId:'session-abc',kind:'completed'};
test('owned main frame plus login are required before an OS notice, with no arbitrary copy or navigation',async()=>{
  const h=harness();
  for(const event of [{...h.event,sender:{}},{...h.event,senderFrame:{url:h.webContents.mainFrame.url}},{...h.event,senderFrame:undefined}])await assert.rejects(h.show(value,event),/owned/);
  assert.equal(h.loginCount(),0);assert.equal(h.notices.length,0);
  h.setLocked(true);await assert.rejects(h.show(value),/locked/);h.setLocked(false);
  await assert.rejects(h.show({...value,body:'PRIVATE'}),/Invalid/);
  await assert.rejects(h.show({...value,sessionId:'https://evil.example'}),/Invalid/);
  assert.equal(await h.show(value),'submitted');assert.equal(await h.show(value),'submitted');assert.equal(h.notices.length,1);
  assert.deepEqual(Object.keys(h.notices[0].options).sort(),['body','silent','title']);
  h.notices[0].emit('click');await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(h.sent[0],['somnus:task-notification:event',{type:'activated',id:'task-1'}]);h.dispose();
});
test('Windows notification is submitted in the foreground too; unsupported and failures remain explicit',async()=>{
  const h=harness();h.setFocused(true);assert.equal(await h.show(value),'submitted');assert.equal(h.notices.length,1);
  h.setFocused(false);h.setSupported(false);assert.equal(await h.show({...value,id:'task-2'}),'unsupported');
  h.setSupported(true);await h.show({...value,id:'task-2'});h.notices[1].emit('failed');assert.equal(h.sent[0][1].type,'failed');h.dispose();
});
test('only main navigation clears notices; lock clear and disposal remove notices, listeners and handlers',async()=>{
  const h=harness();await h.show(value);h.webContents.emit('did-start-navigation',{},'http://child/',false,false);assert.equal(h.notices[0].closed,undefined);
  h.webContents.emit('did-start-navigation',{},'http://127.0.0.1:4444/',false,true);assert.equal(h.notices[0].closed,true);
  await h.show({...value,id:'task-2'});h.dispose.clear();assert.equal(h.notices[1].closed,true);
  h.dispose();assert.equal(h.webContents.listenerCount('did-start-navigation'),0);assert.equal(h.window.listenerCount('closed'),0);assert.equal(h.handlers.size,0);
});

test('close cancellation is synchronous and wins against a show still awaiting login',async()=>{
  const h=harness();const proof=Promise.withResolvers();h.setLoginImpl(()=>proof.promise);
  const showing=h.show(value);
  const closing=h.handlers.get('somnus:task-notification:close')(h.event,value.id);
  proof.resolve();assert.equal(await showing,'cancelled');await closing;
  assert.equal(h.notices.length,0);assert.equal(await h.show(value),'cancelled');h.dispose();
});

test('navigation/logout clear invalidates pending shows as well as OS notices',async()=>{
  const h=harness();const proof=Promise.withResolvers();h.setLoginImpl(()=>proof.promise);
  const showing=h.show(value);h.dispose.clear();proof.resolve();
  assert.equal(await showing,'cancelled');assert.equal(h.notices.length,0);h.dispose();
});
