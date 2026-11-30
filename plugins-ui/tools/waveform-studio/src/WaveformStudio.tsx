import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

/**
 * CSV 数据可视化（多通道波形画图工具）。
 *
 * 设计参照内置波形页的好部分：
 *   - 多通道纵向堆叠，每个通道独立纵轴与单位，共用一条时间轴；
 *   - 时间轴显示 CSV 的真实时钟（meta.start + 偏移），不是从 00:00 起算；
 *   - 滚轮以光标为锚点缩放、拖动平移、全览。
 *
 * 检测交给 Detector V31（本插件不跑 patient_flow_v4）：
 *   - 「叠加事件表」读 reviewed_events.csv；
 *   - 或「运行检测」调 /api/expert/runs 后台跑，完成后自动叠加。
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
  start?: string
  channels?: string[]
  channel_units?: Record<string, string>
  gaps?: unknown[]
}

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

/** 默认展示的通道（按优先级挑，缺哪个跳过）。 */
const TRACK_CANDIDATES: RegExp[] = [
  /^气压1$/, /^气压2$/, /差压/, /控制压力/, /治疗压/, /^流量$/, /漏气/,
]

const COLORS = ['#2f7d6b', '#c9761f', '#8b8f96', '#b8860b', '#7a4fb5', '#1f5fa8', '#c0392b']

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

/** 把 meta.start（"2026-11-05 09:15:26"）当作本地时间，加上偏移秒数。 */
function makeClock(start: string | undefined) {
  const base = start ? Date.parse(start.replace(' ', 'T')) : NaN
  return (seconds: number): string => {
    if (!Number.isFinite(base)) {
      const total = Math.max(0, Math.floor(seconds))
      return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
    }
    const at = new Date(base + seconds * 1000)
    return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}:${String(at.getSeconds()).padStart(2, '0')}`
  }
}

const PLOT_LEFT = 58
const PLOT_RIGHT = 986
const TRACK_HEIGHT = 156
const TRACK_GAP = 18
const AXIS_HEIGHT = 26
const MIN_SPAN = 3

function pickTracks(channels: string[]): string[] {
  const chosen: string[] = []
  for (const pattern of TRACK_CANDIDATES) {
    const found = channels.find(name => pattern.test(name))
    if (found && !chosen.includes(found)) chosen.push(found)
    if (chosen.length >= 6) break
  }
  if (!chosen.length) chosen.push(...channels.slice(0, 3))
  return chosen
}

export function WaveformStudio() {
  const [meta, setMeta] = useState<Meta>()
  const [tracks, setTracks] = useState<string[]>([])
  const [hidden, setHidden] = useState<string[]>([])
  const [series, setSeries] = useState<Series>()
  const [viewport, setViewport] = useState<{ from: number; to: number }>({ from: 0, to: 60 })
  const [marks, setMarks] = useState<Mark[]>([])
  const [markSource, setMarkSource] = useState('')
  const [selected, setSelected] = useState(-1)
  const [busy, setBusy] = useState<'import' | 'wave' | 'scan' | ''>('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [dragging, setDragging] = useState(false)
  const [hover, setHover] = useState<{ ratio: number; time: number }>()
  const [runInfo, setRunInfo] = useState<{ status: string; elapsed: number; log: string[] }>()
  const [mode, setMode] = useState<'light' | 'fast' | 'deep'>('light')

  const csvRef = useRef<HTMLInputElement>(null)
  const markRef = useRef<HTMLInputElement>(null)
  const plotRef = useRef<SVGSVGElement>(null)
  const dragRef = useRef<{ x: number; from: number; to: number }>()
  const requestRef = useRef(0)
  const bytesRef = useRef<ArrayBuffer>()

  const duration = meta?.duration ?? 0
  const clock = useMemo(() => makeClock(meta?.start), [meta?.start])
  const shown = useMemo(() => tracks.filter(name => !hidden.includes(name)), [tracks, hidden])

  const loadWave = useCallback(async (target: Meta, names: string[], from: number, to: number) => {
    if (!names.length) return
    const ticket = ++requestRef.current
    setBusy('wave')
    try {
      const query = new URLSearchParams({
        start: String(Math.max(0, from)),
        end: String(Math.min(target.duration ?? to, to)),
        pixels: '1800',
      })
      for (const name of names) query.append('channel', name)
      const data = await call<Series>(`/api/wave?${query.toString()}`)
      if (ticket !== requestRef.current) return
      setSeries(data)
    } finally {
      if (ticket === requestRef.current) setBusy('')
    }
  }, [])

  useEffect(() => {
    if (!meta || !shown.length) return
    const timer = window.setTimeout(() => {
      void loadWave(meta, shown, viewport.from, viewport.to).catch(failure => {
        setError(failure instanceof Error ? failure.message : '读取波形失败')
      })
    }, 140)
    return () => window.clearTimeout(timer)
  }, [meta, shown, viewport, loadWave])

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
      const picked = pickTracks(data.channels ?? [])
      setMeta(data)
      setTracks(picked)
      setHidden([])
      const span = data.duration ?? 60
      setViewport({ from: 0, to: span })
      await loadWave(data, picked, 0, span)
      setNotice(`${data.name ?? file.name} · ${(data.duration ?? 0).toFixed(1)} 秒 · ${picked.length} 个通道`)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '导入失败')
      setMeta(undefined); setSeries(undefined)
    } finally {
      setBusy('')
    }
  }, [busy, loadWave])

  const importMarks = useCallback(async (file: File) => {
    try {
      const parsed = parseCsv(await file.text()).map(toMark).filter((item): item is Mark => item !== undefined)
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
      const started = await call<{ id: string }>('/api/expert/runs', {
        method: 'POST',
        headers: {
          'Content-Type': 'text/csv',
          'X-Filename': encodeURIComponent(meta.name || 'recording.csv'),
          'X-Mode': mode,
        },
        body: bytesRef.current,
      })
      const poll = async (): Promise<void> => {
        const status = await call<{ status: string; elapsed: number; log?: string[]; error?: string }>(
          `/api/expert/runs/${started.id}`)
        setRunInfo({ status: status.status, elapsed: status.elapsed ?? 0, log: status.log ?? [] })
        if (status.status === 'running') { window.setTimeout(() => { void poll() }, 1200); return }
        if (status.status === 'failed') { setError(status.error || 'Detector 未能完成'); setBusy(''); return }
        const packet = await call<{ events: Record<string, string>[] }>(`/api/expert/runs/${started.id}/events`)
        const parsed = (packet.events ?? []).map(toMark).filter((item): item is Mark => item !== undefined)
        setMarks(parsed); setMarkSource(`Detector · ${mode}`)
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

  const chart = useMemo(() => {
    if (!series || !shown.length) return undefined
    const span = viewport.to - viewport.from || 1
    const width = PLOT_RIGHT - PLOT_LEFT
    const perColumn = span / width
    const height = shown.length * (TRACK_HEIGHT + TRACK_GAP) - TRACK_GAP + AXIS_HEIGHT
    const x = (value: number) => PLOT_LEFT + ((value - viewport.from) / span) * width
    const tracksView = shown.map((name, index) => {
      const points = series.series[name] ?? []
      const columns = new Map<number, { min: number; max: number }>()
      let min = Infinity
      let max = -Infinity
      for (const [at, value] of points) {
        if (typeof value !== 'number' || !Number.isFinite(value)) continue
        if (value < min) min = value
        if (value > max) max = value
        if (at < viewport.from || at > viewport.to) continue
        const column = Math.round((at - viewport.from) / perColumn)
        const current = columns.get(column)
        if (current) {
          if (value < current.min) current.min = value
          if (value > current.max) current.max = value
        } else columns.set(column, { min: value, max: value })
      }
      if (!Number.isFinite(min) || !Number.isFinite(max)) { min = 0; max = 1 }
      if (min === max) { min -= 0.5; max += 0.5 }
      const pad = (max - min) * 0.08
      min -= pad; max += pad
      const top = index * (TRACK_HEIGHT + TRACK_GAP)
      const y = (value: number) => top + TRACK_HEIGHT - ((value - min) / (max - min)) * TRACK_HEIGHT
      // 每个点覆盖的时间 < 1.5 秒（放大后）就画连续折线；整夜跨度按列取最小/最大画竖线。
      const secondsPerPoint = span / Math.max(1, points.length)
      const sparse = secondsPerPoint < 1.5
      let path = ''
      if (sparse) {
        let pen = false
        for (const [at, value] of points) {
          if (typeof value !== 'number' || !Number.isFinite(value)) { pen = false; continue }
          if (at < viewport.from || at > viewport.to) continue
          path += `${pen ? ' L' : ' M'}${x(at).toFixed(1)},${y(value).toFixed(1)}`
          pen = true
        }
      }
      const bars = sparse ? [] : [...columns.entries()].map(([column, range]) => ({
        x: PLOT_LEFT + column, top: y(range.max), bottom: y(range.min),
      }))
      const ticks = [0, 0.5, 1].map(part => {
        const value = max - (max - min) * part
        return { value, y: top + TRACK_HEIGHT * part }
      })
      return {
        name, top, y, bars, path, ticks,
        unit: meta?.channel_units?.[name] ?? '',
        color: COLORS[tracks.indexOf(name) % COLORS.length],
      }
    })
    return { x, tracks: tracksView, height, width }
  }, [meta, series, shown, tracks, viewport])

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

  const pan = useCallback((delta: number) => {
    const span = viewport.to - viewport.from
    let from = viewport.from + delta
    let to = from + span
    if (from < 0) { to -= from; from = 0 }
    if (to > duration) { from -= to - duration; to = duration }
    setViewport({ from: Math.max(0, from), to: Math.max(MIN_SPAN, to) })
  }, [duration, viewport])

  const focusMark = useCallback((index: number) => {
    setSelected(index)
    const mark = marks[index]
    if (!mark) return
    const margin = Math.max(5, (mark.end - mark.start) * 1.2)
    setViewport({ from: Math.max(0, mark.start - margin), to: Math.min(duration, mark.end + margin) })
  }, [duration, marks])

  const current = selected >= 0 ? marks[selected] : undefined
  const legend = useMemo(() => {
    const counts = new Map<string, number>()
    for (const mark of marks) {
      const key = mark.durationClass || 'unknown'
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return counts
  }, [marks])

  return <div className="waveform-studio"
    onDragOver={event => { event.preventDefault(); setDragging(true) }}
    onDragLeave={() => setDragging(false)}
    data-dragging={dragging ? 'true' : undefined}
    onDrop={event => {
      event.preventDefault(); setDragging(false)
      const file = event.dataTransfer?.files?.[0]
      if (!file) return
      if (/event|review|事件|标记/.test(file.name)) void importMarks(file)
      else void importCsv(file)
    }}>

    <header className="ws-head">
      <div className="ws-title">
        <h1>CSV 数据可视化</h1>
        <p>多通道波形浏览 · 叠加 Detector 事件 · 工程波形，不作诊断依据</p>
      </div>
      <div className="ws-actions">
        <input ref={csvRef} type="file" accept=".csv" hidden
          onChange={event => { const file = event.target.files?.[0]; if (file) void importCsv(file); event.target.value = '' }} />
        <input ref={markRef} type="file" accept=".csv" hidden
          onChange={event => { const file = event.target.files?.[0]; if (file) void importMarks(file); event.target.value = '' }} />
        <button type="button" className="ws-btn" disabled={busy === 'import'}
          onClick={() => csvRef.current?.click()}>{busy === 'import' ? '导入中…' : '导入 CSV'}</button>
        <button type="button" className="ws-btn" onClick={() => markRef.current?.click()}>叠加事件表</button>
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
          <button type="button" className="ws-btn small" disabled={!meta}
            onClick={() => setViewport({ from: 0, to: duration || 60 })}>全览</button>
          <button type="button" className="ws-btn small" disabled={!meta} onClick={() => zoom(0.5)}>放大</button>
          <button type="button" className="ws-btn small" disabled={!meta} onClick={() => zoom(2)}>缩小</button>
          <button type="button" className="ws-btn small" disabled={!meta}
            onClick={() => pan(-(viewport.to - viewport.from) * 0.3)}>←</button>
          <button type="button" className="ws-btn small" disabled={!meta}
            onClick={() => pan((viewport.to - viewport.from) * 0.3)}>→</button>
          <span className="ws-span">{clock(viewport.from)} – {clock(viewport.to)}（{Math.round(viewport.to - viewport.from)} s）</span>
          {markSource && <span className="ws-badge">事件源：{markSource}（{marks.length}）</span>}
          {busy === 'wave' && <span className="ws-badge">读取中…</span>}
        </div>

        {tracks.length > 0 && <div className="ws-channels">
          {tracks.map((name, index) => {
            const off = hidden.includes(name)
            return <button key={name} type="button" className="ws-channel" data-off={off ? 'true' : undefined}
              onClick={() => setHidden(prev => off ? prev.filter(item => item !== name) : [...prev, name])}
              title={off ? '点击显示' : '点击隐藏'}>
              <i style={{ background: COLORS[index % COLORS.length] }} />
              {name}
            </button>
          })}
        </div>}

        <div className="ws-canvas">
          {!meta && <div className="ws-empty">
            <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M2 13h3l2-6 3 12 2.5-8 2 4h2.5l2-3h3" /></svg>
            <b>把 CSV 拖进来，或点「导入 CSV」</b>
            <span>多通道纵向排列；滚轮缩放、拖动平移；再叠加 Detector 的事件</span>
          </div>}
          {meta && !chart && <div className="ws-empty"><b>正在读取波形…</b></div>}
          {chart && <svg ref={plotRef} viewBox={`0 0 1000 ${chart.height}`} preserveAspectRatio="none" style={{ height: chart.height }}
            onWheel={event => {
              const rect = plotRef.current?.getBoundingClientRect()
              if (!rect) return
              const ratio = (event.clientX - rect.left) / rect.width
              zoom(event.deltaY > 0 ? 1.25 : 0.8, viewport.from + (viewport.to - viewport.from) * ratio)
            }}
            onPointerDown={event => {
              dragRef.current = { x: event.clientX, from: viewport.from, to: viewport.to }
              event.currentTarget.setPointerCapture(event.pointerId)
            }}
            onPointerUp={event => {
              dragRef.current = undefined
              event.currentTarget.releasePointerCapture(event.pointerId)
            }}
            onPointerMove={event => {
              const rect = plotRef.current?.getBoundingClientRect()
              if (!rect) return
              const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
              if (dragRef.current) {
                const perPixel = (dragRef.current.to - dragRef.current.from) / rect.width
                const moved = (dragRef.current.x - event.clientX) * perPixel
                pan(moved)
                return
              }
              setHover({ ratio, time: viewport.from + (viewport.to - viewport.from) * ratio })
            }}
            onPointerLeave={() => { dragRef.current = undefined; setHover(undefined) }}>

            {chart.tracks.map(track => <g key={track.name}>
              <rect x={PLOT_LEFT} y={track.top} width={PLOT_RIGHT - PLOT_LEFT} height={TRACK_HEIGHT}
                fill="transparent" stroke="currentColor" strokeOpacity=".08" />
              {track.ticks.map((tick, index) => <g key={index}>
                <text x={PLOT_LEFT - 6} y={tick.y + 3.5} textAnchor="end" fontSize="9.5"
                  fontFamily="Consolas, monospace" fill="currentColor" opacity=".55">
                  {Math.abs(tick.value) >= 100 ? tick.value.toFixed(0) : tick.value.toFixed(1)}
                </text>
              </g>)}
              <text x={PLOT_LEFT - 6} y={track.top + 12} textAnchor="end" fontSize="9.5"
                fill="currentColor" opacity=".45">{track.unit}</text>
              <g stroke={track.color} strokeWidth="1" vectorEffect="non-scaling-stroke">
                {track.path
                  ? <path d={track.path} fill="none" strokeWidth="1.2" strokeLinejoin="round" />
                  : track.bars.map(bar => <line key={bar.x} x1={bar.x} x2={bar.x} y1={bar.top} y2={bar.bottom} />)}
              </g>
              <text x={PLOT_RIGHT - 4} y={track.top + 12} textAnchor="end" fontSize="10"
                fill={track.color} opacity=".9">{track.name}</text>
            </g>)}

            {marks.map((mark, index) => {
              if (mark.end < viewport.from || mark.start > viewport.to) return null
              const left = Math.max(PLOT_LEFT, chart.x(mark.start))
              const right = Math.min(PLOT_RIGHT, chart.x(mark.end))
              const active = index === selected
              const device = mark.cause === 'device_associated'
              const color = device ? 'var(--ws-amber, #b7791f)' : 'var(--ws-accent, #2f7d6b)'
              return <g key={index} onClick={() => focusMark(index)} style={{ cursor: 'pointer' }}>
                <rect x={left} y={0} width={Math.max(2, right - left)} height={chart.height - AXIS_HEIGHT}
                  fill={color} fillOpacity={active ? 0.14 : 0.06}
                  stroke={color} strokeWidth={active ? 1.6 : 1}
                  strokeDasharray={mark.durationClass === 'truncated' ? '3 3'
                    : mark.durationClass === 'short' ? '6 4' : undefined} />
              </g>
            })}

            {hover && <line x1={PLOT_LEFT + (PLOT_RIGHT - PLOT_LEFT) * hover.ratio}
              x2={PLOT_LEFT + (PLOT_RIGHT - PLOT_LEFT) * hover.ratio}
              y1={0} y2={chart.height - AXIS_HEIGHT} stroke="currentColor" strokeWidth="1" opacity=".28" />}

            <g fill="currentColor" opacity=".55" fontSize="10" fontFamily="Consolas, monospace">
              {[0, 0.2, 0.4, 0.6, 0.8, 1].map(part => <text key={part}
                x={PLOT_LEFT + (PLOT_RIGHT - PLOT_LEFT) * part} y={chart.height - 6}
                textAnchor={part === 0 ? 'start' : part === 1 ? 'end' : 'middle'}>
                {clock(viewport.from + (viewport.to - viewport.from) * part)}
              </text>)}
            </g>
            {hover && <text x={Math.min(PLOT_RIGHT - 70, PLOT_LEFT + (PLOT_RIGHT - PLOT_LEFT) * hover.ratio + 5)}
              y={12} fontSize="10.5" fontFamily="Consolas, monospace" fill="currentColor" opacity=".8">
              {clock(hover.time)}
            </text>}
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
            点「叠加事件表」读入 Detector 的 <code>reviewed_events.csv</code>，或直接点「运行检测」。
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
