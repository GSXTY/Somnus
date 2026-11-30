import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  COLORS, lowerBound, makeClock, parseMarks, readDataset,
  type Dataset, type Mark,
} from './csvDataset'
import { OverviewStrip, WaveCanvas } from './WaveCanvas'

/**
 * CSV 数据可视化（多通道波形）。
 *
 * 绘图逻辑与 Detector V31 一致：
 *   - 读原始 CSV（GBK / UTF-8 自适应），第一列为时间（`YYYY-MM-DD HH:MM:SS`，整秒重复）；
 *   - 同一整秒内的多行按该秒实际行数均匀展开为亚秒时间（Detector 的时基约定）；
 *   - 全分辨率绘制：视口内每个像素列取最小/最大值，放大后点少时直接连折线。
 * 通道设计沿用内置波形页：顶部通道开关 + 每通道独立纵轴/单位 + 共享时钟轴。
 *
 * 检测不在本工具内进行：叠加 Detector 的 reviewed_events.csv，或调用 /api/expert/runs。
 */

const TRACK_HEIGHT = 156
const TRACK_GAP = 18
const AXIS_HEIGHT = 26

const MIN_SPAN = 0.5

/** 每个文件记住上次看的位置（按文件名+时长区分）。 */
const viewportKey = (name: string, seconds: number) => `somnus-waveview:${name}:${Math.round(seconds)}`

function readViewport(dataset: { name: string; duration: number }): { from: number; to: number } | undefined {
  try {
    const raw = window.localStorage.getItem(viewportKey(dataset.name, dataset.duration))
    if (!raw) return undefined
    const parsed = JSON.parse(raw) as { from?: number; to?: number }
    if (typeof parsed.from !== 'number' || typeof parsed.to !== 'number') return undefined
    if (!(parsed.to > parsed.from) || parsed.from < 0) return undefined
    return { from: parsed.from, to: Math.min(dataset.duration, parsed.to) }
  } catch { return undefined }
}

function saveViewport(dataset: { name: string; duration: number }, viewport: { from: number; to: number }) {
  try {
    window.localStorage.setItem(viewportKey(dataset.name, dataset.duration), JSON.stringify(viewport))
  } catch { /* 存储不可用时忽略 */ }
}

const CLASS_LABEL: Record<string, string> = {
  complete: '完整 >10s',
  short: '≤10s 辅助',
  truncated: '边界截断',
}


export function WaveformStudio() {
  const [dataset, setDataset] = useState<Dataset>()
  const [hidden, setHidden] = useState<string[]>([])
  const [order, setOrder] = useState<string[]>([])
  const [viewport, setViewport] = useState<{ from: number; to: number }>({ from: 0, to: 60 })
  const [marks, setMarks] = useState<Mark[]>([])
  const [markSource, setMarkSource] = useState('')
  const [selected, setSelected] = useState(-1)
  const [busy, setBusy] = useState<'import' | ''>('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [dragging, setDragging] = useState(false)
  const [hover, setHover] = useState<{ ratio: number; time: number }>()
  const [fullscreen, setFullscreen] = useState(false)
  const [plotWidth, setPlotWidth] = useState(1000)
  const canvasRef = useRef<HTMLDivElement>(null)

  const csvRef = useRef<HTMLInputElement>(null)
  const markRef = useRef<HTMLInputElement>(null)
  const plotRef = useRef<SVGSVGElement>(null)
  const dragRef = useRef<{ x: number; from: number; to: number }>()

  // 视口宽度按真实像素计算：viewBox 与实际宽度 1:1，避免非等比缩放导致线条发虚。
  useEffect(() => {
    const node = canvasRef.current
    if (!node) return
    const observer = new ResizeObserver(entries => {
      for (const entry of entries) setPlotWidth(Math.max(360, Math.round(entry.contentRect.width)))
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const duration = dataset?.duration ?? 0
  const clock = useMemo(() => makeClock(dataset?.start), [dataset?.start])
  const shown = useMemo(() => {
    const tracks = dataset?.tracks ?? []
    const ordered = order.length
      ? order.map(name => tracks.find(track => track.name === name)).filter((track): track is NonNullable<typeof track> => Boolean(track))
      : tracks
    const rest = tracks.filter(track => !ordered.some(item => item.name === track.name))
    return [...ordered, ...rest].filter(track => !hidden.includes(track.name))
  }, [dataset, hidden, order])

  const importCsv = useCallback(async (file: File) => {
    setBusy('import'); setError(''); setNotice(''); setMarks([]); setMarkSource(''); setSelected(-1)
    try {
      const parsed = await readDataset(file, text => setNotice(text))
      const data = parsed.dataset
      setDataset(data)
      setHidden([])
      setOrder(data.tracks.map(track => track.name))
      const saved = readViewport(data)
      setViewport(saved ?? { from: 0, to: data.duration || 60 })
      setNotice(`${data.name} · ${data.duration.toFixed(1)} 秒 · ${data.tracks.length} 个通道 · ${parsed.rows} 行 / ${(parsed.milliseconds / 1000).toFixed(1)} s 解析`)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '解析 CSV 失败')
      setDataset(undefined)
    } finally {
      setBusy('')
    }
  }, [])

  const importMarks = useCallback(async (file: File) => {
    try {
      const parsed = parseMarks(await file.text())
      setMarks(parsed); setMarkSource(file.name); setSelected(parsed.length ? 0 : -1)
      setError('')
      setNotice(parsed.length ? `已叠加 ${parsed.length} 个事件（${file.name}）` : '该文件里没有可识别的事件行')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '读取事件文件失败')
    }
  }, [])

  const plotLeft = 64
  const plotRight = Math.max(plotLeft + 120, plotWidth - 8)

  const chart = useMemo(() => {
    if (!dataset || !shown.length) return undefined
    const span = viewport.to - viewport.from || 1
    const width = plotRight - plotLeft
    const fromIndex = Math.max(0, lowerBound(dataset.times, viewport.from) - 1)
    const toIndex = Math.min(dataset.times.length, lowerBound(dataset.times, viewport.to) + 2)
    const height = shown.length * (TRACK_HEIGHT + TRACK_GAP) - TRACK_GAP + AXIS_HEIGHT
    const x = (value: number) => plotLeft + ((value - viewport.from) / span) * width

    const tracksView = shown.map(track => {
      const index = dataset.tracks.indexOf(track)
      const perColumn = new Map<number, { min: number; max: number }>()
      let min = Infinity
      let max = -Infinity
      let count = 0
      for (let i = fromIndex; i < toIndex; i += 1) {
        const value = track.values[i]
        if (!Number.isFinite(value)) continue
        if (value < min) min = value
        if (value > max) max = value
        count += 1
        const column = Math.round((dataset.times[i] - viewport.from) / span * width)
        const current = perColumn.get(column)
        if (current) {
          if (value < current.min) current.min = value
          if (value > current.max) current.max = value
        } else perColumn.set(column, { min: value, max: value })
      }
      if (!Number.isFinite(min) || !Number.isFinite(max)) { min = 0; max = 1 }
      if (min === max) { min -= 0.5; max += 0.5 }
      const pad = (max - min) * 0.08
      min -= pad; max += pad
      const top = shown.indexOf(track) * (TRACK_HEIGHT + TRACK_GAP)
      const y = (value: number) => top + TRACK_HEIGHT - ((value - min) / (max - min)) * TRACK_HEIGHT
      const sparse = count < width * 2
      let path = ''
      if (sparse) {
        let pen = false
        for (let i = fromIndex; i < toIndex; i += 1) {
          const value = track.values[i]
          if (!Number.isFinite(value)) { pen = false; continue }
          path += `${pen ? ' L' : ' M'}${x(dataset.times[i]).toFixed(2)},${y(value).toFixed(2)}`
          pen = true
        }
      }
      return {
        name: track.name, color: track.color, top, y, path,
        bars: sparse ? [] : [...perColumn.entries()].map(([column, range]) => ({
          x: plotLeft + column, top: y(range.max), bottom: y(range.min),
        })),
        ticks: [0, 0.5, 1].map(part => ({
          value: max - (max - min) * part, y: top + TRACK_HEIGHT * part,
        })),
        index,
      }
    })
    return { x, tracks: tracksView, height }
  }, [dataset, shown, viewport])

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
    const margin = Math.max(3, (mark.end - mark.start) * 1.5)
    setViewport({ from: Math.max(0, mark.start - margin), to: Math.min(duration, mark.end + margin) })
  }, [duration, marks])

  useEffect(() => {
    if (dataset) saveViewport(dataset, viewport)
  }, [dataset, viewport])

  const current = selected >= 0 ? marks[selected] : undefined
  const legend = useMemo(() => {
    const counts = new Map<string, number>()
    for (const mark of marks) counts.set(mark.durationClass || 'unknown', (counts.get(mark.durationClass || 'unknown') ?? 0) + 1)
    return counts
  }, [marks])

  return <div className="waveform-studio" data-full={fullscreen ? 'true' : undefined}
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
        <p>全分辨率波形 · 叠加 Detector 事件 · 工程波形，不作诊断依据</p>
      </div>
      <div className="ws-actions">
        <input ref={csvRef} type="file" accept=".csv" hidden
          onChange={event => { const file = event.target.files?.[0]; if (file) void importCsv(file); event.target.value = '' }} />
        <input ref={markRef} type="file" accept=".csv" hidden
          onChange={event => { const file = event.target.files?.[0]; if (file) void importMarks(file); event.target.value = '' }} />
        <button type="button" className="ws-btn" disabled={busy === 'import'}
          onClick={() => csvRef.current?.click()}>{busy === 'import' ? '解析中…' : '导入 CSV'}</button>
        <button type="button" className="ws-btn" onClick={() => markRef.current?.click()}>叠加事件表</button>
      </div>
    </header>

    {error && <p className="ws-error" role="alert">{error}</p>}
    {!error && notice && <p className="ws-notice" role="status">{notice}</p>}

    <div className="ws-body">
      <section className="ws-main">
        <div className="ws-toolbar">
          <button type="button" className="ws-btn small" disabled={!dataset}
            onClick={() => setViewport({ from: 0, to: duration || 60 })}>全览</button>
          <button type="button" className="ws-btn small" disabled={!dataset} onClick={() => zoom(0.5)}>放大</button>
          <button type="button" className="ws-btn small" disabled={!dataset} onClick={() => zoom(2)}>缩小</button>
          <button type="button" className="ws-btn small" disabled={!dataset}
            onClick={() => pan(-(viewport.to - viewport.from) * 0.3)}>←</button>
          <button type="button" className="ws-btn small" disabled={!dataset}
            onClick={() => pan((viewport.to - viewport.from) * 0.3)}>→</button>
          <span className="ws-span">{clock(viewport.from)} – {clock(viewport.to)}（{(viewport.to - viewport.from).toFixed(1)} s）</span>
          <button type="button" className="ws-btn small" onClick={() => setFullscreen(value => !value)}>
            {fullscreen ? '退出全屏' : '全屏看图'}
          </button>
          {markSource && <span className="ws-badge">事件源：{markSource}（{marks.length}）</span>}
        </div>

        {dataset && <div className="ws-channels">
          {dataset.tracks.map((track, index) => {
            const off = hidden.includes(track.name)
            return <button key={track.name} type="button" className="ws-channel" data-off={off ? 'true' : undefined}
              draggable
              onClick={() => setHidden(prev => off ? prev.filter(name => name !== track.name) : [...prev, track.name])}
              onDragStart={event => { event.dataTransfer.setData('text/plain', track.name); event.dataTransfer.effectAllowed = 'move' }}
              onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = 'move' }}
              onDrop={event => {
                event.preventDefault()
                const dragged = event.dataTransfer.getData('text/plain')
                if (!dragged || dragged === track.name) return
                setOrder(prev => {
                  const base = prev.length ? [...prev] : (dataset?.tracks ?? []).map(item => item.name)
                  const from = base.indexOf(dragged)
                  const to = base.indexOf(track.name)
                  if (from < 0 || to < 0) return base
                  base.splice(from, 1)
                  base.splice(to, 0, dragged)
                  return base
                })
              }}
              title={off ? '点击显示；拖动可排序' : '点击隐藏；拖动可排序'}>
              <i style={{ background: COLORS[index % COLORS.length] }} />
              {track.name}
            </button>
          })}
        </div>}

        {dataset && <OverviewStrip dataset={dataset} viewport={viewport}
          onSeek={center => {
            const span = viewport.to - viewport.from
            const half = span / 2
            const from = Math.max(0, Math.min(duration - span, center - half))
            setViewport({ from, to: from + span })
          }} />}

        <div className="ws-canvas" ref={canvasRef}>
          {!dataset && <div className="ws-empty">
            <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M2 13h3l2-6 3 12 2.5-8 2 4h2.5l2-3h3" /></svg>
            <b>把 CSV 拖进来，或点「导入 CSV」</b>
            <span>按原始采样全分辨率绘制（与 Detector 同一套时基）；滚轮缩放、拖动平移</span>
          </div>}
          {dataset && shown.length > 0 && <WaveCanvas
            dataset={dataset}
            tracks={shown}
            viewport={viewport}
            marks={marks}
            selected={selected}
            hoverRatio={hover?.ratio}
            clock={clock}
            onZoom={zoom}
            onPan={pan}
            onHover={ratio => setHover(ratio === undefined ? undefined : {
              ratio, time: viewport.from + (viewport.to - viewport.from) * ratio,
            })}
            onSelect={focusMark}
          />}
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
            点「叠加事件表」读入 Detector 的 <code>reviewed_events.csv</code>。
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
