import { categoryLabels, statusLabels, type Issue, type IssueStatus, type RawFeedback, type WeeklyReport, type WeeklyAiStatus } from './feedbackApi';
export function feedbackTime(value: number) { return Number.isFinite(value) ? new Date(value*1000).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}) : '未记录'; }
export function weeklyAiLabel(status?:WeeklyAiStatus) {
  return status?({ready:'已附AI总结',pending:'AI总结待生成',failed:'AI总结未完成，规则统计可正常查看',not_enabled:'未启用AI总结',empty:'本周暂无可总结反馈',stale:'本周有撤回反馈，当前仅显示规则统计'}[status]||'AI状态暂不可用'):'规则版，未附AI总结';
}
export function FeedbackWeeklyAi({report,onIssue}:{report:WeeklyReport;onIssue(id:string):void}) {
  const ai=report.ai;
  if(!ai)return <p className="sfb-note">本报告为规则版，未附AI总结；不会在打开时自动生成。</p>;
  const ready=ai.status==='ready';
  const hidden=report.filtered_withdrawn===true||report.projection==='current_visible';
  const validPayload=ai.profile&&typeof ai.profile.label==='string'&&typeof ai.profile.model==='string'&&Number.isFinite(ai.generated_at)&&ai.coverage&&Number.isInteger(ai.coverage.total_issue_count)&&Number.isInteger(ai.coverage.included_issue_count)&&ai.coverage.included_issue_count>=0&&ai.coverage.total_issue_count>=ai.coverage.included_issue_count&&typeof ai.coverage.truncated==='boolean'&&ai.summary;
  const refs=new Set(report.source_issue_ids),aiRefs=new Set(Array.isArray(ai.source_issue_ids)?ai.source_issue_ids:[]);
  const validRefs=Array.isArray(ai.source_issue_ids)&&ai.source_issue_ids.every(id=>refs.has(id))&&(!ai.summary||(typeof ai.summary.overview==='string'&&Array.isArray(ai.summary.highlights)&&Array.isArray(ai.summary.recommendations)&&[...ai.summary.highlights,...ai.summary.recommendations].every(item=>item&&typeof item.text==='string'&&Array.isArray(item.source_issue_ids)&&item.source_issue_ids.every(id=>aiRefs.has(id)))));
  return <section className="fb-weekly-ai" aria-label="周报AI补充"><header><h3>AI归纳与建议</h3><span className="sfb-tag">{weeklyAiLabel(hidden?'stale':ai.status)}</span></header>
    <p className="sfb-note">规则统计是数字依据；AI仅归纳公开反馈摘要并提供建议，不读取私密原文或图片。</p>
    {ready&&validPayload&&validRefs&&!hidden?<>
      <p className="sfb-note">模型：{ai.profile!.label} · {ai.profile!.model} · 生成于 {feedbackTime(ai.generated_at)}</p>
      <p className="sfb-note">覆盖 {ai.coverage.included_issue_count} / {ai.coverage.total_issue_count} 条反馈{ai.coverage.truncated?'，仅覆盖选定部分，不能代表全部反馈。':'。'}</p>
      <p className="sfb-text">{ai.summary!.overview}</p>
      {([['关注要点',ai.summary!.highlights],['后续建议',ai.summary!.recommendations]] as const).map(([label,items])=><div key={label}><h4>{label}</h4>{items.length?items.map((item,index)=><article className="fb-weekly-ai-item" key={index}><p className="sfb-text">{item.text}</p><div className="sfb-chips">{item.source_issue_ids.map(id=><button type="button" key={id} onClick={()=>onIssue(id)}>来源 {id.slice(0,8)}</button>)}</div></article>):<p className="sfb-note">未提供此项。</p>}</div>)}
      <details><summary>本次AI来源（{ai.source_issue_ids.length}条）</summary><div className="sfb-chips">{ai.source_issue_ids.map(id=><button type="button" key={id} onClick={()=>onIssue(id)}>{id.slice(0,8)}</button>)}</div></details>
    </>:<p className="sfb-note">{hidden||ai.status==='stale'?'本周有撤回反馈，当前仅显示规则统计；旧AI叙述不再展示。':ready&&(!validPayload||!validRefs)?'AI内容或来源关联不完整，补充内容暂不展示。':'未提供可用AI叙述，规则统计照常保留。'}</p>}
  </section>;
}
export function FeedbackIssueDetail({issue,raw,rawLoading,onRaw,onHideRaw,onStatus,onClose,busy}:{issue:Issue;raw?:RawFeedback;rawLoading:boolean;onRaw():void;onHideRaw():void;onStatus(status:IssueStatus):void;onClose():void;busy:boolean}) {
  return <section className="sfb-detail" aria-label="反馈详情"><header className="sfb-inline"><h2>{issue.title}</h2><button type="button" onClick={onClose}>关闭详情</button></header>
    <p className="sfb-note">{categoryLabels[issue.category]||issue.category} · {statusLabels[issue.status]||issue.status} · {issue.product||'未指定产品'}</p>
    <p className="sfb-note">提交人：{issue.author.display_name||issue.author.username} · {feedbackTime(issue.created_at)}</p>
    <span className="sfb-tag">{issue.classification==='rules'?'公开关键词规则分类':'提交人分类'}</span>
    <h3>团队共享摘要</h3><p className="sfb-text">{issue.summary}</p>
    {issue.can_update_status===true&&<label>更新处理状态 <select aria-label="更新处理状态" value={issue.status} disabled={busy} onChange={e=>onStatus(e.target.value as IssueStatus)}>{Object.entries(statusLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>}
    <section className="sfb-private"><h3>私密原文</h3>
      {issue.can_view_raw===true?<><p>仅提交人和管理员可查看。请勿将客户原文复制到公开摘要或转发到未授权渠道。</p>
        {raw?.id===issue.id?<><button type="button" onClick={onHideRaw}>隐藏原文</button><p className="sfb-note">{raw.source_name||'手动粘贴'} · {raw.raw_bytes} 字节</p><pre>{raw.raw_text}</pre></>:
          <button type="button" disabled={rawLoading} onClick={onRaw}>{rawLoading?'正在读取原文…':'查看授权原文'}</button>}</>:
        <p>你可查看团队摘要；原文仅提交人和管理员可访问。</p>}
    </section><p className="sfb-note">问题编号：{issue.id}</p>
  </section>;
}
export function FeedbackWeeklyDetail({report,onIssue,onWeek}:{report:WeeklyReport;onIssue(id:string):void;onWeek(week:string):void}) {
  return <article className="sfb-weekly-detail"><h2>团队问题周报</h2><p>{report.week_start} 至 {report.week_end}（结束日期不含，上海时区）</p>
    {(report.filtered_withdrawn===true||report.projection==='current_visible')&&<p className="fb-notice">已移除撤回内容，当前可见汇总。此处显示的是当前授权可见的问题与统计，不应视作未过滤的历史快照。</p>}
    <p className="sfb-note">生成于 {feedbackTime(report.generated_at)} · {report.issue_count} 条反馈</p>
    <span className="sfb-tag">{report.method==='rules-v1'?'规则汇总':report.method}</span>
    <details className="fb-weekly-rules"><summary>规则汇总原文</summary><p className="sfb-note">保留原始规则报告及生成时说明；其中AI状态说明不代表本报告是否另附AI总结，请以下方AI区域为准。</p><p className="sfb-text">{report.summary_text}</p></details><h3>分类统计</h3><div className="sfb-chips">{report.categories.map(item=><span key={item.category}>{categoryLabels[item.category]||item.category}：{item.count}</span>)}</div>
    <h3>问题汇总 Top10</h3>{report.questions_truncated&&<p className="sfb-note">共 {report.question_group_count} 个问题分组，这里仅展示前10组；查看该周反馈可追溯完整内容。</p>}{report.questions.length?report.questions.map((question,index)=><section key={index} className="sfb-question"><strong>{question.title}</strong><p className="sfb-text">{question.summary}</p><p className="sfb-note">{question.product||'未指定产品'} · {question.count} 条相关反馈</p><div className="sfb-chips">{question.source_issue_ids.map(id=><button type="button" key={id} onClick={()=>onIssue(id)}>查看 {id.slice(0,8)}</button>)}</div></section>):<p>该周没有可汇总的问题。</p>}
    <h3>产品 Top20</h3><div className="sfb-chips">{report.products.map(item=><span key={item.product}>{item.product||'未指定产品'}：{item.count}</span>)}</div>
    <h3>来源追溯</h3><p>共关联 {report.source_issue_count} 条反馈{report.source_ids_truncated?'，这里只展示部分编号；可按周分页查看全部反馈。':'。'}</p>
    <div className="sfb-chips">{report.source_issue_ids.map(id=><button type="button" key={id} onClick={()=>onIssue(id)}>{id.slice(0,8)}</button>)}</div>
    <button type="button" onClick={()=>onWeek(report.week_start)}>查看该周反馈</button>
    <p className="sfb-note">默认显示未归档记录，已归档问题可在列表切换查看；周报来源链接仍可直接打开。</p>
    <FeedbackWeeklyAi report={report} onIssue={onIssue}/><p className="sfb-note">报告由服务器定时汇总；打开页面仅查看已生成内容，不会重新生成历史报告。</p>
  </article>;
}
