import { replaceExact } from '../overlay.mjs';

export function patchLiveTaskEvents(source,file) {
  return replaceExact(source,'appendLive(entry){const event=entry.event;',
    'appendLive(entry){const event=entry.event;'+
    'if(event.type===`turn/start`||event.type===`turn/end`){try{globalThis.dispatchEvent(new CustomEvent(`somnus:live-task-turn`,{detail:{sessionId:String(this.sessionId),type:event.type,turn:event.data.turn,seq:Number(event.seq),reason:event.type===`turn/end`?event.data.reason?.kind:void 0}}))}catch{}}',file);
}

export function disableLegacyQuestionNotifications(source,file) {
  return replaceExact(source,'const desktop=typeof window===`undefined`?void 0:window.dshDesktop;',
    'const desktop=void 0;/* Somnus owns the shared task-notification preference and generic delivery. */',file);
}

export function disableSessionLogSettings(source,file) {
  return replaceExact(source,'function apply(ctx){const locale=`settings.sessionLog`;',
    'function apply(ctx){return;/* Somnus does not offer official-API session-log upload. */const locale=`settings.sessionLog`;',file);
}

export function patchSomnusVersion(source,version,file) {
  if(typeof version!=='string'||!/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(version))throw new Error('Invalid Somnus version');
  const pattern=/t\(`general\.currentVersion`,\{version:`[^`]+`\}\)/g;
  const matches=[...source.matchAll(pattern)];
  if(matches.length!==1)throw new Error(`${file}: expected one current-version renderer`);
  return replaceExact(source,matches[0][0],`t(\`general.currentVersion\`,{version:${JSON.stringify(version)}})`,file);
}
