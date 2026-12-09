/** Public desktop deployment resources must survive freezing and source assembly byte for byte. */
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT=fileURLToPath(new URL('../../',import.meta.url));
export const BUSINESS_DEFAULT_INPUTS=['server/business_defaults.py','server/business_connection.py','server/app.py',
  'server/remote_data.py','server/team_feedback.py','desktop/electron_backend.spec',
  'server/deployment/business-server.json','server/deployment/business-server-v1.pem'];
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');

export async function verifyFrozenBusinessDefaults(backend,{productRoot=ROOT}={}){
  const receipt=JSON.parse(await readFile(join(backend,'somnus-backend-build.json'),'utf8'));
  const expected={};
  for(const name of BUSINESS_DEFAULT_INPUTS){
    const bytes=await readFile(join(productRoot,name));expected[name]=digest(bytes);
    if(receipt.businessDefaultsHashes?.[name]!==expected[name])throw new Error('Backend business deployment source receipt differs: '+name);
    if(name.startsWith('server/deployment/')&&digest(await readFile(join(backend,'_internal',name)))!==expected[name])
      throw new Error('Frozen business deployment resource differs: '+name);
  }
  if(Object.keys(receipt.businessDefaultsHashes||{}).length!==BUSINESS_DEFAULT_INPUTS.length)
    throw new Error('Unexpected business deployment receipt inputs');
  return expected;
}
