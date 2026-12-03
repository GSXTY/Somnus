import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {previewNodePaths,previewResolve,previewAssetsPlugin} from './preview-build.mjs';
const require=createRequire(new URL('../../page_design/frontend/package.json',import.meta.url));
const esbuild=require('esbuild');
async function load(entry){
 const result=await esbuild.build({entryPoints:[fileURLToPath(new URL(entry,import.meta.url))],bundle:true,write:false,format:'cjs',platform:'browser',nodePaths:previewNodePaths,logLevel:'silent'});
 const module={exports:{}};new Function('module','exports',result.outputFiles[0].text)(module,module.exports);return module.exports;
}
const zip=await load('./src/preview/zipSafety.mjs'),word=await load('./src/preview/docx-worker.mjs');
const enc=new TextEncoder();
function files(body='<w:p><w:r><w:t>Local public document</w:t></w:r></w:p>'){
 return {'[Content_Types].xml':enc.encode('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
 '_rels/.rels':enc.encode('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
 'word/document.xml':enc.encode('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>'+body+'</w:body></w:document>')};
}
test('actual Mammoth converter renders local paragraph, semantic table and escaped hostile text',async()=>{
 const input=files('<w:p><w:r><w:t>Local title &lt;script&gt;alert(1)&lt;/script&gt;</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Table cell</w:t></w:r></w:p></w:tc></w:tr></w:tbl>');
 const result=await word.convertWord(zip.zipSync(input,{level:0}));
 assert.match(result.html,/<table>/);assert.match(result.html,/Table cell/);assert.ok(!result.html.includes('<script>'));
});
test('stream unzip verifies actual sizes even when central and local declared lengths are forged',()=>{
 const input=files();input['word/document.xml']=enc.encode('x'.repeat(4*1024*1024));
 const bytes=zip.zipSync(input,{level:9}),v=new DataView(bytes.buffer);
 for(let p=0;p<bytes.length-46;p++){
  if(v.getUint32(p,true)===0x02014b50){const n=v.getUint16(p+28,true);const name=new TextDecoder().decode(bytes.subarray(p+46,p+46+n));if(name==='word/document.xml')v.setUint32(p+24,1,true);}
 }
 assert.throws(()=>zip.boundedUnzip(bytes));
});
test('zip rejects macro/embedded/SVG paths, traversal, too many entries and XML entities or altChunk',async()=>{
 for(const name of ['word/vbaProject.bin','word/embeddings/object.bin','word/media/test.svg','../escape.xml']){
  const input=files();input[name]=enc.encode('unsafe');assert.throws(()=>zip.boundedUnzip(zip.zipSync(input,{level:0})));
 }
 const many=files();for(let i=0;i<513;i++)many['extras/'+i]=new Uint8Array();assert.throws(()=>zip.boundedUnzip(zip.zipSync(many,{level:0})));
 for(const body of ['<w:altChunk r:id="rId2"/>','<!DOCTYPE x [<!ENTITY y SYSTEM "file:///secret">]><w:p/>']){
  await assert.rejects(word.convertWord(zip.zipSync(files(body),{level:0})));
 }
});
test('external relationships are removed before renderer, never exposed as navigation or image source',async()=>{
 const input=files('<w:p><w:hyperlink r:id="rIdLink"><w:r><w:t>Link text</w:t></w:r></w:hyperlink></w:p>');
 input['word/_rels/document.xml.rels']=enc.encode('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdLink" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" TargetMode="External" Target="https://must-not-fetch.invalid/private"/></Relationships>');
 const result=await word.convertWord(zip.zipSync(input,{level:0}));
 assert.ok(result.html.includes('Link text'));assert.ok(!result.html.includes('must-not-fetch'));assert.ok(!result.html.includes('href='));
});
test('image safety rejects SVG, APNG animation and absurd dimensions',()=>{
 assert.throws(()=>zip.imageMime(enc.encode('<svg/>')));
 const png=new Uint8Array(64),v=new DataView(png.buffer);png.set([137,80,78,71,13,10,26,10]);v.setUint32(8,13);png.set(enc.encode('IHDR'),12);v.setUint32(16,1);v.setUint32(20,1);v.setUint32(33,0);png.set(enc.encode('acTL'),37);
 assert.throws(()=>zip.imageMime(png));
 v.setUint32(16,0x7fffffff);assert.throws(()=>zip.imageMime(png));
});
test('virtual assets bundle current matching PDF main/worker, local CJK maps/fonts and no quickjs runtime',async()=>{
 let loader;const plugin=await previewAssetsPlugin();plugin.setup({onResolve(){},onLoad(_filter,fn){loader=fn;}});
 const source=loader().contents;assert.ok(source.includes('6.5.438'));assert.ok(source.includes('UniGB-UCS2-H.bcmap'));assert.ok(source.includes('LiberationSans-Regular.ttf'));
 assert.ok(!source.includes('wasmUrl/quickjs'));assert.ok(source.includes('Network disabled in document preview'));
});
