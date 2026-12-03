import { useEffect, useState } from 'react';
import { loginRequest, reconnectionNotice, type LoginGate } from '../../../page_design/frontend/src/login/loginApi';
export function NativeAccountReconnection(){
  const [state,setState]=useState<LoginGate>();
  useEffect(()=>{
    const control=new AbortController();let pending=false;
    const check=async()=>{if(pending)return;pending=true;try{const gate=await loginRequest<LoginGate>('/api/desktop-login/status',undefined,control.signal);if(!control.signal.aborted)setState(gate);}catch{if(!control.signal.aborted)setState(undefined);}finally{pending=false;}};
    void check();const timer=window.setInterval(()=>void check(),3000);return()=>{clearInterval(timer);control.abort();};
  },[]);
  const message=reconnectionNotice(state);
  return message?<div role="status" aria-live="polite" style={{position:'fixed',top:48,right:20,zIndex:10000,maxWidth:'calc(100vw - 40px)',padding:'9px 14px',border:'1px solid #d9dfc5',borderRadius:8,background:'#fafcf1',color:'#6a7956',boxShadow:'0 3px 15px #263b2f10',fontSize:14,lineHeight:1.6,pointerEvents:'none'}}>{message}<small style={{display:'block',fontSize:13}}>在线验证尚未恢复，后台会自动重试。</small></div>:null;
}
export function registerNativeAccountReconnection(ctx:{slots:{inject(name:string,setup:()=>()=>void):()=>void;register(options:Record<string,unknown>,component:typeof NativeAccountReconnection):()=>void}}){
  return ctx.slots.inject('shell.overlay',()=>ctx.slots.register({name:'shell.overlay',id:'somnus-account-reconnecting',order:900},NativeAccountReconnection));
}
