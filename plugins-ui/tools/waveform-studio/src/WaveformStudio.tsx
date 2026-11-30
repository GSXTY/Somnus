import { useCallback, useMemo, useRef, useState } from 'react'

/**
 * 波形查看器（新版）。
 *
 * 与内置波形页完全独立：本插件自己完成"手动导入 → 取波形 → 筛查 → 逐事件看证据"，
 * 只调用本机服务的公开接口（经 window.somnusApi 桥，不直接 fetch 跨源）：
 *   POST /api/open   裸 CSV 字节 + X-Filename        → meta{file_id,name,duration,channels,gaps}
 *   GET  /api/wave   start/end/channel/pixels        → {series:{通道:[[x,y,index],…]},start,end}
 *   POST /api/detect {file_id,start,end,min_duration} → {events:[…],settings,warnings}
 *
 * 数字与口径全部来自接口，界面不推断、不补值；未导入时显示空态。
 */

type BridgeResponse = { status: number; body: ArrayBuffer }
type Bridge = {
  request(path: string, init?: {
    method?: string; headers?: Record<string, string>; body?: unknown
  }): Promise<BridgeResponse>
}

type Meta = {
  file_id: string
  name?: string
  duration?: number
  channels?: string[]
  gaps?: unknown
  encoding?: string
}

type Series = {
  series: Record<string, [number, number | null, number][]>
  start: number
  end: number
}

type EventItem = {
  id: string
  start: number
  end: number
  type?: string
  status?: string
  detection_version?: string
  detection_profile?: string
  detection_window_seconds?: number
  detection_min_duration?: number
  evidence?: Record<string, unknown>
  note?: string
}

type DetectResult = {
  events?: EventItem[]
  settings?: Record<string, unknown>
  warnings?: string[]
  eligible_seconds?: number
}

function api(): Bridge | undefined {
  return (window as unknown as { somnusApi?: Bridge }).somnusApi
}

async function call<T>(path: string, init?: Parameters<Bridge['request']>[1]): Promise<T> {
  const bridge = api()
  if (!bridge) throw new Error('Somnus 接口桥未就绪，请从 Somnus 客户端打开')
  const response = await bridge.request(path, init)
  const text = new TextDecoder().decode(response.body)
  let data: unknown = {}
  if (text) {
    try { data = JSON.parse(text) } catch { throw new Error('接口返回了非 JSON 内容') }
  }
  if (response.status < 200 || response.status >= 300) {
    const message = (data as { error?: string })?.error
    throw new Error(typeof message === 'string' ? message : `请求失败（${response.status}）`)
  }
  return data as T
}

const META_LABELS: Record<string, string> = {
  start: '起点',
  end: '终点',
  duration: '时长',
  score: '评分',
  ratio: '幅度比例',
  threshold: '阈值',
  reference: '参考',
  baseline: '基线',
  min_duration: '最短时长',
  window_seconds: '窗口',
  trials: '试探次数',
  method: '方法',
  side: '侧',
  reason: '原因',
  review_flags: '复核标记',
  user_confirmed_patient_flow: '用户确认患者流量',
  clinical_scoring: '临床计分',
  hypopnea_confirmation: '低通气确认',
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '—'
    return Number.isInteger(value) ? String(value) : String(Math.round(value * 1000) / 1000)
  }
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (Array.isArray(value)) return value.length ? value.map(formatValue).join('、') : '—'
  if (typeof value === 'object') {
    const text = JSON.stringify(value)
    return text.length > 140 ? `${text.slice(0, 137)}…` : text
  }
  return String(value)
}

function clock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—'
  const total = Math.floor(seconds)
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function seconds(value: number | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? `${value.toFixed(1)} s` : '—'
}

const PLOT = { width: 1000, height: 300, left: 10, right: 990, top: 12, bottom: 268 }

export function WaveformStudio() {
  const [meta, setMeta] = useState<Meta>()
  const [wave, setWave] = useState<Series>()
  const [channel, setChannel] = useState<string>()
  const [events, setEvents] = useState<EventItem[]>([])
  const [selected, setSelected] = useState<string>()
  const [busy, setBusy] = useState<'import' | 'scan' | ''>('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [dragging, setDragging] = useState(false)
  const [warnings, setWarnings] = useState<string[]>([])
  const inputRef = useRef<HTMLInputElement>(null)

  const loadWave = useCallback(async (info: Meta, target?: string) => {
    const name = target ?? info.channels?.[0]
    if (!name) throw new Error('该文件没有可用通道')
    const query = new URLSearchParams({
      start: '0',
      end: String(info.duration ?? 0),
      channel: name,
      pixels: '1800',
    })
    const data = await call<Series>(`/api/wave?${query.toString()}`)
    setWave(data)
    setChannel(name)
  }, [])

  const importFile = useCallback(async (file: File) => {
    if (busy) return
    setBusy('import'); setError(''); setNotice(''); setEvents([]); setSelected(''); setWave(undefined); setWarnings([])
    try {
      const buffer = await file.arrayBuffer()
      const data = await call<Meta>('/api/open', {
        method: 'POST',
        headers: { 'Content-Type': 'text/csv', 'X-Filename': encodeURIComponent(file.name) },
        body: buffer,
      })
      setMeta(data)
      await loadWave(data)
      const gaps = Array.isArray(data.gaps) ? data.gaps.length : 0
      setNotice(`已载入 ${data.name ?? file.name}：${clock(data.duration ?? 0)} · ${(data.channels ?? []).length} 通道${gaps ? ` · ${gaps} 处采样缺口` : ''}`)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '导入失败')
      setMeta(undefined)
    } finally {
      setBusy('')
    }
  }, [busy, loadWave])

  const scan = useCallback(async () => {
    if (!meta || busy) return
    setBusy('scan'); setError(''); setNotice('')
    try {
      const result = await call<DetectResult>('/api/detect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // profile 必传：后端在写入扫描记录时要读 result['settings']['profile']。
        body: JSON.stringify({
          file_id: meta.file_id,
          start: 0,
          end: meta.duration ?? 0,
          min_duration: 10,
          profile: 'patient_flow_v4',
        }),
      })
      const list = (result.events ?? []).slice().sort((a, b) => a.start - b.start)
      setEvents(list)
      setWarnings(result.warnings ?? [])
      setSelected(list[0]?.id)
      setNotice(list.length ? `筛查完成：${list.length} 个候选（仅工程波形，不作诊断）` : '筛查完成：本次范围内没有候选')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '筛查失败')
    } finally {
      setBusy('')
    }
  }, [busy, meta])

  const points = useMemo(() => {
    if (!wave || !channel) return []
    return wave.series[channel] ?? []
  }, [wave, channel])

  const geometry = useMemo(() => {
    if (!wave) return undefined
    const values: number[] = []
    for (const point of points) if (typeof point[1] === 'number' && Number.isFinite(point[1])) values.push(point[1])
    if (!values.length) return undefined
    let min = Math.min(...values)
    let max = Math.max(...values)
    if (min === max) { min -= 0.5; max += 0.5 }
    const pad = (max - min) * 0.08
    min -= pad; max += pad
    const span = wave.end - wave.start || 1
    const x = (secondsValue: number) => PLOT.left + ((secondsValue - wave.start) / span) * (PLOT.right - PLOT.left)
    const y = (value: number) => PLOT.bottom - ((value - min) / (max - min)) * (PLOT.bottom - PLOT.top)
    let d = ''
    let pen = false
    for (const [at, value] of points) {
      if (typeof value !== 'number' || !Number.isFinite(value)) { pen = false; continue }
      d += `${pen ? ' L' : ' M'}${x(at).toFixed(1)},${y(value).toFixed(1)}`
      pen = true
    }
    return { d, x, min, max, span }
  }, [wave, points])

  const selectedEvent = events.find(item => item.id === selected)

  return <div className="waveform-studio"
    onDragOver={event => { event.preventDefault(); if (!busy) setDragging(true) }}
    onDragLeave={() => setDragging(false)}
    onDrop={event => {
      event.preventDefault(); setDragging(false)
      const file = event.dataTransfer?.files?.[0]
      if (file) void importFile(file)
    }}
    data-dragging={dragging ? 'true' : undefined}>

    <header className="ws-head">
      <div className="ws-title">
        <h1>波形查看器</h1>
        <p>手动导入 CSV · 事件列表与逐事件证据 · 仅工程波形，不作诊断依据</p>
      </div>
      <div className="ws-actions">
        <input ref={inputRef} type="file" accept=".csv" hidden
          onChange={event => { const file = event.target.files?.[0]; if (file) void importFile(file); event.target.value = '' }} />
        <button type="button" className="ws-btn" disabled={busy !== ''} onClick={() => inputRef.current?.click()}>
          {busy === 'import' ? '正在导入…' : '导入 CSV'}
        </button>
        <button type="button" className="ws-btn primary" disabled={!meta || busy !== ''} onClick={() => void scan()}>
          {busy === 'scan' ? '筛查中…' : '开始筛查'}
        </button>
      </div>
    </header>

    {error && <p className="ws-error" role="alert">{error}</p>}
    {!error && notice && <p className="ws-notice" role="status">{notice}</p>}

    <div className="ws-body">
      <section className="ws-main">
        <div className="ws-meta">
          {meta ? <>
            <span><b>{meta.name ?? '未命名'}</b></span>
            <span>时长 {clock(meta.duration ?? 0)}</span>
            <span>通道 {(meta.channels ?? []).length}</span>
            {(meta.channels ?? []).length > 1 && <label>显示
              <select value={channel ?? ''} onChange={event => {
                const next = event.target.value
                setChannel(next)
                if (meta) void loadWave(meta, next).catch(failure => setError(failure instanceof Error ? failure.message : '读取失败'))
              }}>
                {(meta.channels ?? []).map(name => <option key={name} value={name}>{name}</option>)}
              </select>
            </label>}
          </> : <span>尚未导入文件</span>}
        </div>

        <div className="ws-canvas">
          {!meta && <div className="ws-empty">
            <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M2 13h3l2-6 3 12 2.5-8 2 4h2.5l2-3h3" /></svg>
            <b>把 CSV 拖到这里，或点「导入 CSV」</b>
            <span>导入后自动读取波形；点「开始筛查」生成候选事件</span>
          </div>}
          {meta && !geometry && <div className="ws-empty"><b>正在读取波形…</b></div>}
          {geometry && <svg viewBox={`0 0 ${PLOT.width} ${PLOT.height}`} preserveAspectRatio="none" aria-label="波形">
            <g stroke="currentColor" strokeWidth="1" opacity=".07">
              {[0, 1, 2, 3, 4].map(index => {
                const y = PLOT.top + ((PLOT.bottom - PLOT.top) / 4) * index
                return <line key={index} x1={PLOT.left} x2={PLOT.right} y1={y} y2={y} />
              })}
            </g>
            {events.map(item => {
              const active = item.id === selected
              return <rect key={item.id}
                x={geometry.x(item.start)} y={PLOT.top}
                width={Math.max(2, geometry.x(item.end) - geometry.x(item.start))}
                height={PLOT.bottom - PLOT.top}
                fill="currentColor" fillOpacity={active ? 0.12 : 0.05}
                stroke="currentColor" strokeWidth={active ? 1.6 : 1} strokeDasharray="5 4" strokeOpacity={active ? 0.9 : 0.45}
                onClick={() => setSelected(item.id)}
                style={{ cursor: 'pointer', color: 'var(--ws-accent, #2f7d6b)' }} />
            })}
            <path d={geometry.d} fill="none" stroke="var(--ws-accent, #2f7d6b)" strokeWidth="1.4"
              strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            <g fill="currentColor" opacity=".5" fontSize="10" fontFamily="Consolas, monospace">
              {[0, 0.25, 0.5, 0.75, 1].map(part => {
                const from = wave?.start ?? 0
                const to = wave?.end ?? 0
                const at = from + (to - from) * part
                return <text key={part} x={PLOT.left + (PLOT.right - PLOT.left) * part} y={PLOT.height - 6}
                  textAnchor={part === 0 ? 'start' : part === 1 ? 'end' : 'middle'}>{clock(at)}</text>
              })}
            </g>
          </svg>}
        </div>

        <div className="ws-list-head">
          <h2>候选事件</h2>
          <span>{events.length} 项</span>
        </div>
        <div className="ws-list">
          {!events.length && <p className="ws-list-empty">{meta ? '尚未筛查。点右上角「开始筛查」。' : '导入文件后可开始筛查。'}</p>}
          {events.map(item => <button key={item.id} type="button"
            className="ws-event" aria-selected={item.id === selected}
            onClick={() => setSelected(item.id)}>
            <span className="ws-event-time">{clock(item.start)}–{clock(item.end)}</span>
            <span className="ws-event-type">{item.type ?? '候选'}</span>
            <span className="ws-event-dur">{(item.end - item.start).toFixed(1)} s</span>
          </button>)}
        </div>
        {warnings.length > 0 && <ul className="ws-warn">
          {warnings.map(text => <li key={text}>{text}</li>)}
        </ul>}
      </section>

      <aside className="ws-panel" aria-label="事件证据">
        {!selectedEvent && <div className="ws-panel-empty">
          <b>未选择事件</b>
          <span>在左侧点选一个候选，查看它的时间、算法设置与原始证据。</span>
        </div>}
        {selectedEvent && <>
          <div className="ws-panel-head">
            <h2>{selectedEvent.type ?? '候选事件'}</h2>
            <p>{selectedEvent.id}</p>
          </div>
          <dl className="ws-kv">
            <div><dt>起点</dt><dd>{selectedEvent.start.toFixed(2)} s · {clock(selectedEvent.start)}</dd></div>
            <div><dt>终点</dt><dd>{selectedEvent.end.toFixed(2)} s · {clock(selectedEvent.end)}</dd></div>
            <div><dt>时长</dt><dd>{(selectedEvent.end - selectedEvent.start).toFixed(1)} s</dd></div>
            {selectedEvent.status && <div><dt>状态</dt><dd>{selectedEvent.status}</dd></div>}
          </dl>

          <div className="ws-group">
            <h3>检测设置</h3>
            <dl className="ws-kv">
              {selectedEvent.detection_version && <div><dt>算法版本</dt><dd>{selectedEvent.detection_version}</dd></div>}
              {selectedEvent.detection_profile && <div><dt>配置</dt><dd>{selectedEvent.detection_profile}</dd></div>}
              {typeof selectedEvent.detection_window_seconds === 'number' &&
                <div><dt>窗口</dt><dd>{selectedEvent.detection_window_seconds} s</dd></div>}
              {typeof selectedEvent.detection_min_duration === 'number' &&
                <div><dt>最短时长</dt><dd>{selectedEvent.detection_min_duration} s</dd></div>}
            </dl>
          </div>

          <div className="ws-group">
            <h3>原始证据</h3>
            {selectedEvent.evidence && Object.keys(selectedEvent.evidence).length > 0
              ? <dl className="ws-kv">
                {Object.entries(selectedEvent.evidence).map(([key, value]) => <div key={key}>
                  <dt>{META_LABELS[key] ?? key}</dt>
                  <dd>{formatValue(value)}</dd>
                </div>)}
              </dl>
              : <p className="ws-muted">该事件没有附带证据字段。</p>}
          </div>

          {selectedEvent.note && <div className="ws-group">
            <h3>备注</h3>
            <p className="ws-note">{selectedEvent.note}</p>
          </div>}
        </>}
        <p className="ws-foot">工程波形证据，不作诊断依据；候选事件不等于临床事件。</p>
      </aside>
    </div>
  </div>
}
