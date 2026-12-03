import { useEffect, useRef, useState } from 'react';
import { categoryLabels, FeedbackError, feedbackApi, feedbackErrorMessage, type Assignee, type Category, type NewIssue, type Priority } from './feedbackApi';
import { feedbackIntentId, IMAGE_LIMIT, newUploadAttempt, submitWithImages, validateScreenshot, type DraftImage, type UploadAttempt } from './feedbackImages';
import { previewFeedbackFile, type ImportedFeedback } from './feedbackImport';
import {FeedbackAiDraft} from './FeedbackAiDraft';
type Fields = Omit<NewIssue,'client_id'>;
type Session = { owner: string; fields: Fields; images: DraftImage[]; attempt: UploadAttempt; snapshot?: Fields; reviewed: boolean; editableRejection?: boolean; withdrawnBlocked?: boolean };
let retained: Session|undefined;
function release(session: Session) { for(const image of session.images)URL.revokeObjectURL(image.url); }
function obtain(owner: string) {
  if(retained?.owner!==owner) { if(retained)release(retained);retained=undefined; }
  return retained ||= {owner,fields:{title:'',summary:'',category:'other',product:'',source:'manual',raw_text:'',priority:'P2',assignee_id:null},images:[],attempt:newUploadAttempt(),reviewed:false};
}
export function FeedbackComposer({owner,people,onClose,onDone}:{owner:string;people:Assignee[];onClose():void;onDone(id:string):Promise<void>}) {
  const [session]=useState(()=>obtain(owner));const [,redraw]=useState(0);const [busy,setBusy]=useState(false),[error,setError]=useState(''),[drag,setDrag]=useState(false),[zoom,setZoom]=useState<DraftImage>(),[textPreview,setTextPreview]=useState<ImportedFeedback>(),[editableRejection,setEditableRejection]=useState(session.editableRejection===true);
  const input=useRef<HTMLInputElement>(null),textInput=useRef<HTMLInputElement>(null),alive=useRef(true),queue=useRef(Promise.resolve()),submitting=useRef(false);
  const revision=useRef(0);
  const refresh=()=>{revision.current++;if(alive.current)redraw(value=>value+1);};
  const locked=Boolean(session.snapshot);const draft=session.fields;
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  function field<K extends keyof Fields>(key:K,value:Fields[K]){if(locked)return;session.fields={...session.fields,[key]:value};session.reviewed=false;refresh();}
  function add(files:File[]){
    queue.current=queue.current.catch(()=>{}).then(async()=>{
      for(const file of files){
        if(!alive.current||session.snapshot)return;
        if(session.images.length>=IMAGE_LIMIT){setError('最多添加10张截图，请先移除部分图片。');break;}
        try{
          await validateScreenshot(file);if(!alive.current||session.snapshot)return;
          const url=URL.createObjectURL(file),image=new Image();
          const valid=await new Promise<boolean>(resolve=>{image.onload=()=>resolve(image.naturalWidth>0&&image.naturalHeight>0&&image.naturalWidth<=8192&&image.naturalHeight<=8192&&image.naturalWidth*image.naturalHeight<=12000000);image.onerror=()=>resolve(false);image.src=url;});
          if(!alive.current||session.snapshot||!valid){URL.revokeObjectURL(url);if(!valid&&alive.current)setError('无法解码所选图片，请选择有效截图。');continue;}
          session.images.push({id:feedbackIntentId(),file,url});setError('');refresh();
        }catch(failure){if(alive.current)setError(feedbackErrorMessage(failure));}
      }
    });
  }
  const addRef=useRef(add);addRef.current=add;
  useEffect(()=>{
    const paste=(event:ClipboardEvent)=>{
      if(session.snapshot||submitting.current)return;
      const files=Array.from(event.clipboardData?.items||[]).filter(item=>item.kind==='file'&&item.type.startsWith('image/')).map(item=>item.getAsFile()).filter((file):file is File=>Boolean(file));
      if(files.length){event.preventDefault();addRef.current(files);}
    };
    document.addEventListener('paste',paste);return()=>document.removeEventListener('paste',paste);
  },[session]);
  function remove(index:number){if(locked)return;URL.revokeObjectURL(session.images[index].url);session.images.splice(index,1);refresh();}
  function move(index:number,delta:number){if(locked)return;const next=index+delta;if(next<0||next>=session.images.length)return;[session.images[index],session.images[next]]=[session.images[next],session.images[index]];refresh();}
  async function submit(){
    if(session.withdrawnBlocked){setError('反馈已撤回，请在问题列表恢复后检查状态，再继续同一草稿。');return;}
    if(submitting.current)return;submitting.current=true;setBusy(true);await queue.current;
    const reject=(message:string)=>{setError(message);setBusy(false);submitting.current=false;};
    if(!alive.current){submitting.current=false;return;}
    if(!session.snapshot){
      if(!draft.title.trim()||!draft.summary.trim()){reject('请填写问题标题与共享摘要。');return;}
      if(!session.reviewed){reject('请先审核公开内容并勾选确认。');return;}
      if(new TextEncoder().encode(draft.raw_text).length>256*1024){reject('私密原文超过256KiB，请缩短后提交。');return;}
      session.snapshot={...draft,title:draft.title.trim(),summary:draft.summary.trim()};
    }
    setBusy(true);setError('');refresh();
    try{
      const id=await submitWithImages(session.attempt,session.snapshot,session.images,{create:feedbackApi.create,upload:(id,image)=>feedbackApi.upload(id,image),active:()=>alive.current},refresh);
      if(!alive.current)return;
      try { await onDone(id);release(session);if(retained===session)retained=undefined; } catch { if(alive.current)setError('反馈和截图已保存，但页面刷新失败。请从问题列表查看 '+id+'，不要重复提交。'); }
    }catch(failure){if(alive.current){setError(feedbackErrorMessage(failure));if(failure instanceof FeedbackError&&failure.code==='issue_withdrawn')session.withdrawnBlocked=true;session.editableRejection=!session.attempt.issueId&&failure instanceof FeedbackError&&['invalid_request','forbidden','request_too_large'].includes(failure.code);setEditableRejection(session.editableRejection);}}
    finally{submitting.current=false;if(alive.current)setBusy(false);}
  }
  return <div className="fb-overlay" role="presentation"><button className="fb-backdrop" aria-label="收起新建反馈" onClick={onClose}/><section className="fb-drawer fb-drawer-large" role="dialog" aria-modal="true" aria-label="新增反馈列表">
    <header className="fb-drawer-head"><div><small>NEW FEEDBACK</small><h2>新增反馈列表</h2></div><button className="fb-close" aria-label="收起新建反馈" onClick={onClose}>×</button></header>
    <div className="fb-drawer-body">
      {error&&<p className="fb-error" role="alert">{error}</p>}
      {session.attempt.issueId&&<p className="fb-notice" role="status">反馈已保存，{session.images.length-session.attempt.uploadedIds.size} 张截图待确认上传。继续重试将使用同一反馈与截图编号，不会重复新建。</p>}
      {session.withdrawnBlocked&&<p className="fb-notice">反馈已撤回，上传已暂停。请先从已撤回列表恢复；<button className="fb-button" disabled={busy} onClick={async()=>{if(!session.attempt.issueId)return;try{const result=await feedbackApi.issue(session.attempt.issueId);if(!alive.current)return;session.withdrawnBlocked=result.issue.withdrawn===true;setError(session.withdrawnBlocked?'反馈仍已撤回，请先恢复。':'');refresh();}catch(failure){if(alive.current)setError(feedbackErrorMessage(failure));}}}>检查是否已恢复</button></p>}
      {locked&&!session.attempt.issueId&&<p className="fb-notice">已固定本次提交快照。若请求中断，重试仍使用原提交编号；请勿另起重复记录。</p>}
      {editableRejection&&<button className="fb-button" disabled={busy} onClick={()=>{session.snapshot=undefined;session.attempt=newUploadAttempt();session.reviewed=false;session.editableRejection=false;setEditableRejection(false);setError('');refresh();}}>修改已被明确拒绝的提交内容</button>}
      {locked&&<button className="fb-button" disabled={busy} onClick={()=>{if(!window.confirm('仅结束本机草稿；服务器已保存的反馈、已上传截图和可能在途的请求不会被撤销。请先在列表确认记录，避免重复提交。继续？'))return;release(session);if(retained===session)retained=undefined;onClose();}}>结束本次提交，保留已保存内容</button>}
      <div className={'fb-upload'+(drag?' is-over':'')} tabIndex={0} onDragOver={event=>{event.preventDefault();if(!locked)setDrag(true);}} onDragLeave={()=>setDrag(false)} onDrop={event=>{event.preventDefault();setDrag(false);if(!locked)add(Array.from(event.dataTransfer.files));}}>
        <span className="fb-upload-symbol" aria-hidden="true">▧</span><h3>粘贴截图，让问题更清楚</h3><p>按 <kbd>Ctrl + V</kbd> 粘贴截图，或将图片拖入此处</p>
        <button type="button" className="fb-button" disabled={busy||locked} onClick={()=>input.current?.click()}>＋ 选择图片</button><small>PNG / JPEG / WebP · 最多10张 · 每张≤5MiB · 提交前只在本机预览</small>
        <input ref={input} type="file" hidden multiple accept="image/png,image/jpeg,image/webp" aria-label="选择反馈截图" onChange={event=>{const files=Array.from(event.target.files||[]);event.target.value='';if(!locked)add(files);}}/>
      </div>
      {!!session.images.length&&<><p className="fb-muted">已添加 {session.images.length}/10 张 · 点击放大，上传将按当前顺序进行</p><div className="fb-thumbnails">{session.images.map((image,index)=><article key={image.id}><button className="fb-thumb-image" type="button" onClick={()=>setZoom(image)}><img src={image.url} alt={'第'+(index+1)+'张截图本机预览'}/></button><p title={image.file.name}>{index+1}. {image.file.name}</p><footer><small>{Math.ceil(image.file.size/1024)}KiB {session.attempt.uploadedIds.has(image.id)?'· 已确认上传':''}</small><span><button disabled={locked||index===0} aria-label="上移截图" onClick={()=>move(index,-1)}>↑</button><button disabled={locked||index===session.images.length-1} aria-label="下移截图" onClick={()=>move(index,1)}>↓</button><button disabled={locked} aria-label="移除截图" onClick={()=>remove(index)}>×</button></span></footer></article>)}</div></>}
      <p className="fb-privacy">截图与原文仅提交人、管理员可查看。负责人不因此获得原文权限。标题、产品与摘要对团队共享，请先去除客户身份和联系方式。</p>
      <FeedbackAiDraft owner={owner} revision={revision.current} images={session.images} rawText={draft.raw_text} title={draft.title} product={draft.product} disabled={busy||locked} isCurrent={value=>alive.current&&owner===session.owner&&!session.snapshot&&!submitting.current&&revision.current===value} onApply={value=>{if(!alive.current||owner!==session.owner||session.snapshot||submitting.current)return;session.fields={...session.fields,...value};session.reviewed=false;refresh();}}/>
      <label className="fb-field">问题标题<input maxLength={120} value={draft.title} disabled={busy||locked} placeholder="用一句话描述遇到的问题" onChange={e=>field('title',e.target.value)}/></label>
      <div className="fb-form-row"><label className="fb-field">所属产品<input maxLength={80} value={draft.product} disabled={busy||locked} placeholder="产品名称（可选）" onChange={e=>field('product',e.target.value)}/></label><label className="fb-field">问题分类<select value={draft.category} disabled={busy||locked} onChange={e=>field('category',e.target.value as Category)}>{Object.entries(categoryLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label></div>
      <div className="fb-form-row"><label className="fb-field">优先级<select value={draft.priority} disabled={busy||locked} onChange={e=>field('priority',e.target.value as Priority)}>{['P0','P1','P2','P3'].map(value=><option key={value}>{value}</option>)}</select></label><label className="fb-field">负责人<select value={draft.assignee_id||''} disabled={busy||locked} onChange={e=>field('assignee_id',e.target.value||null)}><option value="">待分配</option>{people.map(person=><option key={person.id} value={person.id}>{person.display_name||person.username}</option>)}</select></label></div>
      <label className="fb-field">团队共享摘要<textarea maxLength={1200} rows={5} disabled={busy||locked} value={draft.summary} placeholder="描述问题场景、影响范围与希望得到的支持，请先去除敏感信息。" onChange={e=>field('summary',e.target.value)}/></label>
      <details><summary>补充私密文本原文（可选）</summary><button className="fb-button" disabled={busy||locked} onClick={()=>textInput.current?.click()}>导入TXT / CSV / JSON并预览</button><input ref={textInput} hidden type="file" accept=".txt,.csv,.json" aria-label="导入私密文本原文" onChange={async event=>{const file=event.target.files?.[0];event.target.value='';if(!file||locked)return;try{const preview=await previewFeedbackFile(file);if(alive.current&&!session.snapshot)setTextPreview(preview);}catch(failure){if(alive.current)setError(feedbackErrorMessage(failure));}}}/>{textPreview&&<section className="fb-text-preview"><p>{textPreview.name} · 仅本机预览，尚未上传</p><pre>{textPreview.text}</pre><button className="fb-button" disabled={busy||locked} onClick={()=>{field('raw_text',textPreview.text);session.fields.source='chat_import';session.fields.source_name=textPreview.name;setTextPreview(undefined);}}>使用预览内容作为原文</button><button className="fb-button" onClick={()=>setTextPreview(undefined)}>取消导入</button></section>}<textarea className="fb-raw-input" maxLength={100000} rows={5} value={draft.raw_text} disabled={busy||locked} onChange={e=>{field('raw_text',e.target.value);if(!e.target.value){session.fields.source='manual';delete session.fields.source_name;}}}/>{draft.source_name&&<button className="fb-button" disabled={busy||locked} onClick={()=>{field('raw_text','');session.fields.source='manual';delete session.fields.source_name;setTextPreview(undefined);}}>移除本次文本导入</button>}<p className="fb-muted">最多256KiB UTF-8；不会自动复制到共享摘要。</p></details>
      <label className="fb-review"><input type="checkbox" checked={session.reviewed} disabled={busy||locked} onChange={e=>{session.reviewed=e.target.checked;refresh();}}/>我已审核标题、产品与共享摘要，确认可向团队公开，不含客户姓名、联系方式或完整聊天等敏感内容。</label>
      {locked&&<p className="fb-muted">提交快照已锁定，不能修改字段或图片顺序。收起窗口仅保留本次草稿，不会撤销已保存的服务器反馈；重新打开新建可继续重试。</p>}
    </div><footer className="fb-drawer-foot"><small>截图只在点击提交后上传到团队服务器</small><div><button className="fb-button" onClick={onClose}>收起</button><button className="fb-button primary" disabled={busy||session.withdrawnBlocked||(!locked&&!session.reviewed)} onClick={()=>void submit()}>{busy?'正在提交…':session.withdrawnBlocked?'已撤回，上传暂停':session.attempt.issueId?'继续上传截图':locked?'重试本次提交':'确认提交反馈'}</button></div></footer>
  </section>{zoom&&<div className="fb-lightbox" role="dialog" aria-modal="true" aria-label="本机截图放大预览"><button aria-label="关闭截图" onClick={()=>setZoom(undefined)}>×</button><img src={zoom.url} alt="本机截图预览"/><p>私密截图 · 尚未公开共享</p></div>}</div>;
}
