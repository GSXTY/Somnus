import { useSyncExternalStore } from 'react'
import { createTaskNotificationController } from './task-notification-controller.mjs'
import './task-notifications.css'

export function TaskNotificationSetting({ controller }: { controller:any }) {
  const state=useSyncExternalStore(controller.subscribe,controller.getSnapshot,controller.getSnapshot)
  return <div className="somnus-task-setting"><div><strong>Windows 任务通知</strong>
    <p>任务完成、失败或需要确认时，使用 Windows 系统通知提醒你。点击通知可打开关联会话。</p>
    {state.enabled&&state.nativeUnavailable&&<p role="status">Windows 通知暂不可用。请检查系统通知设置，待确认请求仍可在原会话中处理。</p>}
    {state.preferenceError&&<p role="alert">通知偏好暂时无法保存，本次设置仍然有效。</p>}</div>
    <input type="checkbox" role="switch" aria-label="Windows 任务通知" checked={state.enabled} onChange={event=>controller.setEnabled(event.target.checked)} />
  </div>
}

/** Windows notifications only. Original conversation owners continue to render approvals. */
export function registerTaskNotifications(ctx:any) {
  ctx.inject(['uiSession','uiWorkspace','sessions'],(scope:any)=>{
    scope.effect(()=>{
      const api=(window as any).somnusApi?.taskNotifications
      let storage:Storage|undefined
      try { storage=window.localStorage } catch { /* Report through the preference state. */ }
      const controller=createTaskNotificationController({ storage,
        notify:(notice:any)=>api?.show(notice)??Promise.resolve('unsupported'), close:(id:string)=>{ void api?.close(id)?.catch(()=>{}) } })
      const openSession=async(id:string)=>{
        const list=scope.sessions.list.getSnapshot()
        if (list.phase==='ready'&&!list.byId[id]) throw new Error('Session unavailable')
        await scope.uiWorkspace.openSession(id)
      }
      let baseline=true
      const update=()=>{
        const list=scope.sessions.list.getSnapshot()
        controller.observeStatus(scope.uiSession.sessionStatus.getSnapshot(),{
          baseline,present:list.phase==='ready'?new Set(Object.keys(list.byId)):undefined })
        baseline=false
      }
      const turn=(event:Event)=>controller.observeTurn((event as CustomEvent).detail)
      window.addEventListener('somnus:live-task-turn',turn)
      const stopStatus=scope.uiSession.sessionStatus.subscribe(update)
      const stopList=scope.sessions.list.subscribe(update)
      const stopNative=api?.subscribe((event:any)=>{
        if(event.type==='failed'){controller.onNativeFailure(event.id);return}
        const item=controller.find(event.id)
        if (!item||event.type!=='activated') return
        void openSession(item.sessionId).then(()=>controller.markRead(item.key)).catch(()=>controller.failedNavigation(item.key))
      })
      const disposeSetting=scope.slots.inject('settings.general.item',()=>scope.slots.register({name:'settings.general.item',id:'somnus-task-notifications',order:55},
        ()=> <TaskNotificationSetting controller={controller} />))
      update()
      return ()=>{ window.removeEventListener('somnus:live-task-turn',turn);stopStatus();stopList();stopNative?.();disposeSetting();controller.dispose() }
    },'Somnus Windows task notifications')
  })
}
