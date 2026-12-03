import { useSyncExternalStore } from 'react'
import type { DetectorPacket, PublishedRow } from './reviewedEvents'

type Mode = 'light' | 'fast' | 'deep'
type Reply = { status: number; body: ArrayBuffer }
type Init = { method?: string; headers?: Record<string, string>; body?: ArrayBuffer }
type Service = { request(path: string, init?: Init): Promise<Reply> }
type Snapshot = {
  running: boolean; paused: boolean; status: string; error: string
  runId?: string; reportRef?: string; analysis?: DetectorPacket; files: string[]
}
type Session = { snapshot: Snapshot; subscribers: Set<() => void> }
const empty: Snapshot = { running: false, paused: false, status: '', error: '', files: [] }
const sessions = new WeakMap<File, Session>()
const allowedCsv = ['reviewed_events.csv', 'review_decisions.csv', 'device_events.csv', 'reviewed_waveforms.csv']

function update(session: Session, patch: Partial<Snapshot>) {
  session.snapshot = { ...session.snapshot, ...patch }
  for (const notify of session.subscribers) notify()
}

export async function request(path: string, init?: Init) {
  const bridge = (window as unknown as { somnusApi?: Service }).somnusApi
  if (!bridge) throw new Error('无法连接 Somnus 本机服务。')
  let timer: number | undefined
  let response: Reply
  try {
    response = await Promise.race([bridge.request(path, init), new Promise<never>((_, reject) => {
      timer = window.setTimeout(() => reject(new Error('本机服务暂未响应。')), 30000)
    })])
  } finally {
    window.clearTimeout(timer)
  }
  if (response.status < 200 || response.status >= 300) {
    let message = ''
    try { const error = JSON.parse(new TextDecoder().decode(response.body)).error; message = typeof error === 'string' ? error : error?.message } catch { /* Non-JSON response. */ }
    throw new Error(message || `本机服务返回 ${response.status}。`)
  }
  return response.body
}

async function json<T>(path: string, init?: Init): Promise<T> {
  return JSON.parse(new TextDecoder().decode(await request(path, init))) as T
}

// Older local services expose complete published rows through the original CSV files.
function csvRows(bytes: ArrayBuffer): PublishedRow[] {
  const text = new TextDecoder().decode(bytes)
  const rows: PublishedRow[] = []
  let header: string[] | undefined, fields: string[] = [], value = '', quoted = false
  for (let i = 0; i <= text.length; i++) {
    const c = text[i]
    if (c === '"') {
      if (quoted && text[i + 1] === '"') { value += '"'; i++ } else quoted = !quoted
    } else if (c === ',' && !quoted) {
      fields.push(value); value = ''
    } else if (c === undefined || (!quoted && (c === '\r' || c === '\n'))) {
      if (c === '\r' && text[i + 1] === '\n') i++
      fields.push(value)
      if (!header) header = fields
      else if (fields.some(Boolean)) rows.push(Object.fromEntries(header.map((key, col) => [key, fields[col] || ''])))
      fields = []; value = ''
    } else value += c
  }
  return rows
}

async function readPacket(base: string, files: string[]) {
  const packet = await json<DetectorPacket>(base + '/analysis')
  const read = async (file: string) => csvRows(await request(base + '/report?name=' + file))
  if (!Array.isArray(packet.reviewed_events)) {
    if (!files.includes('reviewed_events.csv')) throw new Error('该任务未提供 Detector 正式事件清单。')
    packet.reviewed_events = await read('reviewed_events.csv')
  }
  if (!packet.review_decisions && files.includes('review_decisions.csv')) packet.review_decisions = await read('review_decisions.csv')
  if (!packet.device_events && files.includes('device_events.csv')) packet.device_events = await read('device_events.csv')
  if (!packet.auxiliary_events && files.includes('reviewed_waveforms.csv')) {
    packet.auxiliary_events = (await read('reviewed_waveforms.csv')).filter(row => row.waveform_disposition === 'auxiliary_evidence')
  }
  return packet
}

export type WorkspaceTask = { report_ref: string; name: string; bytes: number; mode: Mode; status: string; stage?: string }
const workspaceBase = '/api/assistant/detection-workspace/tasks'
export function isReportRef(value: unknown): value is string { return typeof value === 'string' && /^view_[a-f0-9]{64}$/.test(value) }
export async function listWorkspaceTasks() { return (await json<{items: WorkspaceTask[]}>(workspaceBase)).items }
export async function loadWorkspaceTask(ref: string) {
  if (!isReportRef(ref)) throw new Error('报告引用无效，请从会话任务中选择。')
  const base = workspaceBase + '/' + ref
  const task = await json<WorkspaceTask>(base)
  const bytes = await request(base + '/csv')
  const file = new File([bytes], task.name, { type: 'text/csv' })
  const analysis = task.status === 'done' ? await json<DetectorPacket>(base + '/analysis') : undefined
  return { task, file, analysis }
}
export function attachWorkspaceTask(file: File, task: WorkspaceTask, analysis?: DetectorPacket) {
  const session: Session = { snapshot: { ...empty, runId: task.report_ref, reportRef: task.report_ref,
    analysis, running: task.status === 'running', paused: false,
    status: analysis ? '已加载原会话批次结果，未重新检测。' : task.status === 'failed' ? '原任务已失败或中断，未重新启动。' : '原会话任务仍在运行，正在查询同一任务。' }, subscribers: new Set() }
  sessions.set(file, session)
  if (task.status === 'running') void poll(session, task.report_ref)
}

export async function downloadRunFile(id: string, name: string) {
  if (!allowedCsv.includes(name)) throw new Error('未提供这份 Detector 导出。')
  const bytes = await request('/api/expert/runs/' + encodeURIComponent(id) + '/report?name=' + name)
  saveEventCsv(name, bytes)
}

export function saveEventCsv(name: string, contents: string | ArrayBuffer) {
  const url = URL.createObjectURL(new Blob([contents], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url; link.download = name
  document.body.appendChild(link); link.click(); link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 10000)
}

type Progress = { id?: string; status: string; elapsed?: number; stage?: string; stage_label?: string; error?: string; files?: string[] }
const stages: Record<string,string> = {
  starting: '等待 Detector 启动', reading: '读取波形', screening: '筛查候选', reviewing: '复核候选', publishing: '生成报告',
}

async function poll(session: Session, id: string) {
  const base = session.snapshot.reportRef ? workspaceBase + '/' + session.snapshot.reportRef : '/api/expert/runs/' + encodeURIComponent(id)
  const deadline = Date.now() + 30 * 60_000
  try {
    while (Date.now() < deadline) {
      const reply = await json<Progress>(base)
      if (reply.status === 'failed') {
        update(session, { running: false, paused: false, error: reply.error || 'Detector 未能完成。', status: '' })
        return
      }
      if (reply.status === 'done') {
        const files = reply.files || []
        update(session, { status: '正在载入 Detector 发布结果…' })
        const analysis = session.snapshot.reportRef ? await json<DetectorPacket>(base + '/analysis') : await readPacket(base, files)
        update(session, { analysis, files, running: false, paused: false,
          status: `检测完成 · 正式呼吸事件 ${analysis.reviewed_events?.length || 0} 段 · 呼吸周期 ${analysis.features?.length || 0} 个` })
        return
      }
      if (reply.status !== 'running') throw new Error('本机服务返回了未识别的任务状态。')
      const label = reply.stage_label || stages[reply.stage || ''] || '已提交，等待 Detector 更新进度'
      update(session, { status: `${label} · 已用 ${Math.round(reply.elapsed || 0)} 秒` })
      await new Promise(resolve => window.setTimeout(resolve, 1500))
    }
    throw new Error('本次进度查看已超时。')
  } catch (err) {
    update(session, { running: false, paused: true,
      error: (err instanceof Error ? err.message : '暂时无法读取任务。') + ' 可以继续查看同一任务。' })
  }
}

export function useDetectorRun(file?: File) {
  let session = file ? sessions.get(file) : undefined
  if (file && !session) { session = { snapshot: empty, subscribers: new Set() }; sessions.set(file, session) }
  const state = useSyncExternalStore(
    notify => { session?.subscribers.add(notify); return () => { session?.subscribers.delete(notify) } },
    () => session?.snapshot ?? empty,
  )
  async function start(mode: Mode) {
    if (!session || !file || session.snapshot.reportRef || session.snapshot.running || session.snapshot.paused) return
    update(session, { ...empty, running: true, status: '提交 Detector…', runId: undefined, analysis: undefined })
    try {
      const result = await json<Progress>('/api/expert/runs', { method: 'POST',
        headers: { 'Content-Type': 'text/csv', 'X-Filename': encodeURIComponent(file.name), 'X-Mode': mode },
        body: await file.arrayBuffer() })
      if (!result.id) throw new Error('本机服务未返回任务编号。')
      update(session, { runId: result.id })
      await poll(session, result.id)
    } catch (err) {
      update(session, { running: false, status: '', error: err instanceof Error ? err.message : '提交失败。' })
    }
  }
  function resume() {
    if (!session || !state.runId || !session.snapshot.paused || session.snapshot.running) return
    update(session, { paused: false, running: true, error: '' })
    void poll(session, state.runId)
  }
  async function refreshReport() {
    if (!session || !state.runId || state.running) return
    update(session, { status: '正在刷新报告数据…', error: '' })
    try {
      const base = session.snapshot.reportRef ? workspaceBase + '/' + session.snapshot.reportRef : '/api/expert/runs/' + encodeURIComponent(state.runId)
      const reply = await json<Progress>(base)
      if (reply.status !== 'done') throw new Error('该检测批次尚未完成')
      const files = reply.files || []
      const analysis = session.snapshot.reportRef ? await json<DetectorPacket>(base + '/analysis') : await readPacket(base, files)
      update(session, { analysis, files, status: '报告数据已刷新', error: '' })
    } catch (error) {
      update(session, { status: '', error: error instanceof Error ? error.message : '报告刷新失败' })
    }
  }
  return { ...state, start, resume, refreshReport }
}
