import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const esbuild = require('../../../page_design/frontend/node_modules/esbuild')
const built = await esbuild.build({entryPoints:[new URL('./src/detectorRun.ts',import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1')],bundle:true,write:false,platform:'node',format:'cjs',external:['react']})
const module={exports:{}}
new Function('require','module','exports',built.outputFiles[0].text)(name=>name==='react'?{useSyncExternalStore:(_subscribe,read)=>read()}:require(name),module,module.exports)
const api=module.exports
const ref='view_'+'a'.repeat(64)
const report={reviewed_events:[{candidate_id:'R1',start_s:1,end_s:12}],decision_evidence:[{published_candidate_id:'R1'}]}
const calls=[]
globalThis.window={setTimeout,clearTimeout,somnusApi:{async request(path,init){calls.push({path,init});const value=path.endsWith('/csv')?'time,flow\n0,1\n':path.endsWith('/analysis')?report:path.endsWith('/tasks')?{items:[{report_ref:ref,name:'synthetic.csv'}]}:{report_ref:ref,name:'synthetic.csv',status:'done',mode:'light'};return{status:200,body:new TextEncoder().encode(typeof value==='string'?value:JSON.stringify(value)).buffer}}}}
test('existing completed task loads original CSV/report and mounts without starting or uploading',async()=>{
 const loaded=await api.loadWorkspaceTask(ref)
 assert.equal(await loaded.file.text(),'time,flow\n0,1\n')
 api.attachWorkspaceTask(loaded.file,loaded.task,loaded.analysis)
 const state=api.useDetectorRun(loaded.file)
 assert.deepEqual(state.analysis,report);assert.equal(state.reportRef,ref)
 await state.start('deep')
 assert.equal(calls.length,3);assert.ok(calls.every(call=>!call.init?.method||call.init.method==='GET'))
 assert.ok(calls.every(call=>call.path.includes(ref)))
})
test('running task polls its same report reference without invoking detector start',async()=>{
 calls.length=0
 const file=new File(['time,flow\n0,1\n'],'running.csv')
 api.attachWorkspaceTask(file,{report_ref:ref,name:file.name,mode:'light',status:'running'})
 for(let i=0;i<8;i++)await Promise.resolve()
 const state=api.useDetectorRun(file)
 assert.deepEqual(state.analysis,report);assert.equal(state.running,false)
 assert.deepEqual(calls.map(call=>call.path),['/api/assistant/detection-workspace/tasks/'+ref,'/api/assistant/detection-workspace/tasks/'+ref+'/analysis'])
})
test('arbitrary run ids/paths are not accepted as workspace references',async()=>{
 const before=calls.length
 await assert.rejects(api.loadWorkspaceTask('20261202-100000-abcdef'))
 await assert.rejects(api.loadWorkspaceTask('C:/private.csv'))
 assert.equal(calls.length,before)
})
