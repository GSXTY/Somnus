import {createRequire} from 'node:module';
import {readFile,readdir,writeFile} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const normal=join(root,'page_design/frontend/node_modules'),cache=join(root,'storage/document-preview-runtime-deps/node_modules');
const require=createRequire(import.meta.url);
export const previewNodePaths=[normal,cache];
export function previewResolve(name){for(const dir of previewNodePaths){try{return createRequire(join(dir,'package.json')).resolve(name);}catch{}}throw Error('Missing document preview dependency. Run pnpm install in page_design/frontend.');}
export async function previewAssetsPlugin(){
 const esbuild=require(join(normal,'esbuild'));
 const pdfRoot=dirname(previewResolve('pdfjs-dist/package.json'));
 const version=JSON.parse(await readFile(join(pdfRoot,'package.json'),'utf8')).version;
 const main=(await readFile(join(pdfRoot,'build/pdf.mjs'),'utf8')).replace(/^\/\/# sourceMappingURL=.*$/gm,'');
 const pdfWorker=(await readFile(join(pdfRoot,'build/pdf.worker.mjs'),'utf8')).replace(/^\/\/# sourceMappingURL=.*$/gm,'');
 const result=await esbuild.build({entryPoints:[join(root,'plugins-ui/somnus-documents/src/preview/docx-worker.mjs')],bundle:true,write:false,
  format:'iife',platform:'browser',target:'es2022',nodePaths:previewNodePaths,minify:true,legalComments:'none',logLevel:'warning'});
 const noNetwork="globalThis.fetch=()=>Promise.reject(new Error('Network disabled in document preview'));globalThis.XMLHttpRequest=undefined;globalThis.WebSocket=undefined;";
 const assets={};
 for(const [folder,kind,accept] of [['cmaps','cMapUrl',/\.bcmap$/],['standard_fonts','standardFontDataUrl',/\.(pfb|ttf)$/],['wasm','wasmUrl',/^(openjpeg|jbig2|qcms_bg)\.wasm$/]]){
  for(const name of await readdir(join(pdfRoot,folder)))if(accept.test(name))assets[kind+'/'+name]=(await readFile(join(pdfRoot,folder,name))).toString('base64');
 }
 return {name:'somnus-local-document-assets',setup(build){
  build.onResolve({filter:/^virtual:document-preview-assets$/},()=>({path:'document-preview-assets',namespace:'somnus'}));
  build.onLoad({filter:/.*/,namespace:'somnus'},()=>({loader:'js',contents:[
   'export const pdfMain='+JSON.stringify(main)+';',
   'export const pdfWorker='+JSON.stringify(noNetwork+'\n'+pdfWorker)+';',
   'export const docxWorker='+JSON.stringify(noNetwork+'\n'+result.outputFiles[0].text)+';',
   'export const pdfVersion='+JSON.stringify(version)+';',
   'export const assets='+JSON.stringify(assets)+';'
  ].join('\n')}));
 }};
}
export async function writePreviewNotices(destination){
 const names=['pdfjs-dist','mammoth','dompurify','fflate','@xmldom/xmldom','jszip','pako','underscore','lop','xmlbuilder',
  'duck','option','sprintf-js','argparse','base64-js','dingbat-to-unicode','bluebird','sax','util-deprecate','readable-stream','safe-buffer','string_decoder','core-util-is','inherits','isarray','lie','immediate','setimmediate','process-nextick-args'];
 const output=['Somnus documents preview: bundled third-party licenses.'];
 const seen=new Set();
 for(const name of names){
  let dir;try{dir=dirname(previewResolve(name+'/package.json'));}catch{try{dir=dirname(previewResolve(name));while(JSON.parse(await readFile(join(dir,'package.json'),'utf8').catch(()=>'{\"name\":\"\"}')).name!==name){const parent=dirname(dir);if(parent===dir)throw Error();dir=parent;}}catch{continue;}}
  if(seen.has(dir))continue;seen.add(dir);
  const pkg=JSON.parse(await readFile(join(dir,'package.json'),'utf8'));
  output.push('\n===== '+name+' '+pkg.version+' =====');
  if(name==='isarray')output.push(await readFile(join(dir,'README.md'),'utf8'));
  for(const folder of ['',...(name==='pdfjs-dist'?['cmaps','standard_fonts','wasm','iccs']:[])]){
   for(const file of await readdir(join(dir,folder)))if(/^(LICENSE|LICENCE|COPYING|NOTICE)/i.test(file)){
    try{output.push('\n--- '+join(folder,file)+' ---\n'+await readFile(join(dir,folder,file),'utf8'));}catch{}
   }
  }
 }
 await writeFile(destination,output.join('\n'),'utf8');
}
