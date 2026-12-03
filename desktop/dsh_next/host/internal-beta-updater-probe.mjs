import {createInternalBetaUpdater,openReleaseStream} from './internal-beta-updater.mjs';
// Public metadata only. No profile, token, installer, cache directory or response body is read/written.
const request=(url,options={})=>openReleaseStream(url,{...options,deadline,totalTimeout:20000});
const deadline=Date.now()+20000;
const watchdog=setTimeout(()=>{console.log(JSON.stringify({phase:'error',code:'probe_timeout'}));process.exit(2);},20000);
try{
 const state=await createInternalBetaUpdater({currentVersion:'0.3.0-beta.10',request}).check();
 console.log(JSON.stringify({phase:state.phase,code:state.code??null,version:state.version??null}));
 process.exitCode=state.phase==='error'?1:0;
}finally{clearTimeout(watchdog);}
