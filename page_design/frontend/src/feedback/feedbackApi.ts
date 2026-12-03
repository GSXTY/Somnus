import { nativeFetch } from '../shared/nativeFetch.mjs';
export type Category = 'auto' | 'product' | 'bug' | 'service' | 'feature' | 'other';
export type IssueStatus = 'new' | 'in_progress' | 'resolved';
export type Assignee = { id: string; username: string; display_name: string };
export type Priority = 'P0'|'P1'|'P2'|'P3';
export type Issue = { id: string; title: string; summary: string; category: Category; product: string; source: 'manual'|'chat_import'; status: IssueStatus;
  author: { id: string; username: string; display_name: string }; created_at: number; updated_at: number;
  can_view_raw: boolean; can_update_status: boolean; classification: 'rules'|'manual';
  priority?: Priority; assignee?: Assignee|null; archived?: boolean; resolved_at?: number|null;
  has_raw?: boolean; attachment_count?: number; can_manage?: boolean;
  withdrawn?: boolean; withdrawn_at?: number|null; can_withdraw?: boolean };
export type RawFeedback = { id: string; raw_text: string; source_name: string; source: string; raw_bytes: number };
export type Overview = { enabled: boolean; counts: { total: number; new: number; in_progress: number; resolved: number; high_priority_open?: number; unassigned?: number };
  categories: {category: string; count: number}[]; products: {product: string; count: number}[]; latest_weekly_report_id: string|null;
  schema_version?: number; current_user?: Assignee & {role: string; active: boolean};
  priorities?: {priority: Priority; count: number}[]; assignees?: {assignee: Assignee|null; count: number}[];
  trend?: {date: string; count: number; resolved: number}[]; trend_bucket?: 'day'|'week'|'month'|'year' };
export type WeeklyAiStatus = 'ready'|'pending'|'failed'|'not_enabled'|'empty'|'stale';
export type WeeklyAi = {status:WeeklyAiStatus;method:'model-v1';generated_at:number;profile:AiProfile|null;source_issue_ids:string[];
  coverage:{total_issue_count:number;included_issue_count:number;truncated:boolean};
  summary:null|{overview:string;highlights:{text:string;source_issue_ids:string[]}[];recommendations:{text:string;source_issue_ids:string[]}[]}};
export type WeeklyMeta = { id: string; week_start: string; week_end: string; generated_at: number; issue_count: number; method: string; model_status: string; filtered_withdrawn?: boolean; projection?: string; ai_status?:WeeklyAiStatus };
export type WeeklyReport = WeeklyMeta & { counts: Overview['counts']; categories: Overview['categories']; products: Overview['products'];
  questions_truncated?: boolean; question_group_count?: number; questions: {title: string; summary: string; category: string; product: string; count: number; source_issue_ids: string[]}[];
  summary_text: string; source_issue_ids: string[]; source_issue_count: number; source_ids_truncated: boolean; ai?:WeeklyAi };
export type Page<T> = {items: T[]; total: number; offset: number; limit: number};
export type CommonFilters = {range?: string; date_from?: string; date_to?: string; product?: string; category?: string};
export type IssueFilters = CommonFilters & {status: string; category: string; q: string; week: string; view?: string; priority?: string; assignee_id?: string};
export type NewIssue = {client_id: string; title: string; summary: string; category: Category; product: string; source: 'manual'|'chat_import'; raw_text: string; source_name?: string; priority?: Priority; assignee_id?: string|null};
const root = '/api/assistant/team-feedback';
export type Attachment = {id: string; mime: string; bytes: number; width: number; height: number; created_at: number; position: number};
export class FeedbackError extends Error { constructor(public code: string, message: string) { super(message); } }
export type AiProfile = {id:string;label:string;model:string;vision:boolean};
export type AiStatus = {enabled:boolean;active_profile:AiProfile|null;profiles:AiProfile[]};
export type AiDraft = {title:string;summary:string;product:string;category:Exclude<Category,'auto'>};
export type AiDraftResult = {draft:AiDraft;profile:AiProfile;warnings:string[]};
async function request<T>(path: string, body?: unknown, signal?: AbortSignal, maxBytes=512*1024): Promise<T> {
  const serialized = body === undefined ? undefined : JSON.stringify(body);
  if (serialized && new TextEncoder().encode(serialized).byteLength > maxBytes) throw new FeedbackError('request_too_large', maxBytes===512*1024?'提交内容编码后超过512KB，请缩短原文；不会自动截断。':'AI请求超过12MiB，请减少文本或图片；不会自动截断。');
  const response = await nativeFetch(root + path, { signal, cache: 'no-store', ...(serialized === undefined ? {} : {method:'POST',headers:{'Content-Type':'application/json'},body:serialized}) });
  const packet = await response.json();
  signal?.throwIfAborted();
  if (!response.ok) throw new FeedbackError(packet.error?.code || 'feedback_unavailable', typeof packet.error?.message === 'string' ? packet.error.message : '团队反馈服务暂不可用。');
  return packet as T;
}
export const feedbackApi = {
  aiStatus: (signal?:AbortSignal) => request<AiStatus>('/ai/status',undefined,signal),
  aiProfile: (profile_id:string,signal?:AbortSignal) => request<AiStatus>('/ai/profile',{profile_id},signal),
  aiDraft: (body:{raw_text:string;title?:string;product?:string;images:{mime:string;data_base64:string}[]},signal?:AbortSignal) => request<AiDraftResult>('/ai/draft',body,signal,12*1024*1024),
  overview: (signal?: AbortSignal) => request<Overview>('/overview', undefined, signal),
  overviewFiltered: (filters: CommonFilters, signal?: AbortSignal) => request<Overview>('/overview?' + query(filters), undefined, signal),
  assignees: (signal?: AbortSignal) => request<{items: Assignee[]}>('/assignees', undefined, signal),
  issues(filters: IssueFilters, offset = 0, signal?: AbortSignal) {
    const params = new URLSearchParams({offset:String(offset),limit:'8'});
    for (const [key,value] of Object.entries(filters)) if (value) params.set(key,value);
    return request<Page<Issue>>('/issues?' + params, undefined, signal);
  },
  issue: (id: string, signal?: AbortSignal) => request<{issue: Issue}>('/issues/' + encodeURIComponent(id), undefined, signal),
  raw: (id: string, signal?: AbortSignal) => request<RawFeedback>('/issues/' + encodeURIComponent(id) + '/raw', undefined, signal),
  create: (body: NewIssue) => request<{issue: Issue; created: boolean}>('/issues', body),
  status: (id: string, status: IssueStatus) => request<{issue: Issue}>('/issues/' + encodeURIComponent(id) + '/status', {status}),
  manage: (id: string, body: {priority?: Priority; assignee_id?: string|null; archived?: boolean}) => request<{issue: Issue}>('/issues/' + encodeURIComponent(id) + '/manage', body),
  withdraw: (id: string, withdrawn: boolean) => request<{issue: Issue}>('/issues/' + encodeURIComponent(id) + '/withdraw', {withdrawn}),
  attachments: (id: string, signal?: AbortSignal) => request<{items: Attachment[]}>('/issues/' + encodeURIComponent(id) + '/attachments', undefined, signal),
  async upload(id: string, image: {id: string; file: File}) {
    const response = await nativeFetch(root + '/issues/' + encodeURIComponent(id) + '/attachments', {method:'POST',headers:{'Content-Type':image.file.type,'X-Attachment-Id':image.id},body:image.file});
    const packet = await response.json();
    if(!response.ok) throw new FeedbackError(packet.error?.code || 'upload_failed', packet.error?.message || '截图上传失败，请保留草稿重试。');
    return packet as {attachment: Attachment; created: boolean};
  },
  async image(id: string, aid: string, signal?: AbortSignal) {
    const response = await nativeFetch(root + '/issues/' + encodeURIComponent(id) + '/attachments/' + encodeURIComponent(aid), {signal,cache:'no-store'});
    if(!response.ok) { const packet=await response.json();throw new FeedbackError(packet.error?.code || 'image_unavailable',packet.error?.message || '截图读取失败。'); }
    const blob=await response.blob();signal?.throwIfAborted();
    if(!['image/png','image/jpeg','image/webp'].includes(blob.type)||blob.size>5*1024*1024)throw new FeedbackError('invalid_image','图片响应无效。');
    return blob;
  },
  reports: (offset = 0, signal?: AbortSignal) => request<Page<WeeklyMeta>>('/weekly-reports?offset=' + offset + '&limit=10', undefined, signal),
  report: (id: string, signal?: AbortSignal) => request<{report: WeeklyReport}>('/weekly-reports/' + encodeURIComponent(id), undefined, signal),
};
function query(filters: CommonFilters) { const params=new URLSearchParams();for(const [key,value] of Object.entries(filters))if(value)params.set(key,value);return params; }
export const categoryLabels: Record<string,string> = {auto:'自动（公开摘要关键词规则）',product:'产品问题',bug:'故障缺陷',service:'服务咨询',feature:'功能建议',other:'其他'};
export const statusLabels: Record<string,string> = {new:'待处理',in_progress:'处理中',resolved:'已解决'};
export function feedbackErrorMessage(error: unknown) {
  if (error instanceof FeedbackError) {
    if (error.code === 'feature_upgrade_required' || error.code === 'feedback_unavailable') return '服务器尚未启用团队反馈或暂时不可用，请联系管理员升级后重试。';
    if (error.code === 'session_expired') return '登录已过期，请重新登录后查看团队反馈。';
    if (error.code === 'forbidden') return '你无权查看该原文或执行此操作。';
    if (error.code === 'issue_withdrawn') return '反馈已撤回，不能修改或上传。原文和截图仍保留，提交人或管理员恢复后可继续。';
    return error.message;
  }
  return error instanceof Error ? error.message : '请求失败，请稍后重试。';
}
