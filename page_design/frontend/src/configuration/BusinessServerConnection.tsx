import {isValidPasswordLength} from '../shared/passwordPolicy';
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Descriptions, Input, Modal, Select, Space, Tag } from 'antd';
import { nativeFetch } from '../shared/nativeFetch.mjs';
import './account-center.css';

type User = { id: string; username: string; display_name: string; role: 'admin'|'member'; active: boolean };
type Connection = { url: string; token_saved: boolean; certificate_name: string; certificate_sha256: string; auth_mode?: 'account'|'legacy';
  data_routing_enabled?: boolean;
  data_routing?: { sql_enabled: boolean|null; sql_proposal_enabled: boolean|null; dashboard_enabled?: boolean|null; code: string; checked_at: number|null };
  account?: { authenticated: boolean; needs_login: boolean; user?: User; expires_at?: number }; logout_remote_confirmed?: boolean;
  last_test: null | { online: boolean; code: string; version?: string; sql_enabled?: boolean; deep_analysis_enabled?: boolean } };
const root = '/api/assistant/business-server';
const failures: Record<string,string> = { unauthorized:'凭据已失效，请重新登录或检查令牌', session_expired:'登录已过期，请重新登录', tls_error:'证书验证失败', timeout:'连接超时', connection_failed:'无法连接服务器', redirect_refused:'服务器重定向已拒绝', invalid_health:'响应不是业务服务器', secure_storage_unavailable:'Windows安全存储不可用' };
export function businessRoutingLabel(connection?: Connection) {
  if(connection?.data_routing_enabled!==true)return '业务数据接入未启用';
  if(connection.data_routing?.sql_enabled===true)return '服务器只读查询已启用';
  if(connection.data_routing?.sql_enabled===false)return '已选择服务器查询，服务器SQL能力未开放';
  return '已选择服务器查询，能力待确认';
}

export function BusinessServerConnection({ windowsDesktop }: { windowsDesktop?: boolean }) {
  const [connection,setConnection]=useState<Connection>(); const [url,setUrl]=useState(''); const [token,setToken]=useState('');
  const [mode,setMode]=useState<'account'|'legacy'>('account'); const [busy,setBusy]=useState(false); const [loading,setLoading]=useState(true);
  const [error,setError]=useState(''); const [notice,setNotice]=useState(''); const [,setPassword]=useState('');
  const [members,setMembers]=useState<User[]>([]); const [newName,setNewName]=useState(''); const [displayName,setDisplayName]=useState('');
  const [newPassword,setNewPassword]=useState(''); const [newRole,setNewRole]=useState<'member'|'admin'>('member');
  const [reset,setReset]=useState<User>(); const [resetPassword,setResetPassword]=useState('');
  const [currentPassword,setCurrentPassword]=useState(''); const [ownPassword,setOwnPassword]=useState('');
  const [section,setSection]=useState<'security'|'members'|'connection'>('security');
  const file=useRef<HTMLInputElement>(null); const active=useRef(true);
  useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
  async function request<T=Connection>(path:string,body?:unknown):Promise<T>{
    const response=await nativeFetch(root+path,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const value=await response.json(); if(!response.ok)throw new Error(typeof value.error==='string'?value.error:value.error?.message||'请求失败，请稍后重试'); return value as T;
  }
  useEffect(()=>{
    if(!windowsDesktop)return; let valid=true;
    void (async()=>{try{let value=await request('/status');if(value.account?.authenticated){try{value=await request('/account/me');}catch(e){if(valid)setError(e instanceof Error?e.message:'请重新登录');value=await request('/status');}}
      if(valid){setConnection(value);setUrl(value.url);setMode(value.auth_mode||'account');}}
      catch{if(valid)setError('无法读取本机业务服务器设置');}finally{if(valid)setLoading(false);}})();return()=>{valid=false;};
  },[windowsDesktop]);
  async function run(path:string,body:unknown,success:string){
    if(busy||loading)return;setBusy(true);setError('');setNotice('');
    try{const value=await request(path,body);if(active.current){setConnection(value);setNotice(path==='/account/logout'&&!value.logout_remote_confirmed?'已清除本机登录；网络异常，尚未确认远端会话吊销。':success);
      if(path==='/save'||path==='/clear'){setToken('');setUrl(value.url);setMembers([]);}if(path==='/account/logout'||path==='/account/password')setMembers([]);}}
    catch(e){if(active.current){setError(e instanceof Error?e.message:'请求失败');try{setConnection(await request('/status'));}catch{ /* Preserve visible settings. */ }}}
    finally{setPassword('');setCurrentPassword('');setOwnPassword('');if(active.current)setBusy(false);}
  }
  async function loadMembers(){setBusy(true);setError('');try{const result=await request<{members:User[]}>('/account/members');if(active.current)setMembers(result.members);}catch(e){if(active.current){setError(e instanceof Error?e.message:'成员列表读取失败');setMembers([]);try{setConnection(await request('/status'));}catch{ /* Keep saved connection visible. */ }}}finally{if(active.current)setBusy(false);}}
  async function memberAction(body:unknown){setBusy(true);setError('');setNotice('');try{await request('/account/members',body);const value=await request('/status');if(active.current){setConnection(value);setNotice(value.account?.authenticated?'成员已更新':'密码已更新，请重新登录');setReset(undefined);setMembers([]);}}
    catch(e){if(active.current){setError(e instanceof Error?e.message:'成员操作失败');setMembers([]);try{setConnection(await request('/status'));}catch{ /* Keep saved connection visible. */ }}}finally{setNewPassword('');setResetPassword('');if(active.current)setBusy(false);}}
  async function changeDataRouting(enabled:boolean){
    if(busy||loading||edited||!connection?.account?.authenticated||connection.account.user?.active!==true)return;
    setBusy(true);setError('');setNotice('');
    try{const value=await request('/data-routing',{enabled});if(active.current){setConnection(value);setNotice(businessRoutingLabel(value));}}
    catch(failure){if(active.current){setError(failure instanceof Error?failure.message:'数据接入设置失败');try{const value=await request('/status');if(active.current)setConnection(value);}catch{/* Keep the last confirmed preference; do not optimistically toggle. */}}}
    finally{if(active.current)setBusy(false);}
  }
  const edited=url!==(connection?.url||'')||token.length>0||mode!==(connection?.auth_mode||'account'); const working=busy||loading;
  const signed=connection?.account?.authenticated; const user=connection?.account?.user; const admin=signed&&user?.role==='admin'; const result=connection?.last_test;
  const routing=connection?.data_routing,routingEnabled=connection?.data_routing_enabled===true,canChangeRouting=signed&&user?.active===true;
  useEffect(()=>{if(!admin){setReset(undefined);setResetPassword('');if(section==='members')setSection('security');}},[admin,section]);
  return <section className="somnus-account-center" aria-label="账号中心">
    <header className="ac-identity">
      <div className="ac-avatar" aria-hidden="true">{(user?.display_name||user?.username||'S').slice(0,2).toUpperCase()}</div>
      <div className="ac-identity-copy"><p className="ac-eyebrow">SOMNUS ACCOUNT</p><h2>{user?.display_name||user?.username||'账号中心'}</h2>
        <p>{user?`@${user.username} · ${user.role==='admin'?'管理员':'成员'}`:'管理登录与业务连接'}</p></div>
      {windowsDesktop&&<Tag color={signed?'success':'default'}>{loading?'正在验证':signed?'已登录':'需要登录'}</Tag>}
    </header>
    {!windowsDesktop?<Alert type="info" message="仅支持 Windows 桌面账号中心"/>:<Space direction="vertical" style={{width:'100%'}} size="middle">
      {error&&<Alert type="error" showIcon message={error}/>} {notice&&<Alert type="info" showIcon message={notice}/>}
      <div className="ac-tabs" role="tablist" aria-label="账号设置分组">
        <button type="button" role="tab" aria-selected={section==='security'} onClick={()=>setSection('security')}>账号与安全</button>
        {admin&&<button type="button" role="tab" aria-selected={section==='members'} onClick={()=>setSection('members')}>团队成员</button>}
        <button type="button" role="tab" aria-selected={section==='connection'} onClick={()=>setSection('connection')}>业务连接</button>
      </div>
      <section className="ac-group" hidden={section!=='security'} aria-label="账号与安全">
        <div className="ac-group-heading"><h3>账号与安全</h3><p>管理登录状态与密码。</p></div>
          {signed&&user?<>
            <Space wrap><Button disabled={working||edited} onClick={()=>void run('/account/me',undefined,'账号状态已刷新')}>刷新账号</Button><Button danger disabled={working} onClick={()=>void run('/account/logout',{},'已退出账号')}>退出登录</Button></Space>
            <div className="ac-password"><h4>修改登录密码</h4><p className="small-note">新密码为6–128个字符；修改后需重新登录。</p><Space direction="vertical" style={{width:'100%',marginTop:8}}>
              <label>当前密码<Input.Password aria-label="当前密码" placeholder="当前密码" autoComplete="off" value={currentPassword} onChange={e=>setCurrentPassword(e.target.value)} disabled={working}/></label>
              <label>新密码<Input.Password aria-label="新密码" placeholder="新密码（6–128字符）" autoComplete="new-password" value={ownPassword} onChange={e=>setOwnPassword(e.target.value)} disabled={working}/></label>
              <Button type="primary" disabled={working||edited||!currentPassword||!isValidPasswordLength(ownPassword)} onClick={()=>void run('/account/password',{current_password:currentPassword,new_password:ownPassword},'密码已修改，所有旧登录已撤销，请重新登录')}>修改密码并退出</Button></Space></div>
          </>:<Alert type="warning" showIcon message="登录已失效，请回到登录窗口重新验证账号。"/>}
          </section>
          {admin&&<section className="ac-group" hidden={section!=='members'} aria-label="成员管理"><div className="ac-group-heading"><h3>团队成员</h3><p>管理成员的登录权限。</p></div><Button disabled={working||edited} onClick={()=>void loadMembers()}>读取成员列表</Button>
            <div style={{display:'grid',gap:8,marginTop:10}}>{members.map(member=><div key={member.id} className="ac-member-row"><strong>{member.display_name||member.username}</strong><span>{member.username} · {member.role==='admin'?'管理员':'成员'} · {member.active?'启用':'停用'}</span>
              <Button danger={member.active} size="small" disabled={working||edited||member.id===user?.id} onClick={()=>void memberAction({action:'status',id:member.id,active:!member.active})}>{member.active?'停用':'启用'}</Button>
              <Button size="small" disabled={working||edited} onClick={()=>{setReset(member);setResetPassword('');}}>重置密码</Button></div>)}</div>
            <details style={{marginTop:12}}><summary>创建成员</summary><Space direction="vertical" style={{width:'100%',marginTop:8}}>
              <label>用户名<Input aria-label="新成员用户名" maxLength={64} placeholder="3–64位ASCII字母、数字或_.-" value={newName} disabled={working} onChange={e=>setNewName(e.target.value)}/></label>
              <label>显示名称<Input aria-label="新成员显示名称" placeholder="显示名称" maxLength={80} value={displayName} disabled={working} onChange={e=>setDisplayName(e.target.value)}/></label>
              <label>初始密码<Input.Password aria-label="新成员初始密码" placeholder="初始密码（6–128字符）" autoComplete="new-password" value={newPassword} disabled={working} onChange={e=>setNewPassword(e.target.value)}/></label>
              <label>成员角色<Select aria-label="新成员角色" value={newRole} disabled={working} onChange={setNewRole} options={[{value:'member',label:'成员'},{value:'admin',label:'管理员'}]}/></label>
              <Button disabled={working||edited||!/^[A-Za-z0-9][A-Za-z0-9_.-]{2,63}$/.test(newName)||!isValidPasswordLength(newPassword)} onClick={()=>void memberAction({action:'create',username:newName,display_name:displayName,password:newPassword,role:newRole})}>创建成员</Button>
            </Space></details></section>}

      <section className="ac-group" aria-label="业务数据接入" hidden={section!=='connection'}>
        <div className="ac-group-heading"><h3>业务连接</h3><p>复用当前账号与可信服务器连接。</p></div>
        <Tag color={!edited&&result?.online?'success':'default'}>{edited?'待验证':result?.online?'服务器已验证':result?'暂不可用':'待验证'}</Tag>

        <Tag color={routingEnabled&&routing?.sql_enabled===true?'success':routingEnabled?'warning':'default'}>{businessRoutingLabel(connection)}</Tag>
        <p className="small-note">使用当前账号访问服务器只读查询与运营总览，无需填写数据库密码。</p>
        <Descriptions column={1} size="small" items={[
          {key:'sql',label:'服务器SQL能力',children:routing?.sql_enabled===true?'已开放':routing?.sql_enabled===false?'未开放':'尚未验证'},
          {key:'proposal',label:'SQL提案能力',children:routing?.sql_proposal_enabled===true?'已开放':routing?.sql_proposal_enabled===false?'未开放':'尚未验证'},
          {key:'checked',label:'最近能力检查',children:typeof routing?.checked_at==='number'?new Date(routing.checked_at*1000).toLocaleString('zh-CN'):'尚未检查'},
          {key:'dashboard',label:'运营总览能力',children:routing?.dashboard_enabled===true?'已开放':routing?.dashboard_enabled===false?'未开放':'尚未验证'},
          {key:'deep',label:'接入范围',children:'本开关影响只读查询和运营总览；不会启用深度分析Deep服务'},
        ]}/>
        {routingEnabled&&routing?.code&& !['ok','verified','disabled','verification_required'].includes(routing.code)&&<p className="small-note" role="status">服务器状态：{failures[routing.code]||'服务器能力尚未确认，请重新验证。'}</p>}
        <p className="small-note">选择服务器查询后，查询失败会直接显示服务器错误，不会悄悄回退到本地SQL。服务器连接信息由现有地址、证书和账号提供。</p>
        <p className="small-note">发起的SQL查询、提案与必要参数会发送到服务器；本机日志、会话历史和检测文件不会因为此开关自动上传。</p>
        {canChangeRouting?<Space wrap>
          <Button type="primary" loading={busy} disabled={working||edited} onClick={()=>void changeDataRouting(true)}>{routingEnabled?'验证服务器能力':'启用服务器只读查询'}</Button>
          {routingEnabled&&<Button disabled={working||edited} onClick={()=>void changeDataRouting(false)}>停用服务器查询</Button>}
        </Space>:<p className="small-note">请先使用有效账号登录，再管理本机数据接入偏好。</p>}
      </section>
      <details className="ac-advanced" hidden={section!=='connection'}><summary>高级连接设置</summary><Space direction="vertical" style={{width:'100%',marginTop:12}}>
        <p className="small-note">服务器地址或证书变化会要求重新登录。兼容令牌仅用于原有业务连接，不能解锁 Somnus。</p>
      <label>服务器地址<Input aria-label="业务服务器地址" value={url} disabled={working} placeholder="https://服务器地址" autoComplete="off" onChange={e=>{setUrl(e.target.value);setNotice('');}}/></label>
      <Space wrap><Button disabled={working} onClick={()=>file.current?.click()}>导入可信证书</Button><span>{connection?.certificate_name||'未导入证书（使用系统信任）'}</span>
        <input ref={file} type="file" accept=".crt,.pem,.cer" aria-label="导入服务器 PEM 证书" hidden onChange={async e=>{const selected=e.target.files?.[0];e.target.value='';if(!selected||working)return;if(selected.size>65536){setError('证书不得超过64KB');return;}await run('/certificate',{name:selected.name,pem:await selected.text()},'可信证书已保存，请重新登录或测试连接');}}/>
      </Space>
      {connection?.certificate_sha256&&<div className="small-note" style={{overflowWrap:'anywhere'}}>证书 SHA-256：{connection.certificate_sha256}</div>}
        <label>业务连接凭据方式 <Select value={mode} disabled={working} onChange={value=>{setMode(value);setToken('');}} options={[{value:'account',label:'本人账号'},{value:'legacy',label:'兼容网关令牌（不能用于应用登录）'}]}/></label>
        {mode==='legacy'&&<label>兼容网关令牌<Input.Password aria-label="业务服务器访问令牌" value={token} disabled={working} autoComplete="new-password" placeholder={connection?.token_saved?'已安全保存；留空保留原值':'管理员提供的业务令牌'} onChange={e=>setToken(e.target.value)}/></label>}
      <Space wrap><Button type="primary" disabled={working} onClick={()=>void run('/save',{url,token,auth_mode:mode},'连接配置已保存')}>保存连接</Button>
        <Button disabled={working||edited||!connection?.url||!(mode==='account'?signed:connection.token_saved)} onClick={()=>void run('/test',{},'')}>测试连接</Button>
        <Button danger disabled={working||!connection} onClick={()=>void run('/clear',{},'已清除本机连接配置')}>清除连接配置</Button></Space>
      {edited&&<span className="small-note">设置尚未保存，登录和远程操作需先保存连接。切换服务器会清除原服务器登录。</span>}
      <Descriptions column={1} size="small" items={[{key:'status',label:'连接状态',children:<Tag color={!edited&&result?.online?'success':'default'}>{edited?'未保存':!result?'未测试':result.online?'连接成功':failures[result.code]||'连接失败'}</Tag>},{key:'routing',label:'数据路由',children:businessRoutingLabel(connection)}]}/>
      </Space></details>
      <p className="small-note">密码只用于当前请求，不保存。退出后将回到独立登录窗口。</p>
      <Modal rootClassName="somnus-account-dialog" title={'重置密码：'+(reset?.display_name||reset?.username||'')} open={Boolean(admin&&reset)} confirmLoading={busy} okButtonProps={{disabled:!admin||!isValidPasswordLength(resetPassword)||edited}} onCancel={()=>{if(!busy){setReset(undefined);setResetPassword('');}}} onOk={()=>admin&&reset&&void memberAction({action:'password',id:reset.id,password:resetPassword})} destroyOnHidden>
        <Input.Password aria-label="重置成员密码" autoComplete="new-password" placeholder="新密码（6–128字符）" value={resetPassword} disabled={busy} onChange={e=>setResetPassword(e.target.value)}/><p>会立即撤销该账号所有登录，请通过安全方式告知成员新密码。</p>
      </Modal>
    </Space>}
  </section>;
}
