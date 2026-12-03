import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, lstat, mkdir, open, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { PREVIEW_BUNDLES, PREVIEW_ID, PREVIEW_NAME, previewBundleEntries, exact, forbiddenFile, previewBackend, previewStandalone } from './release-preview-policy.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
async function hashFile(file) { const h = createHash('sha256'); for await (const b of createReadStream(file)) h.update(b); return h.digest('hex'); }

// ASAR overlay preserves original packed bytes, offsets and native unpacked records.
// Header pickle: uint32 payload length + uint32 UTF-8 string length + padded JSON.
export async function readArchive(file) {
  const fd = await open(file, 'r');
  try {
    const prefix = Buffer.alloc(16); await fd.read(prefix, 0, 16, 0);
    if (prefix.readUInt32LE(0) !== 4 || prefix.readUInt32LE(12) > 64 * 1024 * 1024) throw new Error('Unsupported ASAR header');
    const bytes = Buffer.alloc(prefix.readUInt32LE(12)); await fd.read(bytes, 0, bytes.length, 16);
    const header = JSON.parse(bytes), start = 8 + prefix.readUInt32LE(4);
    const entries = new Map();
    function visit(node, prefix = '') { for (const [name, entry] of Object.entries(node.files || {})) {
      const path = prefix + name;
      if (entry.files) visit(entry, path + '/'); else entries.set(path, entry);
    } }
    visit(header);
    return { header, start, entries, async read(name) {
      const e = entries.get(name);
      if (!e || e.link || e.unpacked || !Number.isSafeInteger(e.size)) throw new Error('Expected packed ASAR entry: ' + name);
      const bytes = Buffer.alloc(e.size); const f = await open(file, 'r');
      try { await f.read(bytes, 0, bytes.length, start + Number(e.offset)); } finally { await f.close(); }
      return bytes;
    } };
  } finally { await fd.close(); }
}

export async function overlayArchive(input, output, changes) {
  const archive = await readArchive(input);
  let offset = (await stat(input)).size - archive.start;
  for (const [name, contents] of changes) {
    const parts = name.split('/'), leaf = parts.pop(); let node = archive.header;
    for (const part of parts) node = (node.files[part] ||= { files: {} });
    const old = node.files[leaf]; if (old?.unpacked || old?.link || old?.files) throw new Error('Unsupported overlay: ' + name);
    const blocks = []; for (let i = 0; i < contents.length; i += 4194304) blocks.push(sha(contents.subarray(i, i + 4194304)));
    node.files[leaf] = { size: contents.length, offset: String(offset), integrity: {
      algorithm: 'SHA256', hash: sha(contents), blockSize: 4194304, blocks } }; offset += contents.length;
  }
  const json = Buffer.from(JSON.stringify(archive.header));
  const header = Buffer.alloc(8 + Math.ceil(json.length / 4) * 4);
  header.writeUInt32LE(header.length - 4, 0); header.writeUInt32LE(json.length, 4); json.copy(header, 8);
  const size = Buffer.alloc(8); size.writeUInt32LE(4, 0); size.writeUInt32LE(header.length, 4);
  await pipeline(Readable.from((async function* () { yield size; yield header;
    yield* createReadStream(input, { start: archive.start }); yield* changes.values(); })()), createWriteStream(output, { flags: 'wx' }));
  const verify = await readArchive(output);
  for (const [name, contents] of changes) if (!(await verify.read(name)).equals(contents)) throw new Error('Overlay verification failed: ' + name);
}

export async function buildPreview(source, output) {
  source = resolve(source); output = resolve(output);
  if (output === source || output.startsWith(source + '\\') || source.startsWith(output + '\\')) throw new Error('Preview directory must be independent');
  await mkdir(output, { recursive: false }); // Never overwrite an existing preview or user data.
  const excluded = [], copied = [], critical = ['Somnus.exe', 'resources/app.asar', 'resources/somnus/backend.cjs'];
  const before = Object.fromEntries(await Promise.all(critical.map(async n => [n, await hashFile(join(source, n))])));
  async function copy(src, dst, prefix = '') {
    // Every directory is checked with lstat before descent. A bounded job queue
    // avoids serialized filesystem virtualization cost and unbounded recursion.
    const queue = [{src,dst,prefix}]; let cursor=0,active=0,failed=false;
    await new Promise((done,reject)=>{
      const pump=()=>{
        if(failed)return;
        while(active<32 && cursor<queue.length){
          const job=queue[cursor++];active++;
          void (async()=>{
            const info=await lstat(job.src);
            if(info.isSymbolicLink())throw new Error('No linked runtime content: '+job.prefix);
            if(forbiddenFile(job.prefix)){excluded.push(job.prefix);return;}
            if(info.isDirectory()){
              await mkdir(job.dst,{recursive:true});
              for(const n of (await readdir(job.src)).sort())queue.push({src:join(job.src,n),dst:join(job.dst,n),prefix:job.prefix?job.prefix+'/'+n:n});
            }else if(info.isFile()){
              await mkdir(dirname(job.dst),{recursive:true});await copyFile(job.src,job.dst);
              copied.push(relative(output,job.dst).replaceAll('\\','/'));
              if(copied.length%1000===0)console.log('Preview copy:',copied.length,'files;',job.prefix);
            }
          })().then(()=>{active--;if(active===0 && cursor===queue.length)done();else pump();},error=>{failed=true;reject(error);});
        }
      };pump();
    });
  }
  const shell = ['chrome_100_percent.pak','chrome_200_percent.pak','d3dcompiler_47.dll','dxcompiler.dll','dxil.dll','ffmpeg.dll','icudtl.dat','LICENSE.electron.txt','LICENSES.chromium.html','locales','resources.pak','snapshot_blob.bin','v8_context_snapshot.bin','version','vk_swiftshader.dll','vk_swiftshader_icd.json','vulkan-1.dll'];
  for (const n of shell) await copy(join(source,n),join(output,n),n);
  await copy(join(source,'Somnus.exe'),join(output,'SomnusPreview.exe'),'Somnus.exe');
  const resources = join(output,'resources'); await mkdir(resources,{recursive:true});
  for (const n of ['icon.png','somnus.ico','tray.ico']) await copy(join(source,'resources',n),join(resources,n),n);
  // Frozen service: only executable and runtime library payload, never adjacent .env/DB/build records.
  await copy(join(source,'resources/backend/SomnusBackend.exe'),join(resources,'backend/SomnusBackend.exe'),'backend/SomnusBackend.exe');
  const internal = join(source,'resources/backend/_internal');
  for (const n of (await readdir(internal)).sort()) {
    if (n === 'data') { excluded.push('backend/_internal/data/'); continue; }
    await copy(join(internal,n),join(resources,'backend/_internal',n),'backend/_internal/'+n);
  }
  // These are managed language runtimes, not a user's CLI installations or agents.
  for (const n of ['bin','primary-runtime/runtime.json','primary-runtime/dependencies/node','primary-runtime/dependencies/pnpm','primary-runtime/dependencies/python'])
    await copy(join(source,'resources/runtime',n),join(resources,'runtime',n),'runtime/'+n);
  await mkdir(join(resources,'shared-documents'));
  for (const n of PREVIEW_BUNDLES) {
    const bundle = join(source,'resources/bundles',n);
    const pkg = JSON.parse(await readFile(join(bundle,'package.json'),'utf8'));
    if (pkg.exports?.['.'] !== './index.js' || pkg.exports?.['./client'] !== './dist/client.js' ||
        pkg.exports?.['./icon'] !== './icon.svg' || pkg.dsh?.bundle?.patch !== './cordis.patch.yml') throw new Error('Unexpected plugin runtime contract: '+n);
    for (const file of previewBundleEntries(n))
      await copy(join(bundle,file),join(resources,'bundles',n,file),'bundles/'+n+'/'+file);
  }
  const support = join(source,'resources/somnus');
  for (const e of await readdir(support,{withFileTypes:true})) {
    if (e.isFile() && /\.(?:cjs|mjs)$/.test(e.name) && !/\.test\./.test(e.name)) await copy(join(support,e.name),join(resources,'somnus',e.name),'somnus/'+e.name);
  }
  // PTY is the only support native package; other unpacked native files follow ASAR records.
  for (const n of ['node_modules/node-pty','dsh-oar']) {
    try { await copy(join(support,n),join(resources,'somnus',n),'somnus/'+n); } catch(e) { if(e.code!=='ENOENT')throw e; }
  }
  const backend = join(resources,'somnus/backend.cjs'); await writeFile(backend,previewBackend(await readFile(backend,'utf8')));
  const updater = join(resources,'somnus/acp-somnus-updater.cjs');
  await writeFile(updater,exact(await readFile(updater,'utf8'), "supported: process.platform === 'win32',", 'supported: false, // Local preview never checks or installs production updates.', 'updater disabled'));
  const input = join(source,'resources/app.asar'), archive = await readArchive(input), changes = new Map();
  const manifest = JSON.parse(await archive.read('package.json'));
  if (manifest.main !== 'lib/main.js' || manifest.dshDesktopAppId !== 'com.vvfly.somnusnext') throw new Error('Unexpected installed Somnus entry');
  const originalMain = manifest.main; manifest.main='lib/preview-entry.mjs'; manifest.name='somnus-next-preview'; manifest.productName=PREVIEW_NAME;
  manifest.dshDesktopAppId=PREVIEW_ID; manifest.dshDesktopUpdateChannel='preview'; delete manifest.publish;
  changes.set('package.json',Buffer.from(JSON.stringify(manifest,null,2)));
  changes.set('lib/product-profile.mjs',Buffer.from(`import { join } from 'node:path';\nexport const PRODUCT_APP_ID=${JSON.stringify(PREVIEW_ID)};\nexport function productProfile(appData) { return join(appData,'VVFLY','SomnusNext-Preview'); }\n`));
  changes.set('lib/standalone-main.mjs',Buffer.from(previewStandalone((await archive.read('lib/standalone-main.mjs')).toString())));
  changes.set('lib/release-preview-policy.mjs',await readFile(new URL('release-preview-policy.mjs',import.meta.url)));
  changes.set('lib/preview-entry.mjs',Buffer.from(`import { app } from 'electron';
import { join } from 'node:path';
import { mkdirSync,lstatSync } from 'node:fs';
import { previewEnvironment } from './release-preview-policy.mjs';
const profile=join(app.getPath('appData'),'VVFLY','SomnusNext-Preview');
for(const dir of [join(app.getPath('appData'),'VVFLY'),profile]){mkdirSync(dir,{recursive:true});if(lstatSync(dir).isSymbolicLink())throw new Error('Preview profile must not be linked');}
const clean=previewEnvironment(process.env,profile);
for(const key of Object.keys(process.env))delete process.env[key];
Object.assign(process.env,clean);
for(const dir of [clean.HOME,clean.APPDATA,clean.LOCALAPPDATA,clean.AI_AGENT_DATA_DIR])mkdirSync(dir,{recursive:true});
app.commandLine.removeSwitch('user-data-dir');app.commandLine.removeSwitch('profile-directory');
app.setPath('userData',profile);app.setPath('sessionData',profile);
app.setName('Somnus Preview');app.setAppUserModelId(${JSON.stringify(PREVIEW_ID)});
await import('./${originalMain.slice(4)}');
`));
  for (const [n,e] of archive.entries) {
    if (forbiddenFile(n) && !/\/(?:test|tests|examples?)\//.test(n)) throw new Error('Unexpected private-data name in ASAR: '+n);
    if (e.unpacked) await copy(join(input+'.unpacked',n),join(resources,'app.asar.unpacked',n),'asar-unpacked/'+n);
  }
  await overlayArchive(input,join(resources,'app.asar'),changes);
  const launcher='@echo off\r\nsetlocal\r\nset NODE_OPTIONS=\r\nset ELECTRON_RUN_AS_NODE=\r\nset ELECTRON_NO_ASAR=\r\nset ELECTRON_EXTRA_LAUNCH_ARGS=\r\ncd /d "%~dp0"\r\nstart "Somnus Preview" "%~dp0SomnusPreview.exe"\r\n';
  await writeFile(join(output,'启动 Somnus 预览版.cmd'),launcher);
  await writeFile(join(output,'Start-Somnus-Preview.cmd'),launcher);
  const after = Object.fromEntries(await Promise.all(critical.map(async n=>[n,await hashFile(join(source,n))])));
  if(JSON.stringify(before)!==JSON.stringify(after))throw new Error('Source runtime changed during build');
  const report={schema_version:1,name:PREVIEW_NAME,app_id:PREVIEW_ID,channel:'preview',automatic_updates:false,
    preview_source_sha256: { builder:await hashFile(fileURLToPath(import.meta.url)), policy:await hashFile(fileURLToPath(new URL('release-preview-policy.mjs',import.meta.url))) },
    source:'local installed runtime; not a clean CI/distribution build',source_hashes_before:before,source_hashes_after:after,
    profile:'%APPDATA%/VVFLY/SomnusNext-Preview',backend_port:0,bundles:PREVIEW_BUNDLES,
    omitted:['personal profiles/plugins/sessions/config','backend/.env','backend/_internal/data','shared-documents content','managed external agents','production update metadata','debug.log'],
    excluded_files:excluded,copied_files:copied.length,archive_sha256:await hashFile(join(resources,'app.asar'))};
  await writeFile(join(output,'PREVIEW-MANIFEST.json'),JSON.stringify(report,null,2));
  await writeFile(join(output,'FILES.txt'),[...copied,'resources/app.asar','Start-Somnus-Preview.cmd','启动 Somnus 预览版.cmd','PREVIEW-MANIFEST.json','PREVIEW-README.txt','FILES.txt','SHA256SUMS'].sort().join('\n')+'\n');
  const checked = ['SomnusPreview.exe','resources/app.asar','resources/backend/SomnusBackend.exe','resources/somnus/backend.cjs','resources/somnus/acp-somnus-updater.cjs','PREVIEW-MANIFEST.json'];
  await writeFile(join(output,'SHA256SUMS'),(await Promise.all(checked.map(async name=>(await hashFile(join(output,name)))+'  '+name))).join('\n')+'\n');
  await writeFile(join(output,'PREVIEW-README.txt'),'Somnus Preview - 独立本机预览\r\n启动: 启动 Somnus 预览版.cmd\r\n独立资料目录: %APPDATA%\\VVFLY\\SomnusNext-Preview\r\n首次空白，无真实DB/Provider密钥/个人插件/历史会话。请在预览内手动配置。\r\n预装插件: '+PREVIEW_BUNDLES.join(', ')+'\r\n正式自动更新已禁用；这不是CI清洁发布产物，请勿直接分发给同事。\r\n');
  return report;
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [source,output,...extra]=process.argv.slice(2);if(!source||!output||extra.length)throw new Error('Usage: node release-preview.mjs <installed app> <new independent directory>');
  console.log(JSON.stringify(await buildPreview(source,output),null,2));
}
