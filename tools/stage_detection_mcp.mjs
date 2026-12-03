/** Stage only the detection MCP host bridge and CSV receipt preload changes over the installed archive. */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rewriteSomnusArchive } from '../desktop/dsh_next/stage-next.mjs';
import { patchDetectionCsvUploadPreload } from '../desktop/dsh_next/client/detection-csv-upload.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(join(root, 'electron/package.json'));
const asar = require('@electron/asar');
const original = join(root, 'app/resources/app.asar');
const stage = resolve(process.argv[2]);
const exact = (text, anchor, replacement) => {
  const parts = text.split(anchor);
  if (parts.length !== 2) throw new Error('Detection host adapter anchor missing or duplicated');
  return parts.join(replacement);
};
function patchHost(text) {
  if (text.includes('DSH_SOMNUS_DETECTION_ENDPOINT')) {
    if (!text.includes('somnus-detection-tools.mjs') || !text.includes('lease.detection?.version !== 1')) throw new Error('Unrecognized partial detection host patch');
    return text;
  }
  text = exact(text, '    if (DATA_ENTRY_IDS.has(mcpName(row.id)) ||', "    if (mcpName(row.id) === 'somnus-respiratory-detection' || DATA_ENTRY_IDS.has(mcpName(row.id)) ||");
  text = exact(text, "    const rows = [{ id: 'subagent', config: lease.subagents },", `    const detectionRows = [];
    if (lease.detection !== undefined) {
      if (lease.detection?.version !== 1 || !TOKEN.test(lease.detection.token ?? '') || credentials.has(lease.detection.token)) {
        throw new Error('Somnus returned an invalid detection capability');
      }
      env.DSH_SOMNUS_DETECTION_ENDPOINT = endpoint + '/detection';
      env.DSH_SOMNUS_DETECTION_TOKEN = lease.detection.token;
      detectionRows.push({ insert: [{ id: 'somnus-respiratory-detection',
        name: new URL('./somnus-detection-tools.mjs', import.meta.url).href }] });
    }
    const rows = [{ id: 'subagent', config: lease.subagents },`);
  return exact(text, '    if (importModelsFile) rows.push', '    rows.push(...detectionRows);\n    if (importModelsFile) rows.push');
}
const files = asar.listPackage(original).map(file => file.split(String.fromCharCode(92)).join('/').replace(/^[/]+/, ''));
const adapters = files.filter(file => file.endsWith('dsh-desktop-host/lib/somnus-host-adapter.mjs'));
if (adapters.length !== 1 || !files.includes('lib/preload-app.cjs') || !files.includes('lib/somnus-preload.cjs')) throw new Error('Installed Somnus archive entries are unrecognized');
const adapter = adapters[0];
const changes = new Map([
  [adapter, Buffer.from(patchHost(asar.extractFile(original, normalize(adapter)).toString('utf8')))],
  [dirname(adapter).split(String.fromCharCode(92)).join('/') + '/somnus-detection-tools.mjs', await readFile(join(root, 'electron/somnus-detection-tools.mjs'))],
]);
for (const preload of ['lib/preload-app.cjs', 'lib/somnus-preload.cjs']) changes.set(preload, Buffer.from(patchDetectionCsvUploadPreload(asar.extractFile(original, normalize(preload)).toString('utf8'))));
await mkdir(stage, { recursive: true });
const destination = join(stage, 'app.asar');
await rewriteSomnusArchive(original, destination, changes);
for (const [file, content] of changes) {
  if (!asar.extractFile(destination, normalize(file)).equals(content)) throw new Error('Staged detection ASAR content mismatch: ' + file);
}
// Verify all untouched entry metadata, including unpacked records, remains byte-for-byte equivalent.
const before = asar.getRawHeader(original), after = asar.getRawHeader(destination);
const flatten = (node, prefix = '', result = {}) => {
  for (const [name, entry] of Object.entries(node.files || {})) {
    const key = prefix ? prefix + '/' + name : name;
    if (entry.files) flatten(entry, key, result); else result[key] = entry;
  }
  return result;
};
const oldRecords = flatten(before.header), newRecords = flatten(after.header);
for (const [file, entry] of Object.entries(oldRecords)) {
  if (!changes.has(file) && JSON.stringify(entry) !== JSON.stringify(newRecords[file])) throw new Error('Untouched ASAR entry changed: ' + file);
}
async function regionHash(file, start, end) {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(file, { start, ...(end === undefined ? {} : { end }) })) digest.update(chunk);
  return digest.digest('hex');
}
const { stat } = await import('node:fs/promises');
const payloadLength = (await stat(original)).size - 8 - before.headerSize;
if (await regionHash(original, 8 + before.headerSize) !== await regionHash(destination, 8 + after.headerSize, 8 + after.headerSize + payloadLength - 1)) throw new Error('Original packed ASAR payload changed');
const support = join(stage, 'somnus'); await mkdir(support, { recursive: true });
await writeFile(join(support, 'dsh-next-host-adapter.mjs'), patchHost(await readFile(join(root, 'app/resources/somnus/dsh-next-host-adapter.mjs'), 'utf8')));
await writeFile(join(support, 'somnus-detection-tools.mjs'), await readFile(join(root, 'electron/somnus-detection-tools.mjs')));
const manifest = {
  original_asar_sha256: await regionHash(original, 0), staged_asar_sha256: await regionHash(destination, 0),
  preserved_entries: Object.keys(oldRecords).length - [...changes.keys()].filter(key => key in oldRecords).length,
  preserved_original_payload: true,
  entries: Object.fromEntries([...changes].map(([file, content]) => [file, createHash('sha256').update(content).digest('hex')])),
  support: Object.fromEntries(await Promise.all(['dsh-next-host-adapter.mjs', 'somnus-detection-tools.mjs'].map(async file => [file, createHash('sha256').update(await readFile(join(support, file))).digest('hex')]))),
};
await writeFile(join(stage, 'host-build-manifest.json'), JSON.stringify(manifest, null, 2));
console.log('DETECTION_HOST_STAGE_COMPLETE', JSON.stringify(manifest));
