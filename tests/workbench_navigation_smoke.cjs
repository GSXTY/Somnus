/* Read-only integration check against the unified launcher host. */
const assert = require('node:assert/strict');

async function main() {
  const base = new URL(process.argv[2] || 'http://127.0.0.1:8765/');
  const get = async path => {
    const url = new URL(path, base);
    assert.equal(url.origin, base.origin, 'navigation/resources must remain on the unified host');
    const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
    assert.equal(response.status, 200, `${url.pathname} must load`);
    return { text: await response.text(), type: response.headers.get('content-type') || '' };
  };
  const home = await get('/');
  assert.match(home.type, /text\/html/);
  assert.match(home.text, /id="root"/);
  const assets = [...home.text.matchAll(/(?:src|href)="(\/workbench-assets\/[^\"]+)"/g)].map(match => match[1]);
  assert(assets.length >= 2, 'the production React shell must reference built local resources');
  const chunks = await Promise.all(assets.map(get));
  const scripts = chunks.filter(chunk => /javascript/.test(chunk.type)).map(chunk => chunk.text).join('\n');
  assert(!scripts.includes('event-tool-entry'), 'the homepage detection quick card must be removed');
  assert(scripts.includes('数据丢失率'), 'data completeness must replace the alert-distribution card');
  assert(!scripts.includes('模拟无严重告警'), 'the replaced card must have no alert-scenario switch');
  assert.doesNotMatch(scripts, /href:["']#analysis["']/);
  assert(scripts.includes('/api/plugins'), 'workbench must read the plugin registry');
  const registry = JSON.parse((await get('/api/plugins')).text);
  assert(!registry.plugins.some(plugin => plugin.workspace_entries?.some(entry => entry.path === '/events')), 'retired viewer must have no workspace entry');
  assert(scripts.includes('会话'), 'the assistant must have a real workspace entry');
  const modelStatus = JSON.parse((await get('/api/assistant/status')).text);
  assert.equal(typeof modelStatus.configured, 'boolean');
  assert.equal(modelStatus.database_connected, false);
  const chatHistory = JSON.parse((await get('/api/assistant/conversations')).text);
  assert(Array.isArray(chatHistory.conversations), 'conversation history must be readable without a configured provider');
  const retired = await fetch(new URL('/events', base));
  assert.equal(retired.status, 410, 'retired route reports its replacement');
  const quality = JSON.parse((await get('/api/workbench?source=demo&model=all')).text).data_quality;
  assert.equal(quality.expected_records, quality.received_records + quality.lost_records);
  assert.equal(quality.loss_rate, quality.lost_records / quality.expected_records * 100);
  const unknown = JSON.parse((await get('/api/workbench?source=live&model=all')).text).data_quality;
  for (const key of ['expected_records', 'received_records', 'lost_records', 'loss_rate']) assert.equal(unknown[key], null);
  console.log(`PASS: unified ${base.origin} serves built workbench, workbench resources, plugin registry and retired viewer status`);
}

main().catch(error => { console.error(error); process.exitCode = 1; });
