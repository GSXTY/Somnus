const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createRequire } = require('node:module');

const root = path.resolve(__dirname, '..');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'somnus-native-tools-'));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  let browser, server, socket;
  try {
    const requireFrontend = createRequire(path.join(root, 'page_design/frontend/package.json'));
    const { build } = createRequire(requireFrontend.resolve('vite/package.json'))('esbuild');
    const fixture = `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import { SqlQuery } from './page_design/frontend/src/dashboard/SqlQuery';
      import { DeepAnalysis } from './page_design/frontend/src/analysis/DeepAnalysis';
      import { useDataConnection } from './page_design/frontend/src/configuration/DataConnection';
      import './desktop/dsh_next/client/native-tools.css';
      function NativeToolsFixture() {
        const [panel, setPanel] = React.useState('sql');
        const connection = useDataConnection();
        return <><nav aria-label="Fixture navigation">
          <button id="open-sql" onClick={() => setPanel('sql')}>SQL</button>
          <button id="open-analysis" onClick={() => setPanel('analysis')}>Deep analysis</button>
        </nav><main className="somnus-native-tools">{panel === 'sql'
          ? <SqlQuery stateKey="plugin-tool-sql" dataConnection={connection} />
          : <DeepAnalysis stateKey="plugin-tool-deep-analysis" dataConnection={connection} assetOrigin={location.origin} />
        }</main></>;
      }
      window.calls = []; window.errors = [];
      window.addEventListener('error', event => errors.push(event.message));
      window.addEventListener('unhandledrejection', event => errors.push(event.reason?.stack || String(event.reason)));
      window.somnusApi = {
        origin: async () => location.origin,
        request: async (path, init) => {
          calls.push(path);
          const response = await fetch(path, init);
          return { status: response.status, headers: Object.fromEntries(response.headers), body: await response.arrayBuffer() };
        },
      };
      let mount;
      window.remount = () => { mount = createRoot(document.getElementById('root')); mount.render(<NativeToolsFixture />); };
      window.unmount = () => mount.unmount();
      window.remount();
    `;
    await build({ stdin: { contents: fixture, loader: 'tsx', resolveDir: root }, bundle: true,
      jsx: 'automatic', outfile: path.join(directory, 'fixture.js'),
      nodePaths: [path.join(root, 'page_design/frontend/node_modules')],
      plugins: [{ name: 'scoped-styles', setup(builder) {
        builder.onLoad({ filter: /(?:sql-query|deep-analysis|deep-analysis-report)\.css$/ }, ({ path: file }) => ({
          contents: '.somnus-native-tools {\n' + fs.readFileSync(file, 'utf8') + '\n}', loader: 'css',
        }));
      } }],
    });
    const tokens = JSON.parse(fs.readFileSync(path.join(root, 'desktop/dsh_next/branding.json'))).themeTokens;
    const css = ['light', 'dark'].map(mode => (mode === 'light' ? ':root' : 'body[data-ds-dark-theme]') + '{' +
      Object.entries(tokens).map(([key, value]) => key + ':' + value[mode]).join(';') + '}').join('');
    fs.writeFileSync(path.join(directory, 'index.html'), `<style>${css}html,body,#root{height:100%;margin:0}</style><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script>`);
    const csv = 'timestamp,value\n2026-01-01,2\n2026-01-02,3\n';
    fs.writeFileSync(path.join(directory, 'sample.csv'), csv);
    const tasks = new Map();
    server = http.createServer(async (request, response) => {
      try {
        const pathname = new URL(request.url, 'http://localhost').pathname;
        const chunks = []; for await (const chunk of request) chunks.push(chunk);
        const body = Buffer.concat(chunks);
        let result;
        if (pathname === '/api/remote-data/status') result = { mode: 'local', url: null };
        else if (pathname === '/api/sql/schema') result = { database: 'fixture', driver: 'fixture', max_rows: 20, tables: [{ table: 'fixture', columns: [{ name: 'value', type: 'int' }] }] };
        else if (pathname === '/api/sql/ask' && request.method === 'POST') {
          assert.equal(JSON.parse(body).question, 'fixture question');
          result = { sql: 'SELECT 1 AS value', columns: ['value'], rows: [[1]], elapsed_ms: 1, truncated: false };
        } else if (pathname === '/api/sql/query' && request.method === 'POST') {
          assert.equal(JSON.parse(body).sql, 'SELECT 2 AS value');
          result = { sql: 'SELECT 2 AS value', columns: ['value'], rows: [[2]], elapsed_ms: 1, truncated: false };
        }
        else if (pathname === '/api/deep-analysis/status') result = { configured: true, execution_ready: true, docker_available: true, image_ready: true, model: 'fixture-only', limits: { max_file_bytes: 1024 * 1024 } };
        else if (pathname === '/api/deep-analysis/files' && request.method === 'POST') {
          assert.equal(body.toString('utf8'), csv);
          assert.equal(request.headers['x-filename'], 'sample.csv');
          result = { file: { id: 'fixture-file', name: 'sample.csv', size: body.length, columns: ['timestamp', 'value'], row_count: 2, sha256: 'fixture' } };
        }
        else if (pathname === '/api/deep-analysis/tasks' && request.method === 'POST') {
          const value = JSON.parse(body); const id = (tasks.size ? 'b' : 'a').repeat(32);
          const task = { id, file_id: value.file_id, question: value.question, status: 'running', updated_at: Date.now(), answer: '', steps: [], artifacts: [] };
          tasks.set(id, task); result = { task };
        } else if (pathname === '/api/deep-analysis/tasks') result = { tasks: [...tasks.values()] };
        else if (pathname.startsWith('/api/deep-analysis/tasks/')) {
          const id = pathname.split('/')[4]; const task = tasks.get(id);
          if (pathname.endsWith('/cancel')) task.status = 'cancelled';
          else if (task.question === 'finish fixture') { task.status = 'complete'; task.answer = '**Fixture completed**'; }
          result = { task };
        } else if (pathname === '/api/deep-analysis/sample.csv') { response.end(csv); return; }
        else {
          const file = { '/': 'index.html', '/fixture.css': 'fixture.css', '/fixture.js': 'fixture.js' }[pathname];
          if (!file) { response.writeHead(404); response.end(); return; }
          response.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html');
          response.end(fs.readFileSync(path.join(directory, file))); return;
        }
        response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(result));
      } catch (error) { response.statusCode = 500; response.end(JSON.stringify({ error: error.message })); }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', '--user-data-dir=' + path.join(directory, 'profile'), 'about:blank'], { windowsHide: true, stdio: 'ignore' });
    let port;
    for (let attempt = 0; attempt < 100; attempt++) {
      try { port = fs.readFileSync(path.join(directory, 'profile/DevToolsActivePort'), 'utf8').split('\n')[0]; break; } catch {}
      await pause(100);
    }
    assert(port, 'Chrome must start');
    const pages = await (await fetch('http://127.0.0.1:' + port + '/json')).json();
    socket = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl);
    await new Promise(resolve => socket.addEventListener('open', resolve, { once: true }));
    const pending = new Map(); let sequence = 0;
    socket.addEventListener('message', event => { const value = JSON.parse(event.data); if (value.id) {
      const action = pending.get(value.id); pending.delete(value.id);
      value.error ? action.reject(Error(JSON.stringify(value.error))) : action.resolve(value.result);
    } });
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++sequence; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async expression => {
      const value = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (value.exceptionDetails) throw Error(JSON.stringify(value.exceptionDetails));
      return value.result.value;
    };
    const check = async (expression, message) => {
      for (let attempt = 0; attempt < 100; attempt++) {
        if (await evaluate(expression)) return;
        await pause(100);
      }
      assert.fail(message + ': ' + await evaluate('document.body.textContent.slice(-1200)'));
    };
    const click = async selector => {
      const button = 'document.querySelector(' + JSON.stringify(selector) + ')';
      await check(button + ' && !' + button + '.disabled', 'Button available ' + selector);
      await evaluate(button + '.click()');
    };
    const fill = (selector, value) => evaluate(`(()=>{const input=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,${JSON.stringify(value)});input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/' });
    await check('document.querySelector("#sql-question") && document.querySelector("#open-analysis")', 'SQL page and tool navigation');
    await fill('#sql-question', 'fixture question');
    await click('.sql-input .sql-actions button');
    await check('document.querySelector(".sql-editor")?.value.includes("SELECT 1")', 'SQL generation');
    await fill('.sql-editor', 'SELECT 2 AS value');
    await click('.sql-output .sql-actions button');
    await check('document.querySelector(".sql-result tr.ant-table-row td")?.textContent === "2"', 'SQL execution');
    await click('#open-analysis');
    await check('document.querySelector(".deep-file-box input") && !document.querySelector(".deep-file-box button").disabled', 'Deep analysis file control');
    const documentNode = await send('DOM.getDocument');
    const fileInput = await send('DOM.querySelector', { nodeId: documentNode.root.nodeId, selector: '.deep-file-box input' });
    await send('DOM.setFileInputFiles', { nodeId: fileInput.nodeId, files: [path.join(directory, 'sample.csv')] });
    await check('document.querySelector(".deep-file-summary")?.textContent.includes("sample.csv")', 'CSV upload');
    await fill('#deep-question', 'cancel fixture');
    await click('.deep-input-card button.ant-btn-primary');
    await click('.deep-result-card .ant-card-extra button');
    await check('window.calls.some(path => path.endsWith("/cancel")) && !document.querySelector("#deep-question").disabled', 'Cancellation');
    assert.equal(tasks.get('a'.repeat(32)).status, 'cancelled');
    await fill('#deep-question', 'finish fixture');
    await click('.deep-input-card button.ant-btn-primary');
    await check('document.querySelector(".deep-answer")?.textContent.includes("Fixture completed")', 'Task polling');
    await check('!document.querySelector("iframe")', 'Direct panel rendering');
    await click('#open-sql');
    await check('document.querySelector("#sql-question")?.value === "fixture question"', 'SQL draft retained');
    await evaluate('window.unmount();window.remount()');
    await check('document.querySelector("#sql-question")?.value === "fixture question"', 'Main-panel remount retains draft');
    const light = await evaluate('getComputedStyle(document.querySelector(".somnus-native-tools")).backgroundColor');
    await evaluate('document.body.setAttribute("data-ds-dark-theme", "")'); await pause(200);
    assert.notEqual(await evaluate('getComputedStyle(document.querySelector(".somnus-native-tools")).backgroundColor'), light);
    for (const width of [1200, 440]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false }); await pause(100);
      await check('(()=>{const node=document.querySelector(".somnus-native-tools");return node.scrollWidth<=node.clientWidth+1})()', 'Responsive tools ' + width);
    }
    assert.deepEqual(await evaluate('window.errors'), [], 'No browser errors');
    console.log('PASS native SQL and deep analysis panels: query generation and execution, CSV upload, task cancellation and polling, retained draft, theme and responsive layout (same-origin API fixtures).');
  } finally {
    socket?.close(); browser?.kill(); server?.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
