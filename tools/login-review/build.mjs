import {createRequire} from 'node:module';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {dirname,join,resolve,relative} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const require=createRequire(import.meta.url);
const esbuild=require(join(root,'page_design/frontend/node_modules/esbuild'));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const somnusVersion=JSON.parse(await readFile(join(root,'electron/package.json'),'utf8')).version;
const result=await esbuild.build({
  entryPoints:[join(root,'tools/login-review/ReviewApp.tsx')],absWorkingDir:root,
  bundle:true,write:false,metafile:true,format:'iife',platform:'browser',target:'es2020',
  jsx:'automatic',minify:true,legalComments:'none',define:{'process.env.NODE_ENV':'"production"','__SOMNUS_REVIEW_VERSION__':JSON.stringify(somnusVersion)},
  nodePaths:[join(root,'page_design/frontend/node_modules')],loader:{'.png':'dataurl','.svg':'dataurl','.jpg':'dataurl'},
  plugins:[{name:'isolated-review-adapters',setup(build){
    build.onResolve({filter:/nativeFetch\.mjs$/},()=>({path:'review-native-fetch',namespace:'review'}));
    build.onLoad({filter:/.*/,namespace:'review'},()=>({loader:'js',contents:'export const nativeFetch=(...args)=>globalThis.__somnusReviewFetch(...args);'}));
    build.onLoad({filter:/\.css$/},async args=>{
      const css=await readFile(args.path,'utf8'),id='review-style-'+sha(css).slice(0,12);
      return {loader:'js',contents:`const css=${JSON.stringify(css)};if(!document.getElementById(${JSON.stringify(id)})){const style=document.createElement('style');style.id=${JSON.stringify(id)};style.textContent=css;document.head.append(style);}export default css;`};
    });
  }}],logLevel:'warning',
});
if(result.outputFiles.length!==1)throw Error('Preview must have one inlined script and no external assets');
const inputs={};
for(const name of Object.keys(result.metafile.inputs)){
  if(name.startsWith('review:'))continue;
  if(name.replaceAll('\\','/').includes('node_modules/'))continue;
  const file=resolve(root,name);inputs[relative(root,file).replaceAll('\\','/')]=sha(await readFile(file));
}
inputs['tools/login-review/build.mjs']=sha(await readFile(fileURLToPath(import.meta.url)));
inputs['electron/package.json']=sha(await readFile(join(root,'electron/package.json')));
const dependencies={};
for(const name of ['react','react-dom','esbuild'])dependencies[name]=JSON.parse(await readFile(join(root,'page_design/frontend/node_modules',name,'package.json'),'utf8')).version;
const script=result.outputFiles[0].text.replace(/<\/script/gi,'<\\/script');
const html=`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'"><title>Somnus · 登录与任务提醒交互预览</title><style>body{margin:0;background:#f5f7f6}#preview-loading{padding:32px;font:15px sans-serif;color:#45614b}</style></head><body><div id="root"><p id="preview-loading">正在准备离线交互预览…</p></div><script>${script}</script></body></html>`;
const output=join(root,'docs/previews/somnus-login-review.html');await mkdir(dirname(output),{recursive:true});
await writeFile(output,html,'utf8');
await writeFile(join(dirname(output),'somnus-login-review.manifest.json'),JSON.stringify({
  artifact:'somnus-login-review.html',selfContained:true,networkAccess:false,realAuthentication:false,
  source_locked:process.argv.includes('--source-locked'),
  actualComponents:['LoginScreen','TaskNotificationSetting'],
  illustrativeAreas:['synthetic task event source and session destination'],
  somnusVersion,dependencies,
  bytes:Buffer.byteLength(html),sha256:sha(html),source_hashes:inputs,
},null,2)+'\n');
console.log(JSON.stringify({output,bytes:Buffer.byteLength(html),sha256:sha(html),inputs:Object.keys(inputs).length}));
