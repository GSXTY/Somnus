import { join, resolve } from 'node:path';

export const PREVIEW_ID = 'com.vvfly.somnusnext.preview';
export const PREVIEW_NAME = 'Somnus Preview';
export const PREVIEW_BUNDLES = Object.freeze(['somnus-home', 'somnus-feedback', 'somnus-documents', 'sql-query', 'waveform-detector', 'deep-analysis']);

export function previewBundleEntries(name) {
  if (!PREVIEW_BUNDLES.includes(name)) throw new Error('Undeclared preview plugin: ' + name);
  if (name === 'somnus-documents') return ['package.json', 'index.js', 'cordis.patch.yml', 'icon.svg', 'dist/client.js', 'dist/THIRD_PARTY_NOTICES.txt'];
  return ['package.json', 'index.js', 'cordis.patch.yml', 'icon.svg', name === 'somnus-feedback' ? 'dist/client.js' : 'dist'];
}

// Deliberately allow OS plumbing, rather than trying to enumerate secret names.
const OS_KEYS = new Set(['SYSTEMROOT', 'WINDIR', 'COMSPEC', 'PATHEXT', 'TEMP', 'TMP',
  'PROCESSOR_ARCHITECTURE', 'PROCESSOR_IDENTIFIER', 'NUMBER_OF_PROCESSORS', 'OS',
  'SYSTEMDRIVE', 'PROGRAMDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'COMMONPROGRAMFILES']);

export function previewEnvironment(inherited, profile) {
  profile = resolve(profile);
  const env = {};
  for (const [key, value] of Object.entries(inherited)) if (OS_KEYS.has(key.toUpperCase())) env[key] = value;
  const system = inherited.SystemRoot || inherited.SYSTEMROOT || inherited.windir || 'C:\\Windows';
  const home = join(profile, 'home');
  return { ...env, PATH: [join(system, 'System32'), system].join(';'),
    HOME: home, USERPROFILE: home, APPDATA: join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: join(home, 'AppData', 'Local'), CODEX_HOME: join(home, '.codex'),
    SOMNUS_CODEX_HOME: join(home, '.codex'), AI_AGENT_DATA_DIR: join(profile, 'data'),
    SOMNUS_DESKTOP_ROAMING_DIR: profile, SOMNUS_PROFILE_CONFIG_ONLY: '1',
    SOMNUS_BACKEND_PORT: '0', SOMNUS_PREVIEW: '1', DSH_TELEMETRY_DISABLED: '1',
    DO_NOT_TRACK: '1', NO_PROXY: '127.0.0.1,localhost', PYTHONNOUSERSITE: '1',
    PYTHONDONTWRITEBYTECODE: '1' };
}

export function exact(source, anchor, replacement, label) {
  if (source.split(anchor).length !== 2) throw new Error('Preview anchor must occur exactly once: ' + label);
  return source.replace(anchor, replacement);
}

export function previewBackend(source) {
  return exact(source, 'const PREFERRED_PORT = resolveBackendPort(process.env.SOMNUS_BACKEND_PORT);',
    '// Preview always asks the OS for its own free port; ready-file validates child PID.\nconst PREFERRED_PORT = 0;', 'backend dynamic port');
}

export function previewStandalone(source) {
  source = exact(source, "app.setName('SomnusNext');", "app.setName('Somnus Preview');", 'app name');
  source = exact(source, "show: false, autoHideMenuBar: true, title: 'Somnus',",
    "show: false, autoHideMenuBar: true, title: 'Somnus Preview',", 'window title');
  source = exact(source, "window.setTitle('Somnus');", "window.setTitle('Somnus Preview');", 'persistent window title');
  const script = `(() => { if (document.getElementById('somnus-preview-badge')) return; const b=document.createElement('div'); b.id='somnus-preview-badge'; b.textContent='Somnus Preview · 独立预览'; b.style.cssText='position:fixed;top:8px;right:155px;z-index:2147483647;padding:3px 9px;border:1px solid #bd7300;border-radius:5px;background:#fff0c2;color:#744400;font:12px sans-serif;pointer-events:none;-webkit-app-region:no-drag'; document.documentElement.append(b); })()`;
  return exact(source, "window.on('page-title-updated', event => event.preventDefault());",
    "window.on('page-title-updated', event => event.preventDefault());\n    window.webContents.on('dom-ready', () => { void window.webContents.executeJavaScript(" + JSON.stringify(script) + ").catch(() => {}); });", 'visible preview badge');
}

export function forbiddenFile(relative) {
  return relative.split(/[\\/]/).some(part => /^(?:\.env(?:\..*)?|\.git|\.dsh|\.codex|\.ssh|__pycache__|auth\.json|credentials\.(?:json|ya?ml|txt)|api[_-]?key(?:\.(?:json|ya?ml|txt))?|debug\.log|user-data)$/i.test(part)) ||
    /\.(?:csv|edf|sqlite3?|db|log|pyc|key|pfx|p12)$/i.test(relative);
}
