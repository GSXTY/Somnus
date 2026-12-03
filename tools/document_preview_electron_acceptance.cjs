const fs=require('node:fs/promises'),path=require('node:path');
const {spawn,execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {pathToFileURL}=require('node:url');
const {createRequire}=require('node:module');
const run=promisify(execFile);
(async()=>{
 const root=path.resolve(__dirname,'..');const stageArg=process.argv.indexOf('--stage');
 if(stageArg<0||!process.argv[stageArg+1])throw Error('Use --stage <fresh external synthetic fixture directory>');
 const fixture=path.resolve(process.argv[stageArg+1]);
 const evidenceArg=process.argv.indexOf('--evidence-dir');
 const evidenceRoot=evidenceArg>=0?path.resolve(process.argv[evidenceArg+1]):null;
 if(evidenceRoot&&evidenceRoot!==path.resolve(root,'storage/runtime-stage/docpreview1-evidence'))throw Error('Evidence target is outside the explicitly approved directory');
 if(fixture===root||fixture.startsWith(root+path.sep)){
  if(!process.argv.includes('--approved-workspace-runtime')||fixture!==path.resolve(root,'storage/runtime-stage/docsfx1'))throw Error('Only the explicitly approved bounded docsfx1 runtime exception is permitted');
 }
 const exists=await fs.stat(fixture).then(()=>true,()=>false);
 if(exists){
  if(!process.argv.includes('--resume-prepared'))throw Error('Fresh stage required');
  const previous=JSON.parse(await fs.readFile(path.join(fixture,'fixture-input.json'),'utf8'));
  if(!previous.syntheticOnly||previous.fixture!==fixture||previous.sourceRuntime!==path.join(root,'app'))throw Error('Unowned fixture stage');
  if(await fs.stat(path.join(fixture,'fixture-process.json')).then(()=>true,()=>false))throw Error('Cannot reuse a stage that already launched Electron');
 }else await fs.mkdir(fixture,{recursive:false});
 const metadata={syntheticOnly:true,sourceRuntime:path.join(root,'app'),fixture};await fs.writeFile(path.join(fixture,'fixture-input.json'),JSON.stringify(metadata,null,2));
 await run('python',[path.join(root,'tools/document_preview_fixtures.py'),fixture],{cwd:root,windowsHide:true,timeout:30000,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}});
 const source=path.join(root,'app');
 for(const entry of await fs.readdir(source,{withFileTypes:true}))if(entry.isFile()&&/\.(exe|dll|pak|dat|bin)$/i.test(entry.name)){
  if(entry.name.endsWith('.exe')&&entry.name!=='Somnus.exe')continue;
  await fs.copyFile(path.join(source,entry.name),path.join(fixture,entry.name==='Somnus.exe'?'Somnus-Documents-Fixture.exe':entry.name));
 }
 await fs.mkdir(path.join(fixture,'locales'),{recursive:true});await fs.copyFile(path.join(source,'locales/en-US.pak'),path.join(fixture,'locales/en-US.pak'));
 const appDir=path.join(fixture,'resources/app');await fs.mkdir(appDir,{recursive:true});
 await fs.writeFile(path.join(appDir,'package.json'),JSON.stringify({name:'somnus-synthetic-documents-fixture',version:'1.0.0',main:'main.cjs'}));
 await fs.copyFile(path.join(root,'tools/document_preview_electron_main.cjs'),path.join(appDir,'main.cjs'));
 const requireElectron=createRequire(path.join(root,'electron/package.json'));
 let asar;try{asar=requireElectron('@electron/asar');}catch{
  const store=path.join(root,'electron/node_modules/.pnpm'),candidates=(await fs.readdir(store)).filter(name=>name.startsWith('@electron+asar@'));
  if(candidates.length!==1)throw Error('Cannot select the installed ASAR packaging tool unambiguously');
  asar=require(path.join(store,candidates[0],'node_modules/@electron/asar'));
 }
 const archive=path.join(fixture,'resources/app.asar');
 await asar.createPackageFromFiles(appDir,archive,['package.json','main.cjs'].map(name=>path.join(appDir,name)));
 await fs.writeFile(path.join(fixture,'fixture-archive.json'),JSON.stringify({files:asar.listPackage(archive),packageMain:JSON.parse(asar.extractFile(archive,'package.json').toString()).main,mainSourceMatches:asar.extractFile(archive,'main.cjs').equals(await fs.readFile(path.join(appDir,'main.cjs')))},null,2));
 const helper=await import(pathToFileURL(path.join(root,'plugins-ui/somnus-documents/preview-build.mjs')).href);
 const esbuild=require(path.join(root,'page_design/frontend/node_modules/esbuild'));
 await esbuild.build({entryPoints:[path.join(root,'tools/document_preview_electron_renderer.ts')],outfile:path.join(fixture,'renderer.js'),absWorkingDir:root,bundle:true,write:true,format:'iife',platform:'browser',target:'es2022',plugins:[await helper.previewAssetsPlugin()],nodePaths:helper.previewNodePaths,logLevel:'warning'});
 const expected=JSON.parse(await fs.readFile(helper.previewResolve('pdfjs-dist/package.json'),'utf8')).version;
 const fixtures=JSON.parse(await fs.readFile(path.join(fixture,'fixtures.json'),'utf8'));
 const html='<!doctype html><meta charset="utf-8"><title>Synthetic document preview</title><style>body{margin:0;background:#edf2f5;font:15px sans-serif}header{padding:12px;background:white}#preview{padding:16px}canvas{display:block;background:white}</style><header>Synthetic document fixture — no user files</header><main id="preview"></main><script>window.__expectedPdfVersion='+JSON.stringify(expected)+';window.__documentFixtures='+JSON.stringify(fixtures)+';</script><script src="renderer.js"></script>';
 await fs.writeFile(path.join(fixture,'fixture.html'),html,'utf8');
 const env={PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,WINDIR:process.env.WINDIR,TEMP:fixture,TMP:fixture,SOMNUS_DOCUMENT_FIXTURE_DIR:fixture,ELECTRON_ENABLE_LOGGING:'1',ELECTRON_ENABLE_STACK_DUMPING:'1'};
 const child=spawn(path.join(fixture,'Somnus-Documents-Fixture.exe'),['--user-data-dir='+path.join(fixture,'profile'),'--enable-logging=stderr'],{cwd:fixture,windowsHide:true,env,stdio:['ignore','pipe','pipe']});
 let output='';child.stdout.on('data',bytes=>{output+=bytes.toString();});child.stderr.on('data',bytes=>{output+=bytes.toString();});
 await fs.writeFile(path.join(fixture,'fixture-process.json'),JSON.stringify({pid:child.pid,owned:true,visible:false},null,2));
 let timer;
 const deadline=new Promise((resolve,reject)=>{timer=setTimeout(async()=>{
  try{if(child.exitCode===null&&child.pid)await run('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,timeout:5000});}catch{}
  reject(Error('Owned Electron fixture timed out; see fixture-process.json/log'));
 },70000);});
 const done=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);});
 let status;try{status=await Promise.race([done,deadline]);}finally{clearTimeout(timer);await fs.writeFile(path.join(fixture,'electron.log'),output);}
 await fs.writeFile(path.join(fixture,'process-close.json'),JSON.stringify({exitCode:status,signal:child.signalCode,mainStarted:await fs.stat(path.join(fixture,'main-started.txt')).then(()=>true,()=>false)},null,2));
 const report=await fs.readFile(path.join(fixture,'document-preview-report.json'),'utf8').then(JSON.parse).catch(()=>null);
 let evidence=null;
 if(evidenceRoot){
  evidence=path.join(evidenceRoot,'run-'+Date.now());await fs.mkdir(evidence,{recursive:true});
  const names=['document-preview-report.json','docx.png','pdf-page-1.png','pdf-page-2.png','pdf-zoom.png','pdf-canvas-1.png','pdf-canvas-2.png','pdf-reference-1.png','pdf-reference-2.png','fixture-metadata.json','fixture-process.json','fixture-archive.json','process-close.json','main-started.txt'];
  const manifest=[];const crypto=require('node:crypto');
  for(const name of names){const source=path.join(fixture,name);const info=await fs.stat(source).catch(()=>null);if(!info?.isFile())continue;if(info.size>4*1024*1024)throw Error('Evidence exceeded the small-file limit');await fs.copyFile(source,path.join(evidence,name));manifest.push({name,size:info.size,sha256:crypto.createHash('sha256').update(await fs.readFile(source)).digest('hex')});}
  await fs.writeFile(path.join(evidence,'electron-log.txt'),output.slice(-131072));
  await fs.writeFile(path.join(evidence,'evidence-manifest.json'),JSON.stringify({syntheticOnly:true,files:manifest,heavyRuntimeAndFontFixturesOmitted:true},null,2));
  console.log('EVIDENCE '+evidence);
 }
 if(status!==0||!report?.passed)throw Error('Actual Electron rendering failed (exit '+status+'): '+(report?.error||output.slice(-1800).trim()||'No renderer/main report'));
 console.log(JSON.stringify({fixture,evidence,report:path.join(fixture,'document-preview-report.json'),passed:true,electron:report.electronVersion,screenshots:report.screenshots,workers:report.workers}));
})().catch(error=>{console.error(error.stack||error);process.exitCode=1;});
