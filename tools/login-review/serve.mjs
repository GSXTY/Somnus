import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
const artifact=resolve('docs/previews/somnus-login-review.html');
const server=http.createServer(async(request,response)=>{
  const path=new URL(request.url,'http://127.0.0.1').pathname;
  if(!['GET','HEAD'].includes(request.method)||!['/','/somnus-login-review.html'].includes(path)){
    response.writeHead(404,{'Content-Type':'text/plain;charset=utf-8'});response.end('Not found');return;
  }
  try{const body=await readFile(artifact);response.writeHead(200,{'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});response.end(request.method==='HEAD'?undefined:body);}
  catch{response.writeHead(503);response.end('Preview is being prepared');}
});
server.listen(0,'127.0.0.1',()=>console.log(JSON.stringify({url:`http://127.0.0.1:${server.address().port}/somnus-login-review.html`,pid:process.pid,localOnly:true,servesOnlySyntheticArtifact:true})));
