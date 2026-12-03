import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
const require=createRequire(new URL('../../page_design/frontend/package.json',import.meta.url)),esbuild=createRequire(require.resolve('vite/package.json'))('esbuild'),React=require('react');
const built=await esbuild.build({entryPoints:[fileURLToPath(new URL('src/DocumentPreview.tsx',import.meta.url))],bundle:true,write:false,format:'cjs',platform:'node',packages:'external',jsx:'automatic',plugins:[{name:'controlled-renderer',setup(build){build.onResolve({filter:/documentPreviewRenderer$/},()=>({path:'renderer',namespace:'test'}));build.onLoad({filter:/.*/,namespace:'test'},()=>({contents:'export const renderDocx=(...args)=>globalThis.__previewRenderer.renderDocx(...args);export const openPdf=(...args)=>globalThis.__previewRenderer.openPdf(...args);',loader:'js'}));}}]});
function load(react=React){const m={exports:{}};new Function('module','exports','require',built.outputFiles[0].text)(m,m.exports,id=>id==='react'?react:require(id));return m.exports;}
function nodes(v){if(!v||typeof v!=='object')return[];return[v,...[v.props?.children].flat(30).flatMap(nodes)];}
function harness(name,props){const states=[],refs=[],effects=[];let si=0,ri=0,ei=0,pending=[],closed=0;const module=load({...React,useState(initial){const i=si++;if(!(i in states))states[i]=initial;return[states[i],v=>states[i]=typeof v==='function'?v(states[i]):v];},useRef(initial){return refs[ri++]||=({current:initial});},useEffect(fn,deps){const i=ei++,old=effects[i];if(!old||deps.some((v,j)=>v!==old.deps[j]))pending.push(()=>{old?.cleanup?.();effects[i]={deps,cleanup:fn()};});}});return{states,refs,get closed(){return closed},render(next){props={...props,...next};si=0;ri=0;ei=0;pending=[];const tree=module[name](props);for(const node of nodes(tree))if(node.ref&&node.ref.current===null)node.ref.current={showModal(){},close(){closed++},width:100,height:100};for(const run of pending)run();return tree;},close(){for(const e of effects)e?.cleanup?.();}};}
const settle=()=>new Promise(resolve=>setImmediate(resolve)),entry=name=>({name,path:name,kind:'file',size:10});
const file=(name,content)=>({name,mimeType:name.endsWith('.pdf')?'application/pdf':'application/vnd.openxmlformats-officedocument.wordprocessingml.document',size:content.length,dataBase64:btoa(content)});

test('explicit preview reads only selected authorized scope/path and discards old-file or closed reads',async()=>{
 const requests=[],bridge={readFile(scope,path){return new Promise(resolve=>requests.push({scope,path,resolve}));}};
 const h=harness('DocumentPreview',{scope:'private',entry:entry('one.docx'),bridge,onClose(){},onDownload(){}});
 let tree=h.render();assert.ok(nodes(tree).some(n=>n.props?.role==='status'));h.render({scope:'shared',entry:entry('two.pdf')});
 requests[0].resolve(file('one.docx','OLD'));await settle();assert.ok(!nodes(h.render()).some(n=>n.type?.name==='DocxView'));
 requests[1].resolve(file('two.pdf','PDF'));await settle();tree=h.render();const pdf=nodes(tree).find(n=>n.type?.name==='PdfView');assert.ok(pdf);assert.equal(new TextDecoder().decode(pdf.props.bytes),'PDF');
 assert.deepEqual(requests.map(r=>[r.scope,r.path]),[['private','one.docx'],['shared','two.pdf']]);h.close();assert.equal(h.closed,1);
 const late=harness('DocumentPreview',{scope:'private',entry:entry('late.docx'),bridge,onClose(){},onDownload(){}});late.render();late.close();requests[2].resolve(file('late.docx','LATE'));await settle();assert.equal(late.states[0],undefined);
});
test('read errors retain close/download and legacy doc/docm never reach a renderer or embedded plugin',async()=>{
 const ui=load();for(const name of ['old.doc','macro.docm'])assert.equal(ui.documentPreviewKind({name,mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}),'unsupported');
 let downloads=0,closes=0;const h=harness('DocumentPreview',{scope:'private',entry:entry('broken.pdf'),bridge:{async readFile(){throw Error('本机读取失败')}},onClose(){closes++},onDownload(){downloads++}});h.render();await settle();const tree=h.render();assert.ok(nodes(tree).some(n=>n.props?.role==='alert'));
 const buttons=nodes(tree).filter(n=>n.type==='button');buttons.find(n=>n.props.children==='下载').props.onClick();buttons.find(n=>n.props.children==='关闭').props.onClick();assert.equal(downloads,1);assert.equal(closes,1);assert.ok(!nodes(tree).some(n=>['iframe','object','embed'].includes(n.type)));h.close();
});
test('DOCX cancellation disposes late parser handles and stale errors never replace the next document',async t=>{
 const old=globalThis.__previewRenderer;t.after(()=>globalThis.__previewRenderer=old);let resolve,signal,disposed=0;
 globalThis.__previewRenderer={renderDocx(_container,_bytes,abort){signal=abort;return new Promise(r=>resolve=r)}};
 const h=harness('DocxView',{bytes:new Uint8Array([1])});h.render();h.close();assert.equal(signal.aborted,true);resolve({dispose(){disposed++}});await settle();assert.equal(disposed,1);
});
test('image previews revoke their local object URL when closed',()=>{
 const create=URL.createObjectURL,revoke=URL.revokeObjectURL,revoked=[];URL.createObjectURL=()=> 'blob:preview-test';URL.revokeObjectURL=value=>revoked.push(value);
 try{const h=harness('ImageView',{file:{name:'synthetic.png',mimeType:'image/png'},bytes:new Uint8Array([1,2,3])});h.render();assert.ok(nodes(h.render()).some(n=>n.type==='img'&&n.props.src==='blob:preview-test'));h.close();assert.deepEqual(revoked,['blob:preview-test']);}finally{URL.createObjectURL=create;URL.revokeObjectURL=revoke;}
});
test('PDF canvas changes page and scale, cancels previous paint and disposes document resources on close',async t=>{
 const old=globalThis.__previewRenderer;t.after(()=>globalThis.__previewRenderer=old);const calls=[];let disposed=0;
 globalThis.__previewRenderer={async openPdf(){return{pageCount:3,render(canvas,page,scale,signal){calls.push({canvas,page,scale,signal});return Promise.resolve()},dispose(){disposed++}}}};
 const h=harness('PdfView',{bytes:new Uint8Array([1]),name:'synthetic.pdf'});h.render();await settle();let tree=h.render();await settle();assert.equal(calls[0].page,1);assert.equal(calls[0].scale,1);
 nodes(tree).find(n=>n.type==='button'&&n.props.children==='下一页').props.onClick();tree=h.render();await settle();assert.equal(calls[0].signal.aborted,true);assert.equal(calls[1].page,2);
 nodes(tree).find(n=>n.type==='select').props.onChange({target:{value:'1.5'}});h.render();await settle();assert.equal(calls[1].signal.aborted,true);assert.equal(calls[2].scale,1.5);
 h.close();assert.equal(calls[2].signal.aborted,true);assert.equal(disposed,1);assert.equal(calls[2].canvas.width,0);
 let resolve;globalThis.__previewRenderer={openPdf:()=>new Promise(r=>resolve=r)};const late=harness('PdfView',{bytes:new Uint8Array([2]),name:'late.pdf'});late.render();late.close();resolve({pageCount:1,render(){},dispose(){disposed++}});await settle();assert.equal(disposed,2);
});
test('preview dialog sizing gives its body actual bounded scrolling instead of relying on browser PDF objects',async()=>{
 const css=await readFile(new URL('src/native-documents.css',import.meta.url),'utf8');assert.match(css,/\.sd-dialog\.sd-document-preview\{[^}]*max-height:90vh;[^}]*overflow:hidden/);assert.match(css,/\.sd-document-preview-body\{[^}]*min-height:0;[^}]*overflow:auto/);
 const source=await readFile(new URL('src/NativeDocumentLibrary.tsx',import.meta.url),'utf8');assert.ok(source.includes('setPreview({scope,entry})'));assert.ok(source.includes('bridge.openFile(preview.scope, preview.entry.path)'));assert.ok(!source.includes('<object'));
});
