import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

/**
 * 波形查看器（新版）—— 手动导入 + Detector V31 审核。
 *
 * 分工（见 docs/DETECTOR_V31_INTEGRATION.md 阶段一）：
 *   波形显示：Somnus 自己的 /api/open + /api/wave（同一份 CSV，按秒解析）
 *   检测：Detector V31 子进程（POST /api/expert/runs），不经过 patient_flow_v4
 *
 * 接口：
 *   POST /api/open                  裸 CSV 字节 + X-Filename
 *   GET  /api/wave                  start/end/channel/pixels
 *   POST /api/expert/runs           裸 CSV 字节 + X-Filename + X-Mode → {id,status}
 *   GET  /api/expert/runs/{id}      状态 + 日志尾部
 *   GET  /api/expert/runs/{id}/events        reviewed_events.csv 行
 *   GET  /api/expert/runs/{id}/report        comparison.html（iframe 展示）
 */

type BridgeResponse = { status: number; body: ArrayBuffer }
type Bridge = {
  request(path: string, init?: {
    method?: string; headers?: Record<string, string>; body?: unknown
  }): Promise<BridgeResponse>
  origin?(): Promise<string>
}

type Meta = { file_id: string; name?: string; duration?: number; channels?: string[]; gaps?: unknown }
type Series = { series: Record<string, [number, number | null, number][]>; start: number; end: number }

type ExpertStatus = {
  id: string
  status: 'running' | 'done' | 'failed'
  mode: string
  error?: string
  elapsed?: number
  log?: string[]
  report?: boolean
  files?: string[]
  file?: string
}

type ExpertEvent = Record<string, string>

const MODES = [
  { value: 'light', label: '轻量（不调用模型）' },
  { value: 'fast', label: '快速（未解决候选交模型）' },
  { value: 'deep', label: '深度（候选交模型取证）' },
] as const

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

const FIELD_LABELS: Record<string, string> = {
  type: '类型',
  start_s: '起点（秒）',
  end_s: '终点（秒）',
  duration_s: '时长（秒）',
  duration_class: '时长分类',
  cause: '归因',
  status: '状态',
  event_status: '事件状态',
  candidate_id: '候选编号',
  candidate_origin: '候选来源',
  decision_source: '决策来源',
  reviewer: '复核者',
  reason: '理由',
  flow_reference_amplitude: '参考振幅',
  flow_interval_amplitude: '区间振幅',
  flow_excursion_remaining_fraction: '剩余幅度',
  flow_rms_remaining_fraction: '剩余 RMS',
  max_leak: '漏气峰值',
  max_raw_leak: '原始漏气峰值',
  pressure_command: '压力指令',
  duration_lower_bound_s: '保守下界（秒）',
  verification_code: '核验代码',
  is_main_count: '计入正式事件',
  is_event: '是事件',
}

const CLASS_TEXT: Record<string, string> = {
  complete: '完整（>10 秒，计入事件）',
  short: '≤10 秒（仅辅助，不计事件）',
  truncated: '边界截断（仅报告可见部分）',
}

function clock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—'
  const total = Math.floor(seconds)
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

function num(value: string | undefined): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : NaN
}

const PLOT = { width: 1000, height: 300, left: 10, right: 990, top: 12, bottom: 268 }

export function WaveformStudio() {
  const [meta, setMeta] = useState<Meta>()
  const [wave, setWave] = useState<Series>()
  const [channel, setChannel] = useState<string>()
  const [busy, setBusy] = useState<'import' | 'scan' | ''>('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [dragging, setDragging] = useState(false)
  const [mode, setMode] = useState<'light' | 'fast' | 'deep'>('light')
  const [run, setRun] = useState<ExpertStatus>()
  const [events, setEvents] = useState<ExpertEvent[]>([])
  const [selected, setSelected] = useState<number>(-1)
  const [origin, setOrigin] = useState('')
  const [showReport, setShowReport] = useState(false)
  const fileRef = useRef<{ name: string; bytes: ArrayBuffer }>()
  const inputRef = useRef<HTMLInputElement>(null)
  const pollRef = useRef<number>()

  useEffect(() => {
    void api()?.origin?.().then(setOrigin).catch(() => setOrigin(''))
    return () => { if (pollRef.current) window.clearTimeout(pollRef.current) }
  }, [])

  const loadWave = useCallback(async (info: Meta, target?: string) => {
    const name = target ?? info.channels?.[0]
    if (!name) throw new Error('该文件没有可用通道')
    const query = new URLSearchParams({
      start: '0', end: String(info.duration ?? 0), channel: name, pixels: '1800',
    })
    setWave(await call<Series>(`/api/wave?${query.toString()}`))
    setChannel(name)
  }, [])

  const importFile = useCallback(async (file: File) => {
    if (busy) return
    setBusy('import'); setError(''); setNotice(''); setEvents([]); setSelected(-1); setRun(undefined)
    setWave(undefined); setShowReport(false)
    try {
      const bytes = await file.arrayBuffer()
      fileRef.current = { name: file.name, bytes }
      const data = await call<Meta>('/api/open', {
        method: 'POST',
        headers: { 'Content-Type': 'text/csv', 'X-Filename': encodeURIComponent(file.name) },
        body: bytes,
      })
      setMeta(data)
      await loadWave(data)
      const gaps = Array.isArray(data.gaps) ? data.gaps.length : 0
      setNotice(`已载入 ${data.name ?? file.name}：${clock(data.duration ?? 0)} · ${(data.channels ?? []).length} 通道${gaps ? ` · ${gaps} 处缺口` : ''}`)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '导入失败')
      setMeta(undefined)
    } finally {
      setBusy('')
    }
  }, [busy, loadWave])

  const poll = useCallback((runId: string) => {
    pollRef.current = window.setTimeout(async () => {
      try {
        const status = await call<ExpertStatus>(`/api/expert/runs/${runId}`)
        setRun(status)
        if (status.status === 'running') { poll(runId); return }
        if (status.status === 'failed') setError(status.error || 'Detector 未能完成')
        if (status.status === 'done') {
          const packet = await call<{ events: ExpertEvent[] }>(`/api/expert/runs/${runId}/events`)
          setEvents(packet.events ?? [])
          setSelected(packet.events?.length ? 0 : -1)
          setNotice(`Detector 审核完成（${status.elapsed ?? '—'} 秒）：保留 ${packet.events?.length ?? 0} 段`)
        }
        setBusy('')
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : '查询任务失败')
        setBusy('')
      }
    }, 1200)
  }, [])

  const scan = useCallback(async () => {
    if (!meta || busy) return
    const file = fileRef.current
    if (!file) { setError('请重新导入 CSV'); return }
    setBusy('scan'); setError(''); setNotice(''); setEvents([]); setSelected(-1); setShowReport(false)
    try {
      const started = await call<ExpertStatus>('/api/expert/runs', {
        method: 'POST',
        headers: {
          'Content-Type': 'text/csv',
          'X-Filename': encodeURIComponent(file.name),
          'X-Mode': mode,
        },
        body: file.bytes,
      })
      setRun(started)
      setNotice('Detector 已开始审核…')
      poll(started.id)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '启动 Detector 失败')
      setBusy('')
    }
  }, [busy, meta, mode, poll])

  const points = useMemo(() => (wave && channel ? wave.series[channel] ?? [] : []), [wave, channel])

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
    const x = (value: number) => PLOT.left + ((value - wave.start) / span) * (PLOT.right - PLOT.left)
    const y = (value: number) => PLOT.bottom - ((value - min) / (max - min)) * (PLOT.bottom - PLOT.top)
    let d = ''
    let pen = false
    for (const [at, value] of points) {
      if (typeof value !== 'number' || !Number.isFinite(value)) { pen = false; continue }
      d += `${pen ? ' L' : ' M'}${x(at).toFixed(1)},${y(value).toFixed(1)}`
      pen = true
    }
    return { d, x }
  }, [wave, points])

  const current = selected >= 0 ? events[selected] : undefined
  const reportUrl = run && run.status === 'done' && origin ? `${origin}/api/expert/runs/${run.id}/report` : ''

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
        <p>手动导入 CSV · 检测由 Detector V31 执行 · 仅工程波形，不作诊断依据</p>
      </div>
      <div className="ws-actions">
        <input ref={inputRef} type="file" accept=".csv" hidden
          onChange={event => { const file = event.target.files?.[0]; if (file) void importFile(file); event.target.value = '' }} />
        <button type="button" className="ws-btn" disabled={busy !== ''} onClick={() => inputRef.current?.click()}>
          {busy === 'import' ? '正在导入…' : '导入 CSV'}
        </button>
        <label className="ws-mode">检测
          <select value={mode} disabled={busy !== ''} onChange={event => setMode(event.target.value as typeof mode)}>
            {MODES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </label>
        <button type="button" className="ws-btn primary" disabled={!meta || busy !== ''} onClick={() => void scan()}>
          {busy === 'scan' ? 'Detector 审核中…' : '开始检测'}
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
            {run && <span className={'ws-run ws-run-' + run.status}>
              {run.status === 'running' ? `Detector 运行中 · ${run.elapsed ?? 0}s` : run.status === 'done' ? `已完成 · ${run.elapsed ?? 0}s` : '审核失败'}
            </span>}
          </> : <span>尚未导入文件</span>}
        </div>

        <div className="ws-canvas">
          {!meta && <div className="ws-empty">
            <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M2 13h3l2-6 3 12 2.5-8 2 4h2.5l2-3h3" /></svg>
            <b>把 CSV 拖到这里，或点「导入 CSV」</b>
            <span>导入后自动读取波形；点「开始检测」交给 Detector 审核</span>
          </div>}
          {meta && !geometry && <div className="ws-empty"><b>正在读取波形…</b></div>}
          {geometry && <svg viewBox={`0 0 ${PLOT.width} ${PLOT.height}`} preserveAspectRatio="none" aria-label="波形">
            <g stroke="currentColor" strokeWidth="1" opacity=".07">
              {[0, 1, 2, 3, 4].map(index => {
                const y = PLOT.top + ((PLOT.bottom - PLOT.top) / 4) * index
                return <line key={index} x1={PLOT.left} x2={PLOT.right} y1={y} y2={y} />
              })}
            </g>
            {events.map((item, index) => {
              const start = num(item.start_s)
              const end = num(item.end_s)
              if (!Number.isFinite(start) || !Number.isFinite(end)) return null
              const active = index === selected
              return <rect key={index}
                x={geometry.x(start)} y={PLOT.top}
                width={Math.max(2, geometry.x(end) - geometry.x(start))}
                height={PLOT.bottom - PLOT.top}
                fill="currentColor" fillOpacity={active ? 0.12 : 0.05}
                stroke="currentColor" strokeWidth={active ? 1.6 : 1} strokeDasharray="5 4"
                strokeOpacity={active ? 0.9 : 0.45}
                onClick={() => setSelected(index)}
                style={{ cursor: 'pointer', color: 'var(--ws-accent, #2f7d6b)' }} />
            })}
            <path d={geometry.d} fill="none" stroke="var(--ws-accent, #2f7d6b)" strokeWidth="1.4"
              strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            <g fill="currentColor" opacity=".5" fontSize="10" fontFamily="Consolas, monospace">
              {[0, 0.25, 0.5, 0.75, 1].map(part => {
                const from = wave?.start ?? 0
                const to = wave?.end ?? 0
                return <text key={part} x={PLOT.left + (PLOT.right - PLOT.left) * part} y={PLOT.height - 6}
                  textAnchor={part === 0 ? 'start' : part === 1 ? 'end' : 'middle'}>{clock(from + (to - from) * part)}</text>
              })}
            </g>
          </svg>}
        </div>

        <div className="ws-list-head">
          <h2>Detector 保留事件</h2>
          <span>{events.length} 项</span>
        </div>
        <div className="ws-list">
          {!events.length && <p className="ws-list-empty">
            {meta ? '尚未检测。选好模式后点右上角「开始检测」。' : '导入文件后可开始检测。'}
          </p>}
          {events.map((item, index) => <button key={index} type="button"
            className="ws-event" aria-selected={index === selected} onClick={() => setSelected(index)}>
            <span className="ws-event-time">{clock(num(item.start_s))}–{clock(num(item.end_s))}</span>
            <span className="ws-event-type">{item.type === 'near_absent' ? '气流近乎消失' : item.type === 'reduced' ? '气流减弱' : item.type ?? '事件'}</span>
            <span className="ws-event-dur">{Number.isFinite(num(item.duration_s)) ? num(item.duration_s).toFixed(1) + ' s' : '—'}</span>
          </button>)}
        </div>

        {run?.log && run.log.length > 0 && <details className="ws-log">
          <summary>Detector 日志（{run.log.length} 行）</summary>
          <pre>{run.log.join('\n')}</pre>
        </details>}

        {run?.status === 'done' && <div className="ws-report">
          <button type="button" className="ws-btn" onClick={() => setShowReport(value => !value)}>
            {showReport ? '收起完整报告' : '打开完整报告（comparison.html）'}
          </button>
          {!showReport && <span className="ws-report-hint">报告 5 MB 级，展开前不加载</span>}
        </div>}
        {showReport && reportUrl && <div className="ws-iframe-box">
          <iframe src={reportUrl} title="Detector 完整报告" />
          <p className="ws-report-hint">若上方空白，报告文件在 <code>{run?.id}</code> 任务目录里，可用「导出」下载或本地打开。</p>
        </div>}
      </section>

      <aside className="ws-panel" aria-label="事件证据">
        {!current && <div className="ws-panel-empty">
          <b>未选择事件</b>
          <span>先导入 CSV 并运行 Detector，然后在左侧点选一段保留事件。</span>
        </div>}
        {current && <>
          <div className="ws-panel-head">
            <h2>{current.type === 'near_absent' ? '气流近乎消失' : current.type === 'reduced' ? '气流减弱' : current.type ?? '事件'}</h2>
            <p>{current.candidate_id ?? '—'}</p>
          </div>
          <dl className="ws-kv">
            <div><dt>起点</dt><dd>{num(current.start_s).toFixed(2)} s · {clock(num(current.start_s))}</dd></div>
            <div><dt>终点</dt><dd>{num(current.end_s).toFixed(2)} s · {clock(num(current.end_s))}</dd></div>
            <div><dt>时长</dt><dd>{num(current.duration_s).toFixed(1)} s</dd></div>
            <div><dt>时长分类</dt><dd>{CLASS_TEXT[current.duration_class] ?? current.duration_class ?? '—'}</dd></div>
            <div><dt>归因</dt><dd>{current.cause === 'device_associated' ? 'device_associated（伴随设备变化）' : current.cause ?? '—'}</dd></div>
          </dl>
          {current.cause === 'device_associated' && <p className="ws-flag">
            该气流变化与设备压力/漏气变化同时出现；不能据此认定患者生理异常，也不证明因果。
          </p>}

          <div className="ws-group">
            <h3>Detector 证据字段</h3>
            <dl className="ws-kv">
              {Object.entries(current)
                .filter(([key]) => !['type', 'start_s', 'end_s', 'duration_s', 'duration_class', 'cause', 'candidate_id'].includes(key))
                .filter(([, value]) => value !== '' && value !== undefined)
                .slice(0, 18)
                .map(([key, value]) => <div key={key}>
                  <dt>{FIELD_LABELS[key] ?? key}</dt>
                  <dd>{value}</dd>
                </div>)}
            </dl>
          </div>
        </>}
        <p className="ws-foot">检测由 Detector V31 执行；口径见其 README。工程波形证据，不作诊断依据。</p>
      </aside>
    </div>
  </div>
}
