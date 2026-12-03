import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(new URL('../package.json', import.meta.url));
const viteRequire = createRequire(require.resolve('vite/package.json'));
const { buildSync } = viteRequire('esbuild');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

async function component(file, name, account) {
  const result = buildSync({ entryPoints: [fileURLToPath(new URL('../src/configuration/' + file, import.meta.url))],
    bundle: true, write: false, format: 'cjs', platform: 'node', packages: 'external',
    define: { 'import.meta.url': JSON.stringify(import.meta.url) },
    loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
  const module = { exports: {} };
  let hooks = 0;
  const localRequire = id => id === 'react' && account ? { ...React, useState(initial) { const state=React.useState(initial); return hooks++ === 0 ? [account,state[1]] : state; } } : require(id);
  new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, localRequire);
  return module.exports[name];
}

test('actual server form renders health-only controls, masked token input and no personal paths', async () => {
  const Form = await component('BusinessServerConnection.tsx', 'BusinessServerConnection');
  const html = renderToStaticMarkup(React.createElement(Form, { windowsDesktop: true }));
  for (const label of ['账号中心', '高级连接设置', '不能解锁 Somnus']) assert.ok(html.includes(label), label);
  assert.ok(!html.includes('aria-label="账号密码"'));
  assert.ok(!html.includes('D:\\Backup'));
});

test('browser rendering does not expose desktop configuration controls', async () => {
  const Form = await component('BusinessServerConnection.tsx', 'BusinessServerConnection');
  const html = renderToStaticMarkup(React.createElement(Form, { windowsDesktop: false }));
  assert.ok(html.includes('仅支持 Windows 桌面账号中心'));
  assert.ok(!html.includes('type="password"'));
});

test('native Agent configuration no longer contains account login or business server tabs', async () => {
  const previous = globalThis.window;
  globalThis.window = { vvmanAcp: undefined, location: { origin: 'http://127.0.0.1:8765' },
    localStorage: { getItem() { return null; }, setItem() {} }, addEventListener() {}, removeEventListener() {} };
  try {
    const Center = await component('ConfigurationCenter.tsx', 'ConfigurationCenter');
    const html = renderToStaticMarkup(React.createElement(Center, { view: 'config', windowsDesktop: true, onOpen() {} }));
    assert.ok(!html.includes('business-server'));
    assert.ok(!html.includes('账号中心'));
    assert.ok(!html.includes('business-server'));
    assert.ok(html.includes('Agent'));
  } finally { if (previous === undefined) delete globalThis.window; else globalThis.window = previous; }
});

test('server-confirmed member sees self password controls and no admin member operations', async () => {
 const account={url:'https://example.test',auth_mode:'account',account:{authenticated:true,user:{id:'a'.repeat(32),username:'member',display_name:'Member',role:'member',active:true}},last_test:null};
 const Form=await component('BusinessServerConnection.tsx','BusinessServerConnection',account);
 const html=renderToStaticMarkup(React.createElement(Form,{windowsDesktop:true}));
 assert.ok(html.includes('修改登录密码'));assert.ok(!html.includes('aria-label="成员管理"'));assert.ok(!html.includes('创建成员'));
});
test('server-confirmed admin has member list, create and own-password actions', async () => {
 const account={url:'https://example.test',auth_mode:'account',account:{authenticated:true,user:{id:'a'.repeat(32),username:'admin',display_name:'Admin',role:'admin',active:true}},last_test:null};
 const Form=await component('BusinessServerConnection.tsx','BusinessServerConnection',account);
 const html=renderToStaticMarkup(React.createElement(Form,{windowsDesktop:true}));
 for(const text of ['成员管理','创建成员','读取成员列表','修改登录密码'])assert.ok(html.includes(text));
 assert.ok(!html.includes('token_encrypted'));
});
