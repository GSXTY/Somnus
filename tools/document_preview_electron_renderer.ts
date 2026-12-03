import {renderDocx,openPdf} from '../plugins-ui/somnus-documents/src/documentPreviewRenderer';
const win=window as any;
const report:any={passed:false,realRenderer:true,workers:[],workerMessages:0,workerErrors:[],captures:[]};
const pause=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
const bytes=(name:string)=>Uint8Array.from(atob(win.__documentFixtures[name]),c=>c.charCodeAt(0));
const requireCondition=(value:unknown,message:string)=>{if(!value)throw new Error(message);};
async function capture(name:string){win.__documentCapture=name;for(let i=0;i<100&&win.__documentCapture!==null;i++)await pause(50);requireCondition(win.__documentCapture===null,'Native screenshot handshake timed out');report.captures.push(name);}
const NativeWorker=window.Worker;const workerReads:Promise<void>[]=[];
class ObservedWorker extends NativeWorker {
  record:any;
  constructor(url:string|URL,options?:WorkerOptions){
    super(url,options);this.record={url:String(url),name:options?.name||'',type:options?.type||'classic',terminated:false,messages:0};report.workers.push(this.record);
    this.addEventListener('message',()=>{this.record.messages++;report.workerMessages++;});
    this.addEventListener('error',event=>report.workerErrors.push(String(event.message||'Worker error')));
    if(String(url).startsWith('blob:'))workerReads.push(fetch(String(url)).then(response=>response.text()).then(source=>{this.record.versionMatched=source.includes(win.__expectedPdfVersion);this.record.sourceVersion=(source.match(/pdfjsVersion\s*=\s*["']([^"']+)/)||[])[1]||null;}).catch(error=>{this.record.sourceReadError=String(error);}));
  }
  terminate(){this.record.terminated=true;return super.terminate();}
}
win.Worker=ObservedWorker;
(async()=>{let pdf:any,docx:any;try{
 const host=document.getElementById('preview')!;const docxAbort=new AbortController();
 docx=await renderDocx(host,bytes('synthetic.docx'),docxAbort.signal);
 const docxRoot=host.querySelector('.somnus-docx-isolated')?.shadowRoot||host.shadowRoot||host;
 requireCondition(docxRoot.textContent?.includes('DOCX fixture body'),'DOCX body missing');
 requireCondition(docxRoot.querySelectorAll('table').length===1,'DOCX table missing');
 requireCondition(docxRoot.querySelectorAll('tr').length===2&&docxRoot.querySelectorAll('td').length===4,'DOCX table structure incorrect');
 const image=docxRoot.querySelector('img')!;requireCondition(image,'DOCX embedded PNG missing');
 image.loading='eager';report.offscreenForcedImageEager=true;
 if(!image.complete)await new Promise<void>((resolve,reject)=>{image.onload=()=>resolve();image.onerror=()=>reject(new Error('Embedded PNG failed'));});
 requireCondition(image.naturalWidth===80&&image.naturalHeight===50,'DOCX PNG dimensions incorrect');
 report.docx={paragraph:true,tableRows:2,tableCells:4,imageWidth:image.naturalWidth,imageHeight:image.naturalHeight};
 await capture('docx');docx.dispose();docx=null;host.replaceChildren();report.docxClosed=host.childNodes.length===0;
 const canceled=new AbortController();canceled.abort();let canceledDocx=false;
 try{const handle=await renderDocx(host,bytes('synthetic.docx'),canceled.signal);canceledDocx=host.childNodes.length===0;handle.dispose();}catch{canceledDocx=true;}
 requireCondition(canceledDocx,'Aborted DOCX was not canceled');host.replaceChildren();report.docxCancel=true;
 let externalHandle:any;try{externalHandle=await renderDocx(host,bytes('synthetic-external.docx'),new AbortController().signal);report.externalWordRejected=false;}catch{report.externalWordRejected=true;}finally{externalHandle?.dispose();host.replaceChildren();}report.externalWordClosed=true;
 report.fontFacesBefore=document.fonts.size;
 pdf=await openPdf(bytes('synthetic.pdf'),new AbortController().signal);requireCondition(pdf.pageCount===2,'PDF page count incorrect');
 const canvas=document.createElement('canvas');host.append(canvas);
 await pdf.render(canvas,1,1,new AbortController().signal);report.pdf1=canvas.toDataURL('image/png');const first=[canvas.width,canvas.height];await capture('pdf-page-1');
 await pdf.render(canvas,2,1,new AbortController().signal);report.pdf2=canvas.toDataURL('image/png');requireCondition(report.pdf1!==report.pdf2,'PDF page navigation did not change content');await capture('pdf-page-2');
 await pdf.render(canvas,2,1.5,new AbortController().signal);requireCondition(canvas.width>=first[0]*1.4&&canvas.height>=first[1]*1.4,'PDF zoom did not resize canvas');report.zoom={before:first,after:[canvas.width,canvas.height]};await capture('pdf-zoom');
 const beforeCancel=canvas.toDataURL();const abort=new AbortController();const rendering=pdf.render(canvas,1,2,abort.signal);abort.abort();let renderCanceled=false;try{await rendering;}catch{renderCanceled=true;}
 requireCondition(renderCanceled||canvas.toDataURL()===beforeCancel,'Canceled PDF painted stale content');report.pdfCancel=true;
 pdf.dispose();pdf=null;host.replaceChildren();await pause(300);await Promise.all(workerReads);
 report.fontFacesAfterClose=document.fonts.size;
 requireCondition(report.fontFacesAfterClose<=report.fontFacesBefore,'PDF font faces survived close');
 requireCondition(report.workers.length>0,'No native PDF worker was created');requireCondition(report.workers.some((worker:any)=>worker.name.startsWith('Somnus-PDF-')&&worker.messages>=2),'Native PDF worker did not exchange real render messages');
 requireCondition(report.workerErrors.length===0,'Native worker failed');requireCondition(report.workers.every((worker:any)=>worker.terminated),'Worker survived close');
 requireCondition(report.workers.some((worker:any)=>worker.versionMatched),'Loaded worker version did not match PDF.js');report.pdfClosed=true;report.passed=true;
}catch(error){report.error=String((error as Error)?.stack||error);}finally{try{pdf?.dispose();docx?.dispose();}catch{}win.__documentPreviewReport=report;}})();
