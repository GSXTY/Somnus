const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { mkdtemp, readFile, writeFile, rm } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createDesktopTray, folderLaunchArgument, keepWindowInTray } = require('./desktop-tray.cjs');
const { openProjectFolder } = require('./project-folders.cjs');

test('tray exposes only show, connected update check and exit while preserving residency and existing notification preferences', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'somnus-tray-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const preferences = { assistantComplete: false, assistantFailed: true, analysisComplete: true, analysisFailed: false };
  const settingsFile = path.join(dir, 'desktop-notifications.json');
  await writeFile(settingsFile, JSON.stringify(preferences));
  let native, selected;
  class Tray extends EventEmitter {
    constructor() { super(); native = this; }
    setToolTip(label) { this.label = label; }
    setContextMenu(menu) { this.menu = menu; }
    destroy() { this.destroyed = true; }
  }
  const options = {
    Tray, Menu: { buildFromTemplate: menu => menu }, dataDir: dir,
    show: () => { selected = 'show'; }, checkUpdates: () => { selected = 'updates'; }, openFolder: () => { selected = 'folder'; },
    openProfiles: () => { selected = 'profiles'; }, openRecovery: () => { selected = 'recovery'; },
    quit: () => { selected = 'quit'; },
  };
  const controller = await createDesktopTray(options);
  assert.equal(native.label, 'Somnus');
  assert.deepEqual(native.menu.map(item => item.label), ['显示 Somnus', '检查更新…', '退出 Somnus']);
  assert.equal(native.menu.length, 3);
  assert.ok(native.menu.every(item => typeof item.click === 'function' && !item.submenu && !item.type));
  native.emit('click'); assert.equal(selected, 'show');
  native.emit('double-click'); assert.equal(selected, 'show');
  selected = undefined; native.menu[0].click(); assert.equal(selected, 'show');
  assert.equal(controller.allowsNotification('assistant', false), false);
  assert.equal(controller.allowsNotification('assistant', true), true);
  assert.equal(controller.allowsNotification('deep-analysis', false), true);
  assert.equal(controller.allowsNotification('deep-analysis', true), false);
  await controller.flush();
  assert.deepEqual(JSON.parse(await readFile(settingsFile, 'utf8')), preferences);
  let hidden = 0, closeIntercepted = 0, resident = true;
  const window = new EventEmitter(); window.hide = () => { hidden++; };
  keepWindowInTray(window, () => resident);
  const event = { preventDefault() { closeIntercepted++; } };
  window.emit('close', event); resident = false; window.emit('close', event);
  assert.equal(hidden, 1); assert.equal(closeIntercepted, 1);
  native.menu[1].click(); assert.equal(selected, 'updates');
  native.menu[2].click(); assert.equal(selected, 'quit');
  controller.destroy(); assert.equal(native.destroyed, true);
  const reopened = await createDesktopTray(options);
  assert.deepEqual(native.menu.map(item => item.label), ['显示 Somnus', '检查更新…', '退出 Somnus']);
  assert.equal(reopened.allowsNotification('deep-analysis', true), false);
  reopened.destroy();
  const legacy = await createDesktopTray({ ...options, checkUpdates: undefined });
  assert.deepEqual(native.menu.map(item => item.label), ['显示 Somnus', '退出 Somnus']);
  legacy.destroy();
});

test('shortcut folder arguments resolve against the caller and skip profile paths', () => {
  const cwd = path.resolve('project-root');
  const target = path.resolve(cwd, 'folder with space');
  assert.equal(folderLaunchArgument(['Somnus.exe', 'folder with space'], cwd), target);
  assert.equal(folderLaunchArgument(['Somnus.exe', '--open-folder', 'folder with space'], cwd), target);
  assert.equal(folderLaunchArgument(['Somnus.exe', '--user-data-dir', 'profile'], cwd), null);
  assert.equal(folderLaunchArgument(['electron.exe', 'electron/main.cjs', '--open-folder=folder with space'], cwd, true), target);
  assert.equal(folderLaunchArgument(['Somnus.exe', 'one', 'two'], cwd), null);
});

test('folder opening reuses an existing project and creates new projects with a native folder grant', async () => {
  const folder = 'D:\\Project root\\Respiration';
  const origin = 'http://127.0.0.1:9999';
  const id = 'ws_1234567890ab';
  const expectedGrant = { root_path: folder, folder_grant: 'single-use' };
  const makeRequests = workspaces => {
    const calls = [];
    return { calls, request: async (_origin, _token, endpoint, data) => {
      calls.push([endpoint, data]);
      if (endpoint === '/project-folder-grants') return expectedGrant;
      if (endpoint === '/workspaces' && !data) return { workspaces };
      return { workspace: { id } };
    } };
  };
  const previous = makeRequests([{ id, source_folders: [folder.toLowerCase()] }]);
  assert.equal(await openProjectFolder(origin, 'token', folder, previous.request), id);
  assert.equal(previous.calls.length, 2);
  const fresh = makeRequests([]);
  assert.equal(await openProjectFolder(origin, 'token', folder, fresh.request), id);
  assert.deepEqual(fresh.calls[2], ['/workspaces', { name: 'Respiration', source_folders: [expectedGrant] }]);
  const archived = makeRequests([{ id, root_path: folder, archived: true }]);
  await assert.rejects(openProjectFolder(origin, 'token', folder, archived.request), /归档/);
  assert.equal(archived.calls.length, 2);
});
