const COPY = { completed:'任务已完成', failed:'任务未能完成', cancelled:'任务已取消', blocked:'任务已停止，请查看会话',
  approval:'有任务需要你的授权', confirmation:'有任务需要你的确认' };
const ID=/^task-[1-9][0-9]{0,12}$/;
const SESSION=/^[A-Za-z0-9_-]{1,120}$/;

/** OS messages contain only product copy; no question, SQL, transcript, URL or secret crosses IPC. */
export function installTaskNotifications({ ipcMain, Notification, getWindow, getOrigin, requireLogin }) {
  const notices=new Map(),pending=new Map(),cancelled=new Set();let disposed=false,owner,releaseOwner=()=>{};
  const clear=()=>{
    for(const slot of pending.values())slot.cancelled=true;
    pending.clear();cancelled.clear();
    for(const notice of notices.values()){notice.removeAllListeners();try{notice.close()}catch{}}notices.clear();
  };
  const trusted=event=>{
    const window=getWindow(),frame=event.senderFrame;
    if(disposed||!window||window.isDestroyed()||event.sender!==window.webContents||!frame||frame.detached||frame!==window.webContents.mainFrame||
       URL.parse(frame.url||'')?.origin!==getOrigin())throw new Error('Task notifications require the owned application frame');
    if(owner!==window){
      releaseOwner();clear();owner=window;
      const navigate=(_event,_url,_inPlace,isMainFrame)=>{if(isMainFrame)clear()};
      window.once('closed',clear);window.webContents.on('did-start-navigation',navigate);
      releaseOwner=()=>{window.off('closed',clear);window.webContents.off('did-start-navigation',navigate)};
    }
    return window;
  };
  ipcMain.handle('somnus:task-notification:show',async(event,value)=>{
    const initialWindow=trusted(event);
    if(!value||typeof value!=='object'||Object.keys(value).some(key=>!['id','sessionId','kind'].includes(key))||
       typeof value.id!=='string'||typeof value.sessionId!=='string'||typeof value.kind!=='string'||
       !ID.test(value.id)||!SESSION.test(value.sessionId)||!Object.hasOwn(COPY,value.kind))throw new Error('Invalid task notification');
    if(cancelled.has(value.id))return 'cancelled';
    if(notices.has(value.id))return 'submitted';
    if(pending.has(value.id))return 'pending';
    if(notices.size+pending.size>=32)return 'failed';
    const slot={cancelled:false};pending.set(value.id,slot);
    let window;
    try{await requireLogin();window=trusted(event)}catch(error){if(pending.get(value.id)===slot)pending.delete(value.id);throw error}
    if(slot.cancelled||pending.get(value.id)!==slot||window!==initialWindow)return 'cancelled';
    pending.delete(value.id);
    if(!Notification.isSupported())return 'unsupported';
    if(notices.size>=32)return 'failed';
    try{
      const notice=new Notification({title:'Somnus',body:COPY[value.kind],silent:true});notices.set(value.id,notice);
      const release=()=>{notices.delete(value.id)};
      notice.once('close',release);notice.once('failed',()=>{release();if(!window.isDestroyed())window.webContents.send('somnus:task-notification:event',{type:'failed',id:value.id})});
      notice.once('click',()=>{
        release();
        try{trusted(event)}catch{return}
        void Promise.resolve(requireLogin()).then(()=>{
          if(trusted(event)!==window)return;
          if(window.isMinimized())window.restore();window.show();window.focus();
          window.webContents.send('somnus:task-notification:event',{type:'activated',id:value.id});
        }).catch(()=>{});
      });
      notice.show();return 'submitted';
    }catch{notices.delete(value.id);return 'failed'}
  });
  ipcMain.handle('somnus:task-notification:close',async(event,id)=>{
    trusted(event);if(typeof id!=='string'||!ID.test(id))throw new Error('Invalid task notification');
    const slot=pending.get(id);if(slot)slot.cancelled=true;pending.delete(id);
    cancelled.add(id);if(cancelled.size>512)cancelled.delete(cancelled.values().next().value);
    const notice=notices.get(id);notices.delete(id);if(notice){notice.removeAllListeners();notice.close()}
    await requireLogin();trusted(event);
  });
  const dispose=()=>{disposed=true;clear();releaseOwner();ipcMain.removeHandler('somnus:task-notification:show');ipcMain.removeHandler('somnus:task-notification:close')};
  dispose.clear=clear;
  return dispose;
}
