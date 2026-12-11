/** Metadata-only diagnostics; never relaxes the independent staging gate. */
import {createHash} from 'node:crypto';
import {readFile,writeFile,mkdir,lstat} from 'node:fs/promises';
import {dirname,join,resolve,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readArchive} from '../desktop/dsh_next/release-preview.mjs';
import {inventory,lintText,lintPayloadText} from './build_beta_release.mjs';

const TEXT=/\.(?:cjs|mjs|js|json|ts|tsx|jsx|py|txt|md|ya?ml|html?|css|nsh)$/i;
async function packageVersion(name,read){
  const parts=name.split('/');let index=parts.lastIndexOf('node_modules');
  if(index<0)return null;
  const count=parts[index+1]?.startsWith('@')?3:2;
  try{
    const value=JSON.parse((await read([...parts.slice(0,index+count),'package.json'].join('/'))).toString()).version;
    return typeof value==='string'&&/^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][A-Za-z0-9.-]+)?$/.test(value)?value:null;
  }catch{return null}
}
export async function lintReport(source){
  const matches=[];let scanned=0;
  const check=async(name,bytes,scope,read)=>{
    scanned++;const codes=lintText(bytes.toString());if(!codes.length)return;
    matches.push({scope,path:name,sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,
      package_version:await packageVersion(name,read),codes,remaining_codes:lintPayloadText(name,bytes,scope)});
  };
  const archive=await readArchive(join(source,'resources/app.asar'));
  const external=new Set((await inventory(source)).files);
  for(const [name,entry] of archive.entries){
    if(isAbsolute(name)||name.includes('\\')||name.split('/').includes('..')||entry.link)throw new Error('Unsafe ASAR diagnostic path');
    if(entry.unpacked){external.add('resources/app.asar.unpacked/'+name);continue}
    if(!TEXT.test(name))continue;
    await check(name,await archive.read(name),'asar',name=>archive.read(name));
  }
  for(const name of external){
    if(!TEXT.test(name))continue;
    for(let path=join(source,name);;path=dirname(path)){
      if((await lstat(path)).isSymbolicLink())throw new Error('Linked diagnostic input');
      if(dirname(path)===path)break;
    }
    await check(name,await readFile(join(source,name)),'file',name=>readFile(join(source,name)));
  }
  return {schema_version:1,scanned,matches,unresolved:matches.filter(row=>row.remaining_codes.length).length};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [source,output]=process.argv.slice(2);
  if(!source||!output)throw new Error('Usage: beta_lint_report.mjs SOURCE OUTPUT');
  const report=await lintReport(resolve(source));await mkdir(dirname(resolve(output)),{recursive:true});
  await writeFile(output,JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({scanned:report.scanned,matches:report.matches.length,unresolved:report.unresolved}));
}
