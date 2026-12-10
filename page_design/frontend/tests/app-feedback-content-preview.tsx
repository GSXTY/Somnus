import React from 'react';
import {createRoot} from 'react-dom/client';
import {ServerAppFeedback} from '../src/feedback/ServerAppFeedback';
import {updateFeedbackFilters} from '../src/feedback/feedbackNavigation';
import '../src/feedback/feedback.css';

const scope='a'.repeat(64),hash='b'.repeat(64);
const rows=[
 ['101','9001','连接设备后一直显示正在同步，重新打开 应用后恢复。','zh','same'],
 ['102','9001','连接设备后一直显示正在同步，重新打开 应用后恢复。','zh','same'],
 ['103','9002','The sleep report did not refresh this morning.','en',null],
 ['104',null,'','unknown',null],
].map(([id,uid,text,language,key],index)=>({id:String(index+1).repeat(32),source_id:id,source:{source_hash:hash,userid:uid,content_preview:text,content:text,create_time:'2026-12-09 08:07:52',update_time:null,attachment_count:index===0?2:0},analysis:{state:index===3?'queued':'ready',source_hash:hash,title:'合成摘要标题',summary:index===3?null:'同步状态未及时刷新，重新打开后恢复。',module:'app',problem_type:'bug'},review_version:0,presentation:{version:1,language,duplicate:key?{key,count:2}:null}}));
// All responses are synthetic and read-only. No live account, contact, source or model access.
(window as any).somnusApi={request:async(path:string)=>{
 const parsed=new URL(path,location.origin),id=parsed.pathname.split('/')[6];let body:any,status=200;
 if(parsed.pathname.endsWith('/user-context')){status=403;body={error:{code:'sql_forbidden'}};}
 else if(parsed.pathname.endsWith('/attachments'))body={id,items:[{id:'f'.repeat(32),name:'截图引用（合成）',state:'unavailable',reason:'awaiting_configuration'}]};
 else if(parsed.pathname.endsWith('/raw'))body={id,source_revision:hash,raw:{}};
 else if(parsed.pathname.endsWith('/items'))body={schema_version:1,scope:{from:'2026-11-01',timezone:'Asia/Shanghai'},total:rows.length,offset:0,limit:20,items:rows,viewer_scope:scope,presentation:{version:1,duplicate_scope:'current_page',language_method:'text_script_rules'}};
 else {body=rows.find(row=>row.id===id);if(!body){status=404;body={error:{code:'not_found'}};}}
 return {status,headers:{'content-type':'application/json'},body:new TextEncoder().encode(JSON.stringify(body)).buffer};
}};
updateFeedbackFilters({source_group:'mobile_app',range:'all'});
createRoot(document.getElementById('root')!).render(<><aside style={{padding:12,background:'#fff6d9',font:'14px sans-serif'}}>开发验收 · 全部为合成数据 · 无真实接口写入。可筛选语言、折叠重复并展开逐条查看。</aside><ServerAppFeedback initialPage="issues"/></>);
