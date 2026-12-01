import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { defaultChannels, parseReport, type ReportCandidate, type ReportData } from './reportData'

/**
 * Detector 报告查看器。
 *
 * 数据与处理完全来自 Detector 的 comparison.html（滤波、呼吸节律、候选与证据都是它算好的），
 * 本页只负责"看得更清楚"：多通道选择、缩放/平移、整段概览、事件定位与证据面板。
 * 不依赖 Somnus 后端，也不改内置波形页。
 */

const PAD_LEFT = 64
const PAD_RIGHT = 12
const PAD_TOP = 10
const PAD_BOTTOM = 4
const TRACK_HEIGHT = 150
const TRACK_GAP = 14
const AXIS_HEIGHT = 24
const MIN_SPAN = 1
const COLORS = ['#2f7d6b', '#c9761f', '#8b8f96', '#b8860b', '#7a4fb5', '#1f5fa8', '#c0392b', '#0e7490', '#7c3aed', '#a16207']

const CLASS_LABEL: Record<string, string> = {
  complete: '完整 >10s',
  short: '≤10s 辅助',
  truncated: '边界截断',
}

function clock(seconds: number): string {
  if (!Number.isFinite(seconds)) return '—'
  const total = Math.max(0, Math.floor(seconds))
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

function lowerBound(times: Float64Array, value: number): number {
  let lo = 0
  let hi = times.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (times[mid] < value) lo = mid + 1
    else hi = mid
  }
  return lo
}

export function DetectorReport() {
  const [report, setReport] = useState<ReportData>()
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [visible, setVisible] = useState<string[]>([])
  const [viewport, setViewport] = useState({ from: 0, to: 60 })
  const [selected, setSelected] = useState(-1)
  const [hoverRatio, setHoverRatio] = useState<number>()

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const dragRef = useRef<{ x: number; from: number; to: number }>()
  const [width, setWidth] = useState(1000)

  const shown = useMemo(() => {
    if (!report) return []
    return report.plots.filter(plot => visible.includes(plot.name))
  }, [report, visible])

  const totalHeight = Math.max(120, shown.length * (TRACK_HEIGHT + TRACK_GAP) - TRACK_GAP + AXIS_HEIGHT)

  const importReport = useCallback(async (file: File) => {
    setError(''); setStatus('正在解析报告…')
    try {
      const text = await file.text()
      const parsed = parseReport(text, file.name)
      setReport(parsed)
      setVisible(defaultChannels(parsed.plots))
      setViewport({ from: 0, to: parsed.duration || 60 })
      setSelected(parsed.candidates.length ? 0 : -1)
      setStatus(`${parsed.name} · ${parsed.duration.toFixed(1)} 秒 · ${parsed.plots.length} 个通道 · ${parsed.candidates.length} 段保留事件`)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '解析失败')
      setReport(undefined)
      setStatus('')
    }
  }, [])

  // 尺寸跟随
  useEffect(() => {
    const node = wrapRef.current
    if (!node) return
    const measure = () => setWidth(Math.max(320, node.clientWidth))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const draw = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas || !report) return
    const dpr = Math.min(window.devicePixelRatio || 1, 3)
    const pixelWidth = Math.round(width * dpr)
    const pixelHeight = Math.round(totalHeight * dpr)
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight
    canvas.style.height = `${totalHeight}px`
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, totalHeight)

    const span = viewport.to - viewport.from || 1
    const plotWidth = Math.max(1, width - PAD_LEFT - PAD_RIGHT)
    const x = (seconds: number) => PAD_LEFT + ((seconds - viewport.from) / span) * plotWidth
    const chartBottom = totalHeight - AXIS_HEIGHT

    shown.forEach((plot, index) => {
      const top = index * (TRACK_HEIGHT + TRACK_GAP)
      const dataHeight = TRACK_HEIGHT - PAD_TOP - PAD_BOTTOM
      const low = Number.isFinite(plot.yBounds[0]) ? plot.yBounds[0] : 0
      const high = Number.isFinite(plot.yBounds[1]) ? plot.yBounds[1] : 1
      const y = (value: number) => top + PAD_TOP + dataHeight - ((value - low) / (high - low || 1)) * dataHeight

      // 网格 + 纵轴
      ctx.strokeStyle = 'rgba(110,133,120,.16)'
      ctx.lineWidth = 1
      ctx.fillStyle = '#8fa89a'
      ctx.font = '10px Consolas, monospace'
      ctx.textAlign = 'right'
      ctx.textBaseline = 'middle'
      for (const part of [0, 0.5, 1]) {
        const at = Math.round(top + PAD_TOP + dataHeight * part) + 0.5
        ctx.beginPath(); ctx.moveTo(PAD_LEFT, at); ctx.lineTo(width - PAD_RIGHT, at); ctx.stroke()
        const value = high - (high - low) * part
        ctx.fillText(Math.abs(value) >= 100 ? value.toFixed(0) : value.toFixed(1), PAD_LEFT - 6, at)
      }

      // 逐像素列最小/最大 + 中点连线
      const color = COLORS[report.plots.indexOf(plot) % COLORS.length]
      const columns = new Map<number, { min: number; max: number }>()
      const lo = Math.max(0, lowerBound(plot.times, viewport.from) - 1)
      const hi = Math.min(plot.times.length, lowerBound(plot.times, viewport.to) + 2)
      for (let i = lo; i < hi; i += 1) {
        const value = plot.values[i]
        if (!Number.isFinite(value)) continue
        const column = Math.floor((plot.times[i] - viewport.from) / span * plotWidth)
        if (column < 0 || column > plotWidth) continue
        const slot = columns.get(column)
        if (slot) { if (value < slot.min) slot.min = value; if (value > slot.max) slot.max = value }
        else columns.set(column, { min: value, max: value })
      }
      const ordered = [...columns.entries()].sort((a, b) => a[0] - b[0])
      ctx.fillStyle = color
      for (const [column, range] of ordered) {
        const topY = y(range.max)
        ctx.fillRect(PAD_LEFT + column, topY, 1, Math.max(1, y(range.min) - topY))
      }
      if (ordered.length > 1) {
        ctx.beginPath()
        ordered.forEach(([column, range], order) => {
          const mid = (y(range.max) + y(range.min)) / 2
          const px = PAD_LEFT + column + 0.5
          if (order === 0) ctx.moveTo(px, mid)
          else ctx.lineTo(px, mid)
        })
        ctx.strokeStyle = color
        ctx.lineWidth = 1.1
        ctx.stroke()
      }

      ctx.fillStyle = color
      ctx.textAlign = 'right'
      ctx.textBaseline = 'top'
      ctx.font = '11px "Segoe UI", "Microsoft YaHei UI", sans-serif'
      ctx.fillText(plot.name, width - PAD_RIGHT - 2, top + 2)
    })

    // 采样缺口
    ctx.fillStyle = 'rgba(110,133,120,.16)'
    for (const [start, end] of report.missingSpans) {
      if (end < viewport.from || start > viewport.to) continue
      const left = Math.max(PAD_LEFT, x(start))
      const right = Math.min(width - PAD_RIGHT, x(end))
      ctx.fillRect(left, 0, Math.max(1, right - left), chartBottom)
    }

    // 被排除的线索（浅色）
    ctx.strokeStyle = 'rgba(192,57,43,.35)'
    ctx.setLineDash([2, 3])
    for (const lead of report.excluded) {
      if (lead.end < viewport.from || lead.start > viewport.to) continue
      const left = Math.max(PAD_LEFT, x(lead.start))
      const right = Math.min(width - PAD_RIGHT, x(lead.end))
      ctx.strokeRect(left + 0.5, 0.5, Math.max(1, right - left), chartBottom - 1)
    }
    ctx.setLineDash([])

    // 保留事件
    report.candidates.forEach((candidate, index) => {
      if (candidate.end < viewport.from || candidate.start > viewport.to) return
      const left = Math.max(PAD_LEFT, x(candidate.start))
      const right = Math.min(width - PAD_RIGHT, x(candidate.end))
      const active = index === selected
      const device = candidate.cause === 'device_associated'
      ctx.fillStyle = device ? (active ? 'rgba(183,121,31,.20)' : 'rgba(183,121,31,.09)')
        : (active ? 'rgba(47,125,107,.20)' : 'rgba(47,125,107,.09)')
      ctx.fillRect(left, 0, Math.max(2, right - left), chartBottom)
      ctx.strokeStyle = device ? '#b7791f' : '#2f7d6b'
      ctx.lineWidth = active ? 2 : 1.2
      ctx.setLineDash(candidate.durationClass === 'truncated' ? [3, 3] : candidate.durationClass === 'short' ? [6, 4] : [])
      ctx.strokeRect(left + 0.5, 0.5, Math.max(2, right - left) - 1, chartBottom - 1)
      ctx.setLineDash([])
      if (active) {
        ctx.fillStyle = device ? '#b7791f' : '#2f7d6b'
        ctx.font = '10px Consolas, monospace'
        ctx.textAlign = 'left'
        ctx.textBaseline = 'top'
        ctx.fillText(`${candidate.id} · ${(candidate.end - candidate.start).toFixed(1)}s`, left + 4, 4)
      }
    })

    // 光标 + 时间轴
    if (hoverRatio !== undefined) {
      const px = Math.round(PAD_LEFT + plotWidth * hoverRatio) + 0.5
      ctx.strokeStyle = 'rgba(110,133,120,.55)'
      ctx.lineWidth = 1
      ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, chartBottom); ctx.stroke()
      ctx.fillStyle = '#4f6a61'
      ctx.font = '10.5px Consolas, monospace'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'top'
      ctx.fillText(clock(viewport.from + span * hoverRatio), Math.min(width - 60, px + 5), 2)
    }
    ctx.fillStyle = '#8fa89a'
    ctx.font = '10px Consolas, monospace'
    ctx.textBaseline = 'alphabetic'
    for (const part of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
      const px = PAD_LEFT + plotWidth * part
      ctx.textAlign = part === 0 ? 'left' : part === 1 ? 'right' : 'center'
      ctx.fillText(clock(viewport.from + span * part), px, totalHeight - 7)
    }
  }, [hoverRatio, report, selected, shown, totalHeight, viewport, width])

  useEffect(() => { draw() }, [draw])

  const zoom = (factor: number, anchor?: number) => {
    if (!report) return
    const span = viewport.to - viewport.from
    const target = Math.min(Math.max(span * factor, MIN_SPAN), Math.max(report.duration, MIN_SPAN))
    const pivot = anchor ?? (viewport.from + viewport.to) / 2
    const ratio = (pivot - viewport.from) / (span || 1)
    let from = pivot - target * ratio
    let to = from + target
    if (from < 0) { to -= from; from = 0 }
    if (to > report.duration) { from -= to - report.duration; to = report.duration }
    setViewport({ from: Math.max(0, from), to: Math.max(Math.min(report.duration, to), MIN_SPAN) })
  }

  const ratioAt = (clientX: number) => {
    const rect = wrapRef.current?.getBoundingClientRect()
    if (!rect) return 0
    return Math.min(1, Math.max(0, (clientX - rect.left - PAD_LEFT) / Math.max(1, rect.width - PAD_LEFT - PAD_RIGHT)))
  }

  const current: ReportCandidate | undefined = selected >= 0 ? report?.candidates[selected] : undefined
  const funnel = report?.funnel as Record<string, unknown> | null | undefined

  return <div className="dr">
    <header className="dr-head">
      <div>
        <h1>Detector 报告</h1>
        <p>数据、滤波与呼吸节律统计均来自 Detector 报告；本页只负责显示</p>
      </div>
      <div className="dr-actions">
        <input ref={fileRef} type="file" accept=".html,.htm" hidden
          onChange={event => { const file = event.target.files?.[0]; if (file) void importReport(file); event.target.value = '' }} />
        <button type="button" className="dr-btn" onClick={() => fileRef.current?.click()}>导入 comparison.html</button>
      </div>
    </header>

    {error && <p className="dr-error" role="alert">{error}</p>}
    {!error && status && <p className="dr-status" role="status">{status}</p>}

    {report && <>
      <div className="dr-toolbar">
        <button type="button" className="dr-btn small"
          onClick={() => setViewport({ from: 0, to: report.duration })}>全览</button>
        <button type="button" className="dr-btn small" onClick={() => zoom(0.5)}>放大</button>
        <button type="button" className="dr-btn small" onClick={() => zoom(2)}>缩小</button>
        <button type="button" className="dr-btn small"
          onClick={() => { const size = viewport.to - viewport.from; setViewport(v => ({ from: Math.max(0, v.from - size * 0.3), to: Math.max(MIN_SPAN, v.to - size * 0.3) })) }}>←</button>
        <button type="button" className="dr-btn small"
          onClick={() => { const size = viewport.to - viewport.from; setViewport(v => ({ from: Math.min(report.duration - size, v.from + size * 0.3), to: Math.min(report.duration, v.to + size * 0.3) })) }}>→</button>
        <span className="dr-span">{clock(viewport.from)} – {clock(viewport.to)}（{(viewport.to - viewport.from).toFixed(1)} s）</span>
      </div>

      <div className="dr-channels">
        {report.plots.map((plot, index) => {
          const off = !visible.includes(plot.name)
          return <button key={plot.name} type="button" className="dr-chip" data-off={off ? 'true' : undefined}
            onClick={() => setVisible(prev => off ? [...prev, plot.name] : prev.filter(name => name !== plot.name))}>
            <i style={{ background: COLORS[index % COLORS.length] }} />
            {plot.name}
          </button>
        })}
      </div>

      <div className="dr-plot" ref={wrapRef}
        onWheel={event => {
          event.preventDefault()
          zoom(event.deltaY > 0 ? 1.25 : 0.8, viewport.from + (viewport.to - viewport.from) * ratioAt(event.clientX))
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
          const ratio = ratioAt(event.clientX)
          if (dragRef.current) {
            const span = dragRef.current.to - dragRef.current.from
            const rect = wrapRef.current?.getBoundingClientRect()
            const plotWidth = Math.max(1, (rect?.width ?? 1) - PAD_LEFT - PAD_RIGHT)
            const moved = (dragRef.current.x - event.clientX) / plotWidth * span
            setViewport({
              from: Math.max(0, dragRef.current.from + moved),
              to: Math.min(report.duration, dragRef.current.to + moved),
            })
            return
          }
          setHoverRatio(ratio)
        }}
        onPointerLeave={() => { dragRef.current = undefined; setHoverRatio(undefined) }}>
        <canvas ref={canvasRef} />
      </div>

      <div className="dr-events">
        <h2>保留事件</h2>
        <div className="dr-event-list">
          {!report.candidates.length && <p className="dr-muted">该报告没有保留事件</p>}
          {report.candidates.map((candidate, index) => <button key={candidate.id} type="button"
            className="dr-event" aria-selected={index === selected}
            onClick={() => {
              setSelected(index)
              const margin = Math.max(4, (candidate.end - candidate.start) * 1.2)
              setViewport({ from: Math.max(0, candidate.start - margin), to: Math.min(report.duration, candidate.end + margin) })
            }}>
            <span className="dr-event-time">{clock(candidate.start)}–{clock(candidate.end)}</span>
            <span className="dr-event-type">
              {candidate.type === 'near_absent' ? '气流近乎消失' : candidate.type === 'reduced' ? '气流减弱' : candidate.type}
              <em>{CLASS_LABEL[candidate.durationClass] ?? '未分类'}</em>
              {candidate.cause === 'device_associated' && <em className="device">设备相关</em>}
            </span>
            <span className="dr-event-dur">{(candidate.end - candidate.start).toFixed(1)} s</span>
          </button>)}
        </div>
      </div>
    </>}

    <aside className="dr-panel">
      {!report && <p className="dr-muted">导入 Detector 审核目录里的 <code>comparison.html</code> 即可查看。</p>}
      {report && <>
        <dl className="dr-kv">
          <div><dt>记录</dt><dd>{report.name}</dd></div>
          <div><dt>时长</dt><dd>{clock(report.duration)}</dd></div>
          <div><dt>通道</dt><dd>{report.plots.length}</dd></div>
        </dl>
        {funnel && <div className="dr-group">
          <h3>准入漏斗</h3>
          <dl className="dr-kv">
            <div><dt>筛查线索</dt><dd>{String(funnel.screening_leads ?? '—')}</dd></div>
            <div><dt>准入</dt><dd>{String(funnel.admitted ?? '—')}</dd></div>
            <div><dt>准入阶段排除</dt><dd>{String(funnel.excluded_at_admission ?? '—')}</dd></div>
            <div><dt>保留事件</dt><dd>{String(funnel.retained_events ?? '—')}</dd></div>
          </dl>
        </div>}
        {current && <div className="dr-group">
          <h3>事件 {current.id}</h3>
          <dl className="dr-kv">
            <div><dt>起止</dt><dd>{current.start.toFixed(2)} – {current.end.toFixed(2)} s</dd></div>
            <div><dt>时长</dt><dd>{(current.end - current.start).toFixed(1)} s</dd></div>
            <div><dt>时长分类</dt><dd>{CLASS_LABEL[current.durationClass] ?? current.durationClass}</dd></div>
            <div><dt>归因</dt><dd>{current.cause || '—'}</dd></div>
            <div><dt>状态</dt><dd>{current.status || '—'}</dd></div>
            {typeof current.raw.flow_excursion_remaining_fraction === 'number' &&
              <div><dt>剩余幅度</dt><dd>{(Number(current.raw.flow_excursion_remaining_fraction) * 100).toFixed(0)}%</dd></div>}
            {typeof current.raw.max_leak === 'number' &&
              <div><dt>漏气峰值</dt><dd>{String(current.raw.max_leak)}</dd></div>}
            {current.raw.reason ? <div><dt>理由</dt><dd>{String(current.raw.reason)}</dd></div> : null}
          </dl>
        </div>}
      </>}
      <p className="dr-foot">检测与结论来自 Detector；工程波形证据，不作诊断依据。</p>
    </aside>
  </div>
}
