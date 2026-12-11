const assert = require('node:assert/strict');
const { readFile, mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { createProjectClient } = require('./acp-project.cjs');
const { companyWebOverlay } = require('./acp-dsh-web-model.cjs');
const data = ['database','text-to-sql','feedback-records'].map((id,i) => ({id,token:String(i+1).repeat(64)}));

test('native Host registers protected feedback MCP with private environment token', async t => {
  const { prepareSomnusHost, protectDataPatches } = await import('./dsh-next-host-adapter.mjs');
  const tempRoot = await mkdtemp(join(tmpdir(),'feedback-host-'));
  t.after(() => rm(tempRoot,{recursive:true,force:true}));
  const lease = {id:'a'.repeat(32),subagents:{maxDepth:0,maxActiveSubagents:1},data_servers:data};
  const host = await prepareSomnusHost({origin:'http://127.0.0.1:12345',token:'b'.repeat(64),tempRoot,fetcher:async()=>Response.json(lease)});
  t.after(host.dispose);
  const patch = await readFile(host.patchFile,'utf8');
  assert.match(patch,/serverName: feedback-records/);
  assert.match(patch,/mcp\/feedback-records/);
  assert.equal(host.env.DSH_SOMNUS_NEXT_FEEDBACK_RECORDS_TOKEN,data[2].token);
  assert.ok(!patch.includes(data[2].token));
  assert.deepEqual(protectDataPatches([{id:'somnus-feedback-records',disabled:true},{id:'alias',config:{serverName:'feedback_records'}}]),[]);
});

test('ACP company Host accepts feedback capability and registers its transport', async t => {
  const lease={id:'a'.repeat(32),token:'d'.repeat(64),model:'deepseek-flash',data_servers:data};
  t.mock.method(globalThis,'fetch',async()=>Response.json(lease));
  const config=await createProjectClient('http://127.0.0.1:7301','native-test').openCompanyWeb();
  const overlay=await companyWebOverlay(config);t.after(overlay.dispose);
  const patch=await readFile(overlay.file,'utf8');
  assert.match(patch,/serverName: feedback-records/);
  assert.match(patch,/id: somnus-feedback-records/);
  assert.equal(overlay.env.DSH_SOMNUS_FEEDBACK_RECORDS_MCP_TOKEN,data[2].token);
  assert.ok(!patch.includes(data[2].token));
});


test('native Host retains existing team draft MCP beside operation records', async t => {
  const { prepareSomnusHost } = await import('./dsh-next-host-adapter.mjs');
  const tempRoot = await mkdtemp(join(tmpdir(),'feedback-four-host-'));
  t.after(() => rm(tempRoot,{recursive:true,force:true}));
  const servers=[...data,{id:'team-feedback',token:'5'.repeat(64)}];
  const lease={id:'a'.repeat(32),subagents:{maxDepth:0,maxActiveSubagents:1},data_servers:servers};
  const host=await prepareSomnusHost({origin:'http://127.0.0.1:12345',token:'b'.repeat(64),tempRoot,fetcher:async()=>Response.json(lease)});
  t.after(host.dispose);const patch=await readFile(host.patchFile,'utf8');
  assert.match(patch,/serverName: feedback-records/);assert.match(patch,/serverName: team-feedback/);
  assert.equal(host.env.DSH_SOMNUS_NEXT_TEAM_FEEDBACK_TOKEN,servers[3].token);
  assert.equal(host.env.DSH_SOMNUS_NEXT_FEEDBACK_RECORDS_TOKEN,servers[2].token);
});
