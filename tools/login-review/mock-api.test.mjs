import test from 'node:test';
import assert from 'node:assert/strict';
import {createReviewApi, samplePassword} from './mock-api.mjs';
const root='/api/assistant/business-server';
const post=(api,path,body)=>api.fetch(path,{method:'POST',body:JSON.stringify(body)});
test('three synthetic metadata accounts switch only through explicit credentials and verification',async()=>{
  const api=createReviewApi();const first=await (await api.fetch(root+'/status')).json();
  assert.equal(first.recent_accounts.length,3);assert.equal(first.account.saved,false);
  assert.equal((await post(api,root+'/account/login',{username:'demo.sales',password:samplePassword})).status,200);
  assert.equal(api.snapshot().authenticated,false);
  assert.equal((await post(api,'/api/desktop-login/verify',{})).status,200);
  assert.equal(api.snapshot().authenticated,true);
  await post(api,root+'/account/recent/remove',{username:'demo.sales'});
  assert.equal(api.snapshot().recent.length,2);assert.equal(api.snapshot().authenticated,true);
  assert.equal(api.snapshot().current.username,'demo.sales');
});
test('wrong credentials, offline retry and unknown URLs stay isolated without storing request secrets',async()=>{
  const api=createReviewApi('offline');assert.equal((await api.fetch(root+'/status')).status,503);
  api.recover();assert.equal((await api.fetch(root+'/status')).status,200);
  const privateInput='DoNotPersistUserPassword123!';
  assert.equal((await post(api,root+'/account/login',{username:'demo.alex',password:privateInput})).status,401);
  assert.ok(!JSON.stringify(api.snapshot()).includes(privateInput));
  assert.equal((await post(api,'/api/unknown',{password:privateInput})).status,404);
  await assert.rejects(api.fetch('https://external.invalid/'),/不访问网络/);
});
test('saved-session scenario still requires the explicit verification endpoint',async()=>{
  const api=createReviewApi('saved');assert.equal(api.snapshot().authenticated,false);
  assert.equal((await post(api,'/api/desktop-login/verify',{})).status,200);
  api.reset('normal');assert.equal(api.snapshot().authenticated,false);assert.equal(api.snapshot().recent.length,3);
});
