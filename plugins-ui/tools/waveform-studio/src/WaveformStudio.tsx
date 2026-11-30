import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

/**
 * CSV 数据可视化（波形画图工具）。
 *
 * 定位：日常"看图"的主入口。检测交给 Detector V31，本工具负责把 CSV 画清楚，
 * 并把 Detector 的事件叠加到图上。
 *
 * 数据来源：
 *   GET  /api/open                 导入 CSV（裸字节 + X-Filename）→ 元信息
 *   GET  /api/wave                 按视口取点（start/end/channel/pixels）
 *   POST /api/expert/runs          运行 Detector（可选）→ 事件 + 标记
 *   GET  /api/expert/runs/{id}/events
 *   本地导入 reviewed_events.csv    已有检测结果直接叠加，不必重跑
 *
 * 交互：滚轮缩放（以光标为锚点）、拖动平移、全览、跳转到事件、悬停读数。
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

type Mark = {
  type: string
  start: number
  end: number
  duration: number
  durationClass: string
  cause: string
  flags: string[]
  raw: Record<string, string>
}

const CLASS_LABEL: Record<string, string> = {
  complete: '完整 >10s',
  short: '≤10s 辅助',
  truncated: '边界截断',
}

function api(): Bridge | undefined {
  return (window as unknown as { somnusApi?: Bridge }).somnusApi
}

async function call<T>(path: string, init?: Parameters<Bridge['request']>[1]): Promise<T> {
  const bridge = api()
  if (!bridge) throw new Error('Somnus 接口桥未就绪')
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

/** 解析 Detector 的 reviewed_events.csv（浏览器端，容忍 BOM 与引号）。 */
function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  const source = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i]
    if (quoted) {
      if (ch === '"') {
        if (source[i + 1] === '"') { field += '"'; i += 1 } else quoted = false
      } else field += ch
      continue
    }
    if (ch === '"') { quoted = true; continue }
    if (ch === ',') { row.push(field); field = ''; continue }
    if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; continue }
    if (ch === '\r') continue
    field += ch
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row) }
  if (!rows.length) return []
  const header = rows[0].map(name => name.trim())
  return rows.slice(1)
    .filter(values => values.some(value => value !== ''))
    .map(values => Object.fromEntries(header.map((name, index) => [name, values[index] ?? ''])))
}

function toMark(row: Record<string, string>): Mark | undefined {
  const start = Number(row.start_s)
  const end = Number(row.end_s)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return undefined
  const duration = Number(row.duration_s)
  return {
    type: row.type || 'event',
    start,
    end,
    duration: Number.isFinite(duration) ? duration : end - start,
    durationClass: row.duration_class || '',
    cause: row.cause || '',
    flags: (row.quality_flags || row.review_flags || '').split(/[;,]/).map(v => v.trim()).filter(Boolean),
    raw: row,
  }
}

function clock(seconds: number): string {
  if (!Number.isFinite(seconds)) return '—'
  const total = Math.max(0, Math.floor(seconds))
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

const PLOT = { width: 1000, height: 320, left: 12, right: 988, top: 14, bottom: 286 }
const MIN_SPAN = 3

export function WaveformStudio() {
  const [meta, setMeta] = useState<Meta>()
  const [channel, setChannel] = useState<string>()
  const [series, setSeries] = useState<Series>()
  const [viewport, setViewport] = useState<{ from: number; to: number }>({ from: 0, to: 60 })
  const [marks, setMarks] = useState<Mark[]>([])
  const [markSource, setMarkSource] = useState('')
  const [selected, setSelected] = useState(-1)
  const [busy, setBusy] = useState<'import' | 'wave' | 'scan' | ''>('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [dragging, setDragging] = useState(false)
  const [hover, setHover] = useState<{ x: number; time: number; value: number | null }>()
  const [runInfo, setRunInfo] = useState<{ status: string; elapsed: number; log: string[] }>()
  const [mode, setMode] = useState<'light' | 'fast' | 'deep'>('light')

  const csvRef = useRef<HTMLInputElement>(null)
  const markRef = useRef<HTMLInputElement>(null)
  const plotRef = useRef<SVGSVGElement>(null)
  const dragRef = useRef<{ x: number; from: number; to: number }>()
  const requestRef = useRef(0)
  const bytesRef = useRef<ArrayBuffer>()

  const duration = meta?.duration ?? 0

  const loadWave = useCallback(async (target: Meta, name: string, from: number, to: number) => {
    const ticket = ++requestRef.current
    setBusy('wave')
    try {
      const query = new URLSearchParams({
        start: String(Math.max(0, from)), end: String(Math.min(target.duration ?? to, to)),
        channel: name, pixels: '2400',
      })
      const data = await call<Series>(`/api/wave?${query.toString()}`)
      if (ticket !== requestRef.current) return
      setSeries(data)
    } finally {
      if (ticket === requestRef.current) setBusy('')
    }
  }, [])

  /** 视口变化后取数（拖拽时延后，避免每帧请求）。 */
  useEffect(() => {
    if (!meta || !channel) return
    const timer = window.setTimeout(() => {
      void loadWave(meta, channel, viewport.from, viewport.to).catch(failure => {
        setError(failure instanceof Error ? failure.message : '读取波形失败')
      })
    }, 120)
    return () => window.clearTimeout(timer)
  }, [meta, channel, viewport, loadWave])

  const importCsv = useCallback(async (file: File) => {
    if (busy === 'scan') return
    setBusy('import'); setError(''); setNotice(''); setMarks([]); setMarkSource(''); setSelected(-1)
    try {
      const bytes = await file.arrayBuffer()
      bytesRef.current = bytes
      const data = await call<Meta>('/api/open', {
        method: 'POST',
        headers: { 'Content-Type': 'text/csv', 'X-Filename': encodeURIComponent(file.name) },
        body: bytes,
      })
      const first = data.channels?.[0]
      setMeta(data)
      setChannel(first)
      const span = data.duration ?? 60
      setViewport({ from: 0, to: span })
      if (first) await loadWave(data, first, 0, span)
      setNotice(`${data.name ?? file.name} · ${clock(data.duration ?? 0)} · ${(data.channels ?? []).length} 通道`)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '导入失败')
      setMeta(undefined); setSeries(undefined)
    } finally {
      setBusy('')
    }
  }, [busy, loadWave])

  const importMarks = useCallback(async (file: File) => {
    try {
      const rows = parseCsv(await file.text())
      const parsed = rows.map(toMark).filter((item): item is Mark => item !== undefined)
      setMarks(parsed)
      setMarkSource(file.name)
      setSelected(parsed.length ? 0 : -1)
      setError('')
      setNotice(parsed.length ? `已叠加 ${parsed.length} 个事件（${file.name}）` : '该文件里没有可识别的事件行')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '读取事件文件失败')
    }
  }, [])

  const runDetector = useCallback(async () => {
    if (!meta || busy) return
    setBusy('scan'); setError(''); setNotice('')
    setRunInfo({ status: 'running', elapsed: 0, log: [] })
    try {
      const response = await call<{ id: string }>('/api/expert/runs', {
        method: 'POST',
        headers: {
          'Content-Type': 'text/csv',
          'X-Filename': encodeURIComponent(meta.name || 'recording.csv'),
          'X-Mode': mode,
        },
        body: bytesRef.current,
      })
      const poll = async (): Promise<void> => {
        const status = await call<{
          status: string; elapsed: number; log?: string[]; error?: string
        }>(`/api/expert/runs/${response.id}`)
        setRunInfo({ status: status.status, elapsed: status.elapsed ?? 0, log: status.log ?? [] })
        if (status.status === 'running') { window.setTimeout(() => { void poll() }, 1200); return }
        if (status.status === 'failed') {
          setError(status.error || 'Detector 未能完成')
          setBusy('')
          return
        }
        const packet = await call<{ events: Record<string, string>[] }>(`/api/expert/runs/${response.id}/events`)
        const parsed = (packet.events ?? []).map(toMark).filter((item): item is Mark => item !== undefined)
        setMarks(parsed)
        setMarkSource(`Detector · ${mode}`)
        setSelected(parsed.length ? 0 : -1)
        setNotice(`Detector 完成：${parsed.length} 段保留事件`)
        setBusy('')
      }
      void poll()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '启动 Detector 失败')
      setRunInfo(undefined)
      setBusy('')
    }
  }, [busy, meta, mode])

  const points = useMemo(() => (series && channel ? series.series[channel] ?? [] : []), [series, channel])

  const geometry = useMemo(() => {
    const values: number[] = []
    for (const point of points) if (typeof point[1] === 'number' && Number.isFinite(point[1])) values.push(point[1])
    if (!values.length) return undefined
    let min = Math.min(...values)
    let max = Math.max(...values)
    if (min === max) { min -= 0.5; max += 0.5 }
    const pad = (max - min) * 0.08
    min -= pad; max += pad
    const span = viewport.to - viewport.from || 1
    const x = (value: number) => PLOT.left + ((value - viewport.from) / span) * (PLOT.right - PLOT.left)
    const y = (value: number) => PLOT.bottom - ((value - min) / (max - min)) * (PLOT.bottom - PLOT.top)
    let d = ''
    let pen = false
    for (const [at, value] of points) {
      if (typeof value !== 'number' || !Number.isFinite(value)) { pen = false; continue }
      if (at < viewport.from - span || at > viewport.to + span) continue
      d += `${pen ? ' L' : ' M'}${x(at).toFixed(1)},${y(value).toFixed(1)}`
      pen = true
    }
    return { d, x, y, min, max }
  }, [points, viewport])

  const zoom = useCallback((factor: number, anchor?: number) => {
    const span = viewport.to - viewport.from
    const target = Math.min(Math.max(span * factor, MIN_SPAN), Math.max(duration, MIN_SPAN))
    const pivot = anchor ?? (viewport.from + viewport.to) / 2
    const ratio = (pivot - viewport.from) / (span || 1)
    let from = pivot - target * ratio
    let to = from + target
    if (from < 0) { to -= from; from = 0 }
    if (to > duration) { from -= to - duration; to = duration }
    setViewport({ from: Math.max(0, from), to: Math.min(duration, Math.max(to, MIN_SPAN)) })
  }, [duration, viewport])

  const pan = useCallback((deltaSeconds: number) => {
    const span = viewport.to - viewport.from
    let from = viewport.from + deltaSeconds
    let to = from + span
    if (from < 0) { to -= from; from = 0 }
    if (to > duration) { from -= to - duration; to = duration }
    setViewport({ from: Math.max(0, from), to: Math.max(MIN_SPAN, to) })
  }, [duration, viewport])

  const focusMark = useCallback((index: number) => {
    setSelected(index)
    const mark = marks[index]
    if (!mark) return
    const margin = Math.max(6, (mark.end - mark.start) * 0.8)
    setViewport({ from: Math.max(0, mark.start - margin), to: Math.min(duration, mark.end + margin) })
  }, [duration, marks])

  const onWheel = useCallback((event: React.WheelEvent<SVGSVGElement>) => {
    if (!plotRef.current) return
    const rect = plotRef.current.getBoundingClientRect()
    const ratio = (event.clientX - rect.left) / rect.width
    const anchor = viewport.from + (viewport.to - viewport.from) * ratio
    zoom(event.deltaY > 0 ? 1.25 : 0.8, anchor)
  }, [viewport, zoom])

  const onPointerMove = useCallback((event: React.PointerEvent<SVGSVGElement>) => {
    const rect = plotRef.current?.getBoundingClientRect()
    if (!rect) return
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
    const time = viewport.from + (viewport.to - viewport.from) * ratio
    if (dragRef.current) {
      const secondsPerPixel = (dragRef.current.to - dragRef.current.from) / rect.width
      const moved = (dragRef.current.x - event.clientX) * secondsPerPixel
      setViewport({ from: dragRef.current.from + moved, to: dragRef.current.to + moved })
      return
    }
    let nearest: number | null = null
    let best = Infinity
    for (const [at, value] of points) {
      if (typeof value !== 'number') continue
      const distance = Math.abs(at - time)
      if (distance < best) { best = distance; nearest = value }
    }
    setHover({ x: ratio * rect.width, time, value: best < 2 ? nearest : null })
  }, [points, viewport])

  const legend = useMemo(() => {
    const counts = new Map<string, number>()
    for (const mark of marks) {
      const key = mark.durationClass || 'unknown'
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return counts
  }, [marks])

  const current = selected >= 0 ? marks[selected] : undefined

  return <div className="waveform-studio"
    onDragOver={event => { event.preventDefault(); setDragging(true) }}
    onDragLeave={() => setDragging(false)}
    data-dragging={dragging ? 'true' : undefined}
    onDrop={event => {
      event.preventDefault(); setDragging(false)
      const file = event.dataTransfer?.files?.[0]
      if (!file) return
      if (file.name.toLowerCase().endsWith('.csv') && /event|review|检测|事件/.test(file.name)) void importMarks(file)
      else void importCsv(file)
    }}>

    <header className="ws-head">
      <div className="ws-title">
        <h1>CSV 数据可视化</h1>
        <p>导入 CSV 看波形 · 叠加 Detector 事件与标记 · 工程波形，不作诊断依据</p>
      </div>
      <div className="ws-actions">
        <input ref={csvRef} type="file" accept=".csv" hidden
          onChange={event => { const file = event.target.files?.[0]; if (file) void importCsv(file); event.target.value = '' }} />
        <input ref={markRef} type="file" accept=".csv" hidden
          onChange={event => { const file = event.target.files?.[0]; if (file) void importMarks(file); event.target.value = '' }} />
        <button type="button" className="ws-btn" disabled={busy === 'import'}
          onClick={() => csvRef.current?.click()}>{busy === 'import' ? '导入中…' : '导入 CSV'}</button>
        <button type="button" className="ws-btn" onClick={() => markRef.current?.click()}
          title="叠加已有检测结果（reviewed_events.csv）">叠加事件表</button>
        <label className="ws-mode">检测
          <select value={mode} onChange={event => setMode(event.target.value as typeof mode)}>
            <option value="light">轻量</option>
            <option value="fast">快速</option>
            <option value="deep">深度</option>
          </select>
        </label>
        <button type="button" className="ws-btn primary" disabled={!meta || busy !== ''}
          onClick={() => void runDetector()}>{busy === 'scan' ? 'Detector 运行中…' : '运行检测'}</button>
      </div>
    </header>

    {error && <p className="ws-error" role="alert">{error}</p>}
    {!error && notice && <p className="ws-notice" role="status">{notice}</p>}

    <div className="ws-body">
      <section className="ws-main">
        <div className="ws-toolbar">
          <button type="button" className="ws-btn small" disabled={!meta} onClick={() => setViewport({ from: 0, to: duration || 60 })}>全览</button>
          <button type="button" className="ws-btn small" disabled={!meta} onClick={() => zoom(0.5)}>放大</button>
          <button type="button" className="ws-btn small" disabled={!meta} onClick={() => zoom(2)}>缩小</button>
          <button type="button" className="ws-btn small" disabled={!meta} onClick={() => pan(-(viewport.to - viewport.from) * 0.3)}>←</button>
          <button type="button" className="ws-btn small" disabled={!meta} onClick={() => pan((viewport.to - viewport.from) * 0.3)}>→</button>
          <span className="ws-span">{clock(viewport.from)} – {clock(viewport.to)}（{Math.round(viewport.to - viewport.from)} s）</span>
          {meta && (meta.channels ?? []).length > 1 && <label className="ws-mode">通道
            <select value={channel ?? ''} onChange={event => {
              setChannel(event.target.value)
              if (meta) void loadWave(meta, event.target.value, viewport.from, viewport.to)
            }}>
              {(meta.channels ?? []).map(name => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>}
          {markSource && <span className="ws-badge">事件源：{markSource}（{marks.length}）</span>}
          {busy === 'wave' && <span className="ws-badge">读取中…</span>}
        </div>

        <div className="ws-canvas">
          {!meta && <div className="ws-empty">
            <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M2 13h3l2-6 3 12 2.5-8 2 4h2.5l2-3h3" /></svg>
            <b>把 CSV 拖进来，或点「导入 CSV」</b>
            <span>滚轮缩放、拖动平移；再点「叠加事件表」或「运行检测」把标记叠上来</span>
          </div>}
          {meta && !geometry && <div className="ws-empty"><b>正在读取波形…</b></div>}
          {geometry && meta && <svg ref={plotRef} viewBox={`0 0 ${PLOT.width} ${PLOT.height}`} preserveAspectRatio="none"
            onWheel={onWheel}
            onPointerDown={event => {
              dragRef.current = { x: event.clientX, from: viewport.from, to: viewport.to }
              event.currentTarget.setPointerCapture(event.pointerId)
            }}
            onPointerUp={event => {
              dragRef.current = undefined
              event.currentTarget.releasePointerCapture(event.pointerId)
            }}
            onPointerMove={onPointerMove}
            onPointerLeave={() => { dragRef.current = undefined; setHover(undefined) }}>
            <g stroke="currentColor" strokeWidth="1" opacity=".07">
              {[0, 1, 2, 3, 4].map(index => {
                const y = PLOT.top + ((PLOT.bottom - PLOT.top) / 4) * index
                return <line key={index} x1={PLOT.left} x2={PLOT.right} y1={y} y2={y} />
              })}
            </g>
            {marks.map((mark, index) => {
              if (mark.end < viewport.from || mark.start > viewport.to) return null
              const left = Math.max(PLOT.left, geometry.x(mark.start))
              const right = Math.min(PLOT.right, geometry.x(mark.end))
              const active = index === selected
              const hatch = mark.durationClass === 'truncated'
              const device = mark.cause === 'device_associated'
              return <g key={index} onClick={() => focusMark(index)} style={{ cursor: 'pointer' }}>
                <rect x={left} y={PLOT.top} width={Math.max(2, right - left)} height={PLOT.bottom - PLOT.top}
                  fill={device ? 'var(--ws-amber, #b7791f)' : 'var(--ws-accent, #2f7d6b)'}
                  fillOpacity={active ? 0.18 : 0.08}
                  stroke={device ? 'var(--ws-amber, #b7791f)' : 'var(--ws-accent, #2f7d6b)'}
                  strokeWidth={active ? 1.8 : 1}
                  strokeDasharray={hatch ? '3 3' : mark.durationClass === 'short' ? '6 4' : undefined} />
              </g>
            })}
            <path d={geometry.d} fill="none" stroke="var(--ws-accent, #2f7d6b)" strokeWidth="1.4"
              strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            {hover && <g>
              <line x1={PLOT.left + hover.x} x2={PLOT.left + hover.x} y1={PLOT.top} y2={PLOT.bottom}
                stroke="currentColor" strokeWidth="1" opacity=".3" />
              <text x={Math.min(PLOT.right - 120, PLOT.left + hover.x + 6)} y={PLOT.top + 12}
                fontSize="10.5" fontFamily="Consolas, monospace" fill="currentColor" opacity=".75">
                {clock(hover.time)}{hover.value === null ? '' : ` · ${hover.value.toFixed(3)}`}
              </text>
            </g>}
            <g fill="currentColor" opacity=".5" fontSize="10" fontFamily="Consolas, monospace">
              {[0, 0.25, 0.5, 0.75, 1].map(part => <text key={part}
                x={PLOT.left + (PLOT.right - PLOT.left) * part} y={PLOT.height - 6}
                textAnchor={part === 0 ? 'start' : part === 1 ? 'end' : 'middle'}>
                {clock(viewport.from + (viewport.to - viewport.from) * part)}
              </text>)}
            </g>
          </svg>}
        </div>

        <div className="ws-list-head">
          <h2>事件</h2>
          <span className="ws-legend">
            {[...legend.entries()].map(([key, count]) =>
              <em key={key} className={'ws-chip ws-chip-' + (key || 'unknown')}>{CLASS_LABEL[key] ?? key} {count}</em>)}
            {marks.length === 0 && <em className="ws-chip">未叠加</em>}
          </span>
        </div>
        <div className="ws-list">
          {!marks.length && <p className="ws-list-empty">
            导入波形后，可点「叠加事件表」读入 Detector 的 <code>reviewed_events.csv</code>，或直接点「运行检测」。
          </p>}
          {marks.map((mark, index) => <button key={index} type="button" className="ws-event"
            aria-selected={index === selected} onClick={() => focusMark(index)}>
            <span className="ws-event-time">{clock(mark.start)}–{clock(mark.end)}</span>
            <span className="ws-event-type">
              {mark.type === 'near_absent' ? '气流近乎消失' : mark.type === 'reduced' ? '气流减弱' : mark.type}
              <em className={'ws-chip small ws-chip-' + (mark.durationClass || 'unknown')}>
                {CLASS_LABEL[mark.durationClass] ?? '未分类'}
              </em>
              {mark.cause === 'device_associated' && <em className="ws-chip small ws-chip-device">设备相关</em>}
            </span>
            <span className="ws-event-dur">{mark.duration.toFixed(1)} s</span>
          </button>)}
        </div>

        {runInfo && runInfo.log.length > 0 && <details className="ws-log">
          <summary>Detector 日志 · {runInfo.status} · {runInfo.elapsed}s</summary>
          <pre>{runInfo.log.join('\n')}</pre>
        </details>}
      </section>

      <aside className="ws-panel" aria-label="事件详情">
        {!current && <div className="ws-panel-empty">
          <b>未选择事件</b>
          <span>点画布上的色块或下方列表里的任意一条，图会跳到该段并显示字段。</span>
        </div>}
        {current && <>
          <div className="ws-panel-head">
            <h2>{current.type === 'near_absent' ? '气流近乎消失' : current.type === 'reduced' ? '气流减弱' : current.type}</h2>
            <p>{current.raw.candidate_id ?? '—'}</p>
          </div>
          <dl className="ws-kv">
            <div><dt>起点</dt><dd>{current.start.toFixed(2)} s · {clock(current.start)}</dd></div>
            <div><dt>终点</dt><dd>{current.end.toFixed(2)} s · {clock(current.end)}</dd></div>
            <div><dt>时长</dt><dd>{current.duration.toFixed(1)} s</dd></div>
            <div><dt>时长分类</dt><dd>{CLASS_LABEL[current.durationClass] ?? current.durationClass ?? '—'}</dd></div>
            <div><dt>归因</dt><dd>{current.cause === 'device_associated' ? 'device_associated（伴随设备变化）' : current.cause || '—'}</dd></div>
          </dl>
          {current.flags.length > 0 && <div className="ws-group">
            <h3>可核查标记</h3>
            <div className="ws-flags">
              {current.flags.map(flag => <span key={flag} className="ws-flag">{flag}</span>)}
            </div>
          </div>}
          <div className="ws-group">
            <h3>其余字段</h3>
            <dl className="ws-kv">
              {Object.entries(current.raw)
                .filter(([key]) => !['type', 'start_s', 'end_s', 'duration_s', 'duration_class', 'cause', 'candidate_id', 'quality_flags', 'review_flags'].includes(key))
                .filter(([, value]) => value !== '')
                .slice(0, 14)
                .map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}
            </dl>
          </div>
        </>}
        <p className="ws-foot">检测与结论来自 Detector V31；本工具只负责画图与叠加标记，不作诊断依据。</p>
      </aside>
    </div>
  </div>
}
