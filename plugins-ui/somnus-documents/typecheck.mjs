import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {createRequire} from 'node:module';
const root=resolve(fileURLToPath(new URL('../../',import.meta.url)));
const folder=resolve(root,'storage/document-preview-typecheck');
await mkdir(folder,{recursive:true});
const config={compilerOptions:{target:'ES2022',lib:['ES2022','DOM','DOM.Iterable'],module:'ESNext',moduleResolution:'Bundler',jsx:'react-jsx',strict:true,noEmit:true,allowJs:true,checkJs:false,allowSyntheticDefaultImports:true,esModuleInterop:true,skipLibCheck:true,baseUrl:resolve(root,'page_design/frontend/node_modules'),typeRoots:[resolve(root,'page_design/frontend/node_modules/@types')],paths:{react:[resolve(root,'page_design/frontend/node_modules/@types/react/index.d.ts')],'react/jsx-runtime':[resolve(root,'page_design/frontend/node_modules/@types/react/jsx-runtime.d.ts')]}},
files:['src/entry.tsx','src/DocumentPreview.tsx','src/documentPreviewRenderer.ts','src/preview/assets.d.ts'].map(name=>resolve(root,'plugins-ui/somnus-documents',name))};
await writeFile(resolve(folder,'tsconfig.json'),JSON.stringify(config,null,2));
const require=createRequire(resolve(root,'page_design/frontend/package.json'));
const {spawnSync}=await import('node:child_process');
const result=spawnSync(process.execPath,[require.resolve('typescript/bin/tsc'),'--project',resolve(folder,'tsconfig.json'),'--pretty','false'],{cwd:root,encoding:'utf8'});
process.stdout.write(result.stdout||'');process.stderr.write(result.stderr||'');process.exitCode=result.status??1;
