import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createTaskNotificationController, TASK_NOTIFICATION_PREFERENCE } from './task-notification-controller.mjs';
import { patchLiveTaskEvents, disableLegacyQuestionNotifications, disableSessionLogSettings, patchSomnusVersion } from './native-task-overlay.mjs';
import { disableSessionLogUpload } from '../host/session-log-policy.mjs';

const tick=()=>new Promise(resolve=>setImmediate(resolve));
const start={sessionId:'session-abc',turn:3,seq:20,type:'turn/start'};
const end={...start,seq:24,type:'turn/end',reason:'completed'};

test('live structured turn endings are deduplicated and never infer success from arbitrary stop/tool/history',async()=>{
  const notices=[];const c=createTaskNotificationController({notify:async value=>{notices.push(value);return 'submitted'}});
  c.observeTurn(end);assert.equal(c.getSnapshot().items.length,0);
  c.observeTurn(start);c.observeTurn(end);c.observeTurn(end);await tick();
  assert.equal(c.getSnapshot().items.length,1);assert.equal(notices.length,1);assert.equal(notices[0].kind,'completed');
  for(const [index,reason] of ['error','aborted','blocked','max-tokens','interrupted','forked','new-unknown'].entries()){
    c.observeTurn({...start,turn:index+10});c.observeTurn({...end,turn:index+10,reason});
  }
  assert.deepEqual(c.getSnapshot().items.map(item=>item.kind).sort(),['completed','failed','cancelled','blocked','blocked'].sort());
  assert.equal(JSON.stringify(notices).includes('SQL'),false);c.dispose();
});

test('baseline pending is silent and persists until its real owner removes the request even with notifications disabled',async()=>{
  const notices=[];const c=createTaskNotificationController({notify:async value=>notices.push(value)});
  const state=new Map([['session-abc',{pendingInteraction:{kind:'approval',key:'real-approval-key'}}]]);
  c.observeStatus(state,{baseline:true});const item=c.getSnapshot().items[0];
  c.dismiss(item.key);c.markRead(item.key);assert.equal(c.getSnapshot().items[0].pending,true);
  c.setEnabled(false);c.observeStatus(state);await tick();assert.equal(notices.length,0);
  c.observeStatus(new Map());assert.equal(c.getSnapshot().items.length,0);c.dispose();
});

test('queued deliveries recheck preference/request lifetime and late native submissions are withdrawn',async()=>{
  for(const action of ['off','resolved','disposed']){
    const notices=[];const c=createTaskNotificationController({notify:async value=>notices.push(value)});
    c.observeStatus(new Map([['s',{pendingInteraction:{key:'k',kind:'approval'}}]]));
    if(action==='off')c.setEnabled(false);else if(action==='resolved')c.observeStatus(new Map());else c.dispose();
    await tick();assert.equal(notices.length,0,action);
  }
  let finish;const closed=[];const c=createTaskNotificationController({notify:()=>new Promise(resolve=>{finish=resolve}),close:id=>closed.push(id)});
  c.observeTurn(start);c.observeTurn(end);const id=c.getSnapshot().items[0].id;await tick();c.setEnabled(false);finish('submitted');await tick();
  assert.ok(closed.includes(id));c.dispose();
});

test('preference inherits the existing switch, native failure is a durable safe fallback and disposal unsubscribes',async()=>{
  const writes=[];const c=createTaskNotificationController({storage:{getItem:key=>{assert.equal(key,TASK_NOTIFICATION_PREFERENCE);return 'disabled'},setItem:(...args)=>writes.push(args)}});
  assert.equal(c.getSnapshot().enabled,false);c.setEnabled(true);assert.deepEqual(writes,[[TASK_NOTIFICATION_PREFERENCE,'enabled']]);
  c.observeTurn(start);c.observeTurn(end);await tick();assert.equal(c.getSnapshot().nativeUnavailable,true);
  c.onNativeFailure(c.getSnapshot().items[0].id);assert.equal(c.getSnapshot().items.length,1);
  let updates=0;const stop=c.subscribe(()=>updates++);stop();c.dispose();c.observeTurn({...start,turn:20});assert.equal(updates,0);
});

test('quiet suppresses rapid OS banners while retaining every completion and request in the inbox',async()=>{
  const notices=[];const c=createTaskNotificationController({notify:async item=>{notices.push(item);return 'submitted'},now:()=>100});
  for(let turn=0;turn<3;turn++){c.observeTurn({...start,turn});c.observeTurn({...end,turn})}
  c.observeStatus(new Map([['session-abc',{pendingInteraction:{key:'k',kind:'approval'}}]]));await tick();
  assert.equal(c.getSnapshot().items.length,4);assert.equal(notices.length,2);c.dispose();
});

test('a recreated controller never reuses document notification IDs',()=>{
  const first=createTaskNotificationController();first.observeTurn(start);first.observeTurn(end);
  const id=first.getSnapshot().items[0].id;first.dispose();
  const next=createTaskNotificationController();next.observeTurn(start);next.observeTurn(end);
  assert.notEqual(next.getSnapshot().items[0].id,id);next.dispose();
});

test('exact live append fixture emits only IDs and structural turn reason, not private payload or history',()=>{
  // Pinned compiled Session.appendLive shape from dsh-api-session-controller/lib/client.js.
  const source='class Session{appendLive(entry){const event=entry.event;const awaitingFirstTurn=this.firstPromptPendingTurn;if(event.type===`turn/start`)this.firstPromptPendingTurn=false;this.eventSource.append(entry);this.observeSubmissionEvent(event);return awaitingFirstTurn!==this.firstPromptPendingTurn}}';
  const events=[];const patched=patchLiveTaskEvents(source,'fixture');
  const Session=vm.runInNewContext(patched+';Session',{CustomEvent:class{constructor(type,{detail}){this.type=type;this.detail=detail}},dispatchEvent:event=>events.push(event)});
  const session=new Session();Object.assign(session,{sessionId:'session-abc',eventSource:{append(){}},observeSubmissionEvent(){}});
  session.appendLive({event:{type:'turn/start',seq:1,data:{turn:2,raw_text:'PRIVATE'}}});
  session.appendLive({event:{type:'tool/result',seq:2,data:{sql:'PRIVATE'}}});
  session.appendLive({event:{type:'turn/end',seq:3,data:{turn:2,reason:{kind:'error',error:{message:'PRIVATE'}}}}});
  assert.equal(events.length,2);assert.equal(events[1].detail.reason,'error');assert.ok(!JSON.stringify(events).includes('PRIVATE'));
  assert.throws(()=>patchLiveTaskEvents('changed upstream','fixture'),/fixture/);
  assert.throws(()=>patchLiveTaskEvents(source+source,'fixture'),/fixture/);
});

test('session-log host and settings apply are disabled rather than leaving an enabled hidden uploader',async()=>{
  const host='async function apply(ctx, config) {\n\tawait ctx.plugin(SessionLogDeepSeekService, config);\n}';
  let mounted=0;const apply=vm.runInNewContext(disableSessionLogUpload(host,'fixture')+';apply');
  await apply({plugin(){mounted++}},{enabled:true});assert.equal(mounted,0);
  const ui='function apply(ctx){const locale=`settings.sessionLog`;ctx.register(locale)}';
  vm.runInNewContext(disableSessionLogSettings(ui,'fixture')+';apply')({register(){mounted++}});assert.equal(mounted,0);
  assert.throws(()=>disableSessionLogUpload(host+host,'fixture'),/fixture/);
  assert.throws(()=>disableSessionLogSettings('changed','fixture'),/fixture/);
  const old='const desktop=typeof window===`undefined`?void 0:window.dshDesktop;';
  assert.match(disableLegacyQuestionNotifications(old,'fixture'),/const desktop=void 0/);
});

test('General version uses the real Somnus package manifest and stage wires both host and renderer policies',()=>{
  const manifest=JSON.parse(readFileSync(new URL('../../../electron/package.json',import.meta.url),'utf8'));
  const original='t(`general.currentVersion`,{version:`0.2.2-rc.2.20261115.31`})';
  const result=patchSomnusVersion(original,manifest.version,'fixture');assert.ok(result.includes(manifest.version));assert.ok(!result.includes('0.2.2-rc'));
  assert.throws(()=>patchSomnusVersion(original+original,manifest.version,'fixture'),/expected one/);
  const stage=readFileSync(new URL('../stage-next.mjs',import.meta.url),'utf8');
  assert.match(stage,/\['lib\/task-notifications.mjs'/);assert.match(stage,/disableSessionLogUpload\(read/);
  const overlay=readFileSync(new URL('./overlay.mjs',import.meta.url),'utf8');
  for(const name of ['patchLiveTaskEvents','disableLegacyQuestionNotifications','disableSessionLogSettings','patchSomnusVersion'])assert.ok(overlay.includes(name));
});
