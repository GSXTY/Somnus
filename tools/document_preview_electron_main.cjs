const {app,BrowserWindow,session}=require('electron');
const fs=require('node:fs'),fsp=require('node:fs/promises'),path=require('node:path');
const {fileURLToPath}=require('node:url');
const fixture=process.env.SOMNUS_DOCUMENT_FIXTURE_DIR;
if(!fixture)throw Error('Missing isolated fixture directory');
fs.writeFileSync(path.join(fixture,'main-started.txt'),'Own synthetic main loaded');
for(const name of ['profile','session','logs','crashes'])fs.mkdirSync(path.join(fixture,name),{recursive:true});
app.setName('Somnus Synthetic Document Fixture');
app.setAppUserModelId('com.vvfly.somnusnext.synthetic-documents');
app.setPath('userData',path.join(fixture,'profile'));app.setPath('sessionData',path.join(fixture,'session'));app.setPath('logs',path.join(fixture,'logs'));app.setPath('crashDumps',path.join(fixture,'crashes'));
app.disableHardwareAcceleration();app.on('window-all-closed',()=>{});
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
(async()=>{let window;const report={passed:false,realElectron:true,syntheticOnly:true,offscreen:true,externalRequests:[],console:[],screenshots:[],electronVersion:process.versions.electron};try{
 await app.whenReady();const partition='synthetic-documents-'+Date.now();const isolated=session.fromPartition(partition,{cache:false});
 isolated.webRequest.onBeforeRequest({urls:['<all_urls>']},(details,callback)=>{
  let allowed=/^(blob:|data:)/.test(details.url);
  if(details.url.startsWith('file:')){try{const file=path.resolve(fileURLToPath(details.url));allowed=file.startsWith(path.resolve(fixture)+path.sep);}catch{}}
  if(!allowed)report.externalRequests.push({url:details.url,type:details.resourceType});callback({cancel:!allowed});
 });
 window=new BrowserWindow({width:1100,height:820,show:false,webPreferences:{offscreen:true,contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false,partition}});
 window.webContents.on('console-message',(event,details)=>report.console.push({level:details?.level,message:details?.message||String(details)}));
 window.webContents.on('render-process-gone',(event,details)=>{report.rendererGone=details.reason;});
 window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 await window.loadFile(path.join(fixture,'fixture.html'));
 const deadline=Date.now()+60000;
 while(Date.now()<deadline){
  if(report.rendererGone)throw Error('Renderer exited: '+report.rendererGone);
  const state=await window.webContents.executeJavaScript('({capture:window.__documentCapture,result:window.__documentPreviewReport||null})');
  if(state.capture){if(!['docx','pdf-page-1','pdf-page-2','pdf-zoom'].includes(state.capture))throw Error('Unexpected capture label');const file=path.join(fixture,state.capture+'.png');await fsp.writeFile(file,(await window.webContents.capturePage()).toPNG());report.screenshots.push(file);await window.webContents.executeJavaScript('window.__documentCapture=null');}
  if(state.result){Object.assign(report,state.result);break;}
  await pause(80);
 }
 if(!report.realRenderer)throw Error('Renderer fixture timed out');
 for(const [field,name] of [['pdf1','pdf-canvas-1.png'],['pdf2','pdf-canvas-2.png']])if(report[field]){await fsp.writeFile(path.join(fixture,name),Buffer.from(report[field].split(',')[1],'base64'));delete report[field];}
 if(report.externalRequests.length)throw Error('Preview attempted external requests');
 if(report.console.some(item=>/fake worker/i.test(item.message)))throw Error('PDF fell back to fake worker');
 if(!report.passed)throw Error(report.error||'Renderer verification failed');
}catch(error){report.passed=false;report.error=String(error.stack||error);}finally{
 if(window&&!window.isDestroyed())window.destroy();await fsp.writeFile(path.join(fixture,'document-preview-report.json'),JSON.stringify(report,null,2));app.exit(report.passed?0:1);
}})();
