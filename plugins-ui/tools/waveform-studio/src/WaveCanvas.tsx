import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { lowerBound, type Dataset, type Mark, type Track } from './csvDataset'

/**
 * Canvas 绘图层（与内置波形页同一套做法）。
 *
 * 为什么用 canvas：每个通道一张画布，按 devicePixelRatio 放大后用 fillRect
 * 画 1 像素宽的竖条（该像素列的最小/最大），不存在 SVG 描边抗锯齿问题，
 * 50 万点也不卡。叠加层单独一张画布，用来画事件框、选中高亮和光标。
 */

const AXIS_HEIGHT = 26
const TRACK_HEIGHT = 180
const TRACK_GAP = 14
const PAD_LEFT = 62
const PAD_RIGHT = 10
const PAD_TOP = 10
const PAD_BOTTOM = 6

export type WaveCanvasProps = {
  dataset: Dataset
  tracks: Track[]
  viewport: { from: number; to: number }
  marks: Mark[]
  selected: number
  hoverRatio?: number
  clock: (seconds: number) => string
  onZoom: (factor: number, anchor: number) => void
  onPan: (deltaSeconds: number) => void
  onHover: (ratio: number | undefined) => void
  onSelect: (index: number) => void
}

export function WaveCanvas({
  dataset, tracks, viewport, marks, selected, hoverRatio, clock, onZoom, onPan, onHover, onSelect,
}: WaveCanvasProps) {
  const stackRef = useRef<HTMLDivElement>(null)
  const canvasRefs = useRef<Map<string, HTMLCanvasElement>>(new Map())
  const overlayRef = useRef<HTMLCanvasElement>(null)
  const dragRef = useRef<{ x: number; from: number; to: number }>()
  const sizeRef = useRef({ width: 0, height: 0 })
  const [measuredWidth, setMeasuredWidth] = useState(0)

  const totalHeight = tracks.length * (TRACK_HEIGHT + TRACK_GAP) - TRACK_GAP + AXIS_HEIGHT

  /** 视口内每个像素列的最小/最大。 */
  const columns = useMemo(() => {
    const span = viewport.to - viewport.from || 1
    const width = Math.max(1, measuredWidth)
    const fromIndex = Math.max(0, lowerBound(dataset.times, viewport.from) - 1)
    const toIndex = Math.min(dataset.times.length, lowerBound(dataset.times, viewport.to) + 2)
    return tracks.map(track => {
      const perColumn = new Map<number, { min: number; max: number }>()
      let min = Infinity
      let max = -Infinity
      for (let i = fromIndex; i < toIndex; i += 1) {
        const value = track.values[i]
        if (!Number.isFinite(value)) continue
        if (value < min) min = value
        if (value > max) max = value
        const column = Math.floor((dataset.times[i] - viewport.from) / span * width)
        if (column < 0 || column >= width) continue
        const slot = perColumn.get(column)
        if (slot) {
          if (value < slot.min) slot.min = value
          if (value > slot.max) slot.max = value
        } else perColumn.set(column, { min: value, max: value })
      }
      if (!Number.isFinite(min) || !Number.isFinite(max)) { min = 0; max = 1 }
      if (min === max) { min -= 0.5; max += 0.5 }
      const pad = (max - min) * 0.06
      return { track, perColumn, min: min - pad, max: max + pad }
    })
  }, [dataset, tracks, viewport, measuredWidth])

  const draw = useCallback(() => {
    const width = sizeRef.current.width
    if (!width) return
    const dpr = Math.min(window.devicePixelRatio || 1, 3)
    const span = viewport.to - viewport.from || 1

    tracks.forEach((track, index) => {
      const canvas = canvasRefs.current.get(track.name)
      if (!canvas) return
      const cssHeight = TRACK_HEIGHT
      const pixelWidth = Math.round(width * dpr)
      const pixelHeight = Math.round(cssHeight * dpr)
      if (canvas.width !== pixelWidth) canvas.width = pixelWidth
      if (canvas.height !== pixelHeight) canvas.height = pixelHeight
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, width, cssHeight)

      const data = columns[index]
      const plotWidth = Math.max(1, width - PAD_LEFT - PAD_RIGHT)
      const plotHeight = cssHeight - PAD_TOP - PAD_BOTTOM
      const scale = (value: number) => PAD_TOP + plotHeight - ((value - data.min) / (data.max - data.min)) * plotHeight

      // 网格 + 纵轴刻度
      ctx.strokeStyle = 'rgba(110,133,120,.16)'
      ctx.lineWidth = 1
      ctx.fillStyle = '#8fa89a'
      ctx.font = '10px Consolas, monospace'
      ctx.textAlign = 'right'
      ctx.textBaseline = 'middle'
      for (const part of [0, 0.5, 1]) {
        const y = Math.round(PAD_TOP + plotHeight * part) + 0.5
        ctx.beginPath()
        ctx.moveTo(PAD_LEFT, y)
        ctx.lineTo(width - PAD_RIGHT, y)
        ctx.stroke()
        const value = data.max - (data.max - data.min) * part
        ctx.fillText(Math.abs(value) >= 100 ? value.toFixed(0) : value.toFixed(1), PAD_LEFT - 6, y)
      }

      // 逐像素列：画该列的最小/最大竖条
      ctx.fillStyle = track.color
      const ordered = [...data.perColumn.entries()].sort((a, b) => a[0] - b[0])
      for (const [column, range] of ordered) {
        const top = scale(range.max)
        const bottom = scale(range.min)
        ctx.fillRect(PAD_LEFT + column, top, 1, Math.max(1, bottom - top))
      }

      // 再沿每列中点连一条线：某列没有采样时也不会出现缺口。
      if (ordered.length > 1) {
        ctx.beginPath()
        let started = false
        for (const [column, range] of ordered) {
          const mid = (scale(range.max) + scale(range.min)) / 2
          const px = PAD_LEFT + column + 0.5
          if (started) ctx.lineTo(px, mid)
          else { ctx.moveTo(px, mid); started = true }
        }
        ctx.strokeStyle = track.color
        ctx.lineWidth = 1.2
        ctx.lineJoin = 'round'
        ctx.stroke()
      }

      // 通道名
      ctx.fillStyle = track.color
      ctx.textAlign = 'right'
      ctx.textBaseline = 'top'
      ctx.font = '11px "Segoe UI", "Microsoft YaHei UI", sans-serif'
      ctx.fillText(track.name, width - PAD_RIGHT - 2, PAD_TOP + 2)
    })

    // 叠加层：事件 + 光标 + 时间轴
    const overlay = overlayRef.current
    if (overlay) {
      const pixelWidth = Math.round(width * dpr)
      const pixelHeight = Math.round(totalHeight * dpr)
      if (overlay.width !== pixelWidth) overlay.width = pixelWidth
      if (overlay.height !== pixelHeight) overlay.height = pixelHeight
      const ctx = overlay.getContext('2d')
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        ctx.clearRect(0, 0, width, totalHeight)
        const plotWidth = Math.max(1, width - PAD_LEFT - PAD_RIGHT)
        const x = (seconds: number) => PAD_LEFT + ((seconds - viewport.from) / span) * plotWidth
        const chartBottom = totalHeight - AXIS_HEIGHT

        marks.forEach((mark, index) => {
          if (mark.end < viewport.from || mark.start > viewport.to) return
          const left = Math.max(PAD_LEFT, x(mark.start))
          const right = Math.min(width - PAD_RIGHT, x(mark.end))
          const active = index === selected
          const device = mark.cause === 'device_associated'
          ctx.fillStyle = device ? 'rgba(183,121,31,' + (active ? 0.16 : 0.07) + ')'
            : 'rgba(47,125,107,' + (active ? 0.16 : 0.07) + ')'
          ctx.fillRect(left, 0, Math.max(2, right - left), chartBottom)
          ctx.strokeStyle = device ? '#b7791f' : '#2f7d6b'
          ctx.lineWidth = active ? 1.8 : 1
          ctx.setLineDash(mark.durationClass === 'truncated' ? [3, 3] : mark.durationClass === 'short' ? [6, 4] : [])
          ctx.strokeRect(left + 0.5, 0.5, Math.max(2, right - left) - 1, chartBottom - 1)
          ctx.setLineDash([])
        })

        if (hoverRatio !== undefined) {
          const px = Math.round(PAD_LEFT + plotWidth * hoverRatio) + 0.5
          ctx.strokeStyle = 'rgba(110,133,120,.5)'
          ctx.lineWidth = 1
          ctx.beginPath()
          ctx.moveTo(px, 0)
          ctx.lineTo(px, chartBottom)
          ctx.stroke()
          const time = viewport.from + span * hoverRatio
          ctx.fillStyle = '#4f6a61'
          ctx.font = '10.5px Consolas, monospace'
          ctx.textAlign = 'left'
          ctx.textBaseline = 'top'
          ctx.fillText(clock(time), Math.min(width - 70, px + 5), 2)
        }

        // 时间轴
        ctx.fillStyle = '#8fa89a'
        ctx.font = '10px Consolas, monospace'
        ctx.textBaseline = 'alphabetic'
        for (const part of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
          const px = PAD_LEFT + plotWidth * part
          ctx.textAlign = part === 0 ? 'left' : part === 1 ? 'right' : 'center'
          ctx.fillText(clock(viewport.from + span * part), px, totalHeight - 8)
        }
      }
    }
  }, [clock, columns, hoverRatio, marks, selected, totalHeight, tracks, viewport])

  // 尺寸变化后重绘
  useEffect(() => {
    const stack = stackRef.current
    if (!stack) return
    const measure = () => {
      sizeRef.current = { width: stack.clientWidth, height: stack.clientHeight }
      setMeasuredWidth(stack.clientWidth)
      draw()
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(stack)
    return () => observer.disconnect()
  }, [draw])

  useEffect(() => { draw() }, [draw])

  const ratioAt = (clientX: number) => {
    const stack = stackRef.current
    if (!stack) return 0
    const rect = stack.getBoundingClientRect()
    const plotWidth = Math.max(1, rect.width - PAD_LEFT - PAD_RIGHT)
    return Math.min(1, Math.max(0, (clientX - rect.left - PAD_LEFT) / plotWidth))
  }

  const markAt = (ratio: number) => {
    const time = viewport.from + (viewport.to - viewport.from) * ratio
    const index = marks.findIndex(mark => time >= mark.start && time <= mark.end)
    if (index >= 0) onSelect(index)
  }

  return <div className="wc-stack" ref={stackRef} style={{ height: totalHeight }}
    onWheel={event => {
      event.preventDefault()
      onZoom(event.deltaY > 0 ? 1.25 : 0.8, viewport.from + (viewport.to - viewport.from) * ratioAt(event.clientX))
    }}
    onPointerDown={event => {
      dragRef.current = { x: event.clientX, from: viewport.from, to: viewport.to }
      event.currentTarget.setPointerCapture(event.pointerId)
    }}
    onPointerUp={event => {
      dragRef.current = undefined
      event.currentTarget.releasePointerCapture(event.pointerId)
      if (event.type === 'pointerup') markAt(ratioAt(event.clientX))
    }}
    onPointerMove={event => {
      const ratio = ratioAt(event.clientX)
      if (dragRef.current) {
        const rect = stackRef.current?.getBoundingClientRect()
        const plotWidth = Math.max(1, (rect?.width ?? 1) - PAD_LEFT - PAD_RIGHT)
        const perPixel = (dragRef.current.to - dragRef.current.from) / plotWidth
        onPan((dragRef.current.x - event.clientX) * perPixel)
        return
      }
      onHover(ratio)
    }}
    onPointerLeave={() => { dragRef.current = undefined; onHover(undefined) }}>
    <div className="wc-tracks">
      {tracks.map(track => <canvas key={track.name} className="wc-track"
        style={{ height: TRACK_HEIGHT, marginBottom: TRACK_GAP }}
        ref={node => {
          if (node) canvasRefs.current.set(track.name, node)
          else canvasRefs.current.delete(track.name)
        }} />)}
    </div>
    <canvas className="wc-overlay" ref={overlayRef} />
  </div>
}


/**
 * 整夜概览条（对应内置波形页顶部的 #overview）。
 * 缩略显示整段包络，框出当前视口；点击/拖动直接定位。
 */
export function OverviewStrip({ dataset, viewport, onSeek }: {
  dataset: Dataset
  viewport: { from: number; to: number }
  onSeek: (center: number) => void
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [width, setWidth] = useState(0)
  const seconds = dataset.duration || 1

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const measure = () => setWidth(canvas.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const canvas = ref.current
    if (!canvas || !width) return
    const dpr = Math.min(window.devicePixelRatio || 1, 3)
    const height = 56
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)

    // 整段包络
    const track = dataset.tracks[0]
    const columns = new Map<number, { min: number; max: number }>()
    let min = Infinity
    let max = -Infinity
    for (let i = 0; i < dataset.times.length; i += Math.max(1, Math.floor(dataset.times.length / (width * 2)))) {
      const value = track.values[i]
      if (!Number.isFinite(value)) continue
      if (value < min) min = value
      if (value > max) max = value
      const column = Math.min(width - 1, Math.floor((dataset.times[i] / seconds) * width))
      const slot = columns.get(column)
      if (slot) { if (value < slot.min) slot.min = value; if (value > slot.max) slot.max = value }
      else columns.set(column, { min: value, max: value })
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) return
    const pad = (max - min) * 0.08 || 1
    min -= pad; max += pad
    const scale = (value: number) => height - 6 - ((value - min) / (max - min)) * (height - 12)
    ctx.fillStyle = 'rgba(47,125,107,.55)'
    for (const [column, range] of columns) {
      const top = scale(range.max)
      ctx.fillRect(column, top, 1, Math.max(1, scale(range.min) - top))
    }

    // 当前窗口
    const left = (viewport.from / seconds) * width
    const right = (viewport.to / seconds) * width
    ctx.fillStyle = 'rgba(47,125,107,.16)'
    ctx.fillRect(left, 0, Math.max(2, right - left), height)
    ctx.strokeStyle = '#2f7d6b'
    ctx.lineWidth = 1.5
    ctx.strokeRect(left + 0.5, 0.5, Math.max(2, right - left) - 1, height - 1)
  }, [dataset, seconds, viewport, width])

  const seek = (clientX: number) => {
    const rect = ref.current?.getBoundingClientRect()
    if (!rect) return
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
    onSeek(ratio * seconds)
  }

  return <div className="wc-overview">
    <canvas ref={ref} className="wc-overview-canvas"
      onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); seek(event.clientX) }}
      onPointerMove={event => { if (event.buttons === 1) seek(event.clientX) }} />
    <span className="wc-overview-label">整段概览 · 点击或拖动定位</span>
  </div>
}
