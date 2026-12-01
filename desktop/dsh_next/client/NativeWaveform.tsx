import { useEffect, useRef, useState } from 'react'
import { nativeFetch } from '../../../page_design/frontend/src/shared/nativeFetch.mjs'
import markup from '../../../event_detection/index.html?somnus-native'
import dashboardStyles from '../../../page_design/dashboard.css?somnus-native'
import eventStyles from '../../../page_design/events.css?somnus-native'
import mountViewer from '../../../event_detection/viewer.js?somnus-native'
import annotation from '../../../event_detection/annotation-model.js?somnus-native'

function clock(seconds: number): string {
  if (!Number.isFinite(seconds)) return '--:--'
  const total = Math.max(0, Math.floor(seconds))
  return String(Math.floor(total / 60)).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0')
}

export function NativeWaveform({ active }: { active: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  const visibility = useRef<(active: boolean) => void>()
  const [error, setError] = useState('')
  const [markStatus, setMarkStatus] = useState('')
  const [detMode, setDetMode] = useState<'light' | 'fast' | 'deep'>('light')
  const [detBusy, setDetBusy] = useState(false)
  const [detState, setDetState] = useState('')
  const [detEvents, setDetEvents] = useState<{ start: number; end: number; cause: string; cls: string }[]>([])
  const marks = useRef<{ start: number; end: number; cause: string; cls: string }[]>([])
  const marksDirty = useRef(true)
  const runDetectorRef = useRef<() => Promise<void>>()

  const loadMarks = async (file: File) => {
    try {
      const text = await file.text()
      const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean)
      if (lines.length < 2) { setMarkStatus('文件里没有数据行'); return }
      const header = lines[0].split(',').map(name => name.trim())
      const index = (name: string) => header.indexOf(name)
      const iStart = index('start_s'), iEnd = index('end_s')
      const iCause = index('cause'), iCls = index('duration_class')
      if (iStart < 0 || iEnd < 0) { setMarkStatus('缺少 start_s / end_s 列'); return }
      const parsed = lines.slice(1).map(line => {
        const cells = line.split(',')
        const start = Number(cells[iStart]), end = Number(cells[iEnd])
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return undefined
        return { start, end, cause: iCause >= 0 ? (cells[iCause] || '') : '', cls: iCls >= 0 ? (cells[iCls] || '') : '' }
      }).filter((item): item is { start: number; end: number; cause: string; cls: string } => item !== undefined)
      marks.current = parsed
      marksDirty.current = true
      setMarkStatus('已叠加 ' + parsed.length + ' 个事件（' + file.name + '）')
    } catch (failure) {
      setMarkStatus(failure instanceof Error ? failure.message : '读取失败')
    }
  }
  useEffect(() => {
    const container = host.current!
    const shadow = container.shadowRoot || container.attachShadow({ mode: 'open' })
    const parsed = new DOMParser().parseFromString(markup, 'text/html')
    const body = document.createElement('div')
    body.tabIndex = 0
    body.addEventListener('pointerdown', event => {
      if ((event.target as Element).tagName === 'CANVAS') body.focus({ preventScroll: true })
    })
    body.className = `${parsed.body.className} analysis-embedded`
    body.innerHTML = parsed.body.innerHTML
    body.querySelectorAll('script').forEach(node => node.remove())
    const style = document.createElement('style')
    const styles = [...parsed.querySelectorAll('style')].map(node => node.textContent).join('\n') + dashboardStyles + eventStyles
    style.textContent = styles.replace(/:root/g, ':host').replace(/\bbody\b/g, '.events-page').replace(/\bhtml\b/g, ':host') + `
      :host {display:block;min-width:0;--text:var(--dsw-alias-label-primary);--muted:var(--dsw-alias-label-secondary);--border:var(--dsw-alias-border-l1);--primary:var(--dsw-alias-brand-primary);--bg:var(--dsw-alias-bg-base);--hover:var(--dsw-alias-bg-layer-2);--selected:var(--dsw-alias-interactive-bg-active)}
      .events-page {background:var(--dsw-alias-bg-base);color:var(--text)}
      .events-page .wave-wrap {position:relative}
      .events-page .results-switch-row,
      .events-page section:has(#scan-profile),
      .events-page section:has(#scan-result),
      .events-page section:has(#scan-all),
      .events-page details:has(#scan-profile),
      .events-page #event-panel,
      .events-page #event-panel-backdrop,
      .events-page #external-tools,
      .events-page #feedback-run,
      .events-page #import-events,
      .events-page #scan-history-dialog,
      .events-page #duplicate-scan-dialog {display:none!important}
      .events-page .somnus-wave-overlay {position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:5}
      .events-page.analysis-embedded {position:relative!important}
      .events-page.analysis-embedded .channel-sidebar {position:absolute!important;inset:0 auto 0 0!important;width:186px!important;height:100%!important;max-height:none!important;grid-column:auto!important;grid-row:auto!important;border-radius:0!important}
      .events-page.analysis-embedded > .sidebar, .events-page.analysis-embedded .events-global-header {display:none!important}
      .events-page :is(section,.channel-sidebar,.event-panel,.event-panel-head,.annotation-dialog,select,input,button,details.wave-settings) {background:var(--dsw-alias-bg-layer-1);color:var(--text);border-color:var(--border)}
    `
    shadow.replaceChildren(style, body)
    const abort = new AbortController()
    let visible = active
    const listeners: Array<() => void> = []
    const messages = new Set<EventListener>()
    const resizes = new Set<EventListener>()
    const timeouts = new Set<number>(), intervals = new Set<number>(), frames = new Set<number>(), urls = new Set<string>()
    const timeout = (fn: TimerHandler, delay?: number) => {
      if (abort.signal.aborted) return 0
      const id = window.setTimeout(() => { timeouts.delete(id); if (!abort.signal.aborted && typeof fn === 'function') fn() }, delay)
      timeouts.add(id); return id
    }
    const interval = (fn: TimerHandler, delay?: number) => {
      if (abort.signal.aborted) return 0
      const id = window.setInterval(fn, delay); intervals.add(id); return id
    }
    const frame = (fn: FrameRequestCallback) => {
      if (abort.signal.aborted) return 0
      const id = window.requestAnimationFrame(time => { frames.delete(id); if (!abort.signal.aborted) fn(time) })
      frames.add(id); return id
    }
    const localWindow = new Proxy(window, { get(target, key) {
      if (key === 'setTimeout') return timeout
      if (key === 'setInterval') return interval
      if (key === 'requestAnimationFrame') return frame
      if (key === 'matchMedia') return (query: string) => {
        const media = window.matchMedia(query)
        return new Proxy(media, { get(target, property) {
          if (property === 'addEventListener') return (name: string, listener: EventListener) => {
            target.addEventListener(name, listener)
            listeners.push(() => target.removeEventListener(name, listener))
          }
          const value = Reflect.get(target, property, target)
          return typeof value === 'function' ? value.bind(target) : value
        } })
      }
      if (key === 'parent') return window
      if (key === 'location') return { origin: location.origin, search: '?embedded=1' }
      if (key === 'addEventListener') return (name: string, fn: EventListener, options?: AddEventListenerOptions) => {
        if (name === 'message') messages.add(fn)
        if (name === 'resize') resizes.add(fn)
        const source = name === 'keydown' ? body : name === 'scroll' ? container : window
        source.addEventListener(name, fn, options)
        listeners.push(() => source.removeEventListener(name, fn, options))
      }
      const value = Reflect.get(target, key, target)
      return typeof value === 'function' ? value.bind(target) : value
    } })
    const localDocument = new Proxy(document, { get(target, key) {
      if (key === 'hidden') return !visible || document.hidden
      if (key === 'body' || key === 'documentElement') return body
      if (key === 'activeElement') return shadow.activeElement
      if (key === 'getElementById') return (id: string) => body.querySelector('#' + CSS.escape(id))
      if (key === 'querySelector' || key === 'querySelectorAll') return body[key].bind(body)
      const value = Reflect.get(target, key, target)
      return typeof value === 'function' ? value.bind(target) : value
    } })
    const localURL = new Proxy(URL, { get(target, key) {
      if (key === 'createObjectURL') return (blob: Blob) => { const url = URL.createObjectURL(blob); urls.add(url); return url }
      if (key === 'revokeObjectURL') return (url: string) => { urls.delete(url); URL.revokeObjectURL(url) }
      return Reflect.get(target, key)
    } })
    const request = (path: string, init: RequestInit = {}) => nativeFetch(path, {
      ...init, signal: init.signal ? AbortSignal.any([abort.signal, init.signal]) : abort.signal,
    })
    let dispose: (() => void) | undefined
    try {
      dispose = mountViewer(localDocument, localWindow, request, annotation.AnnotationModel,
        frame, window.cancelAnimationFrame.bind(window), timeout, window.clearTimeout.bind(window),
        interval, window.clearInterval.bind(window), localURL)
      visibility.current = value => {
        visible = value
        const event = new MessageEvent('message', { data: { source: 'data-workbench', type: 'analysis:visibility', visible: value }, source: window, origin: location.origin })
        messages.forEach(listener => listener(event))
      }
    } catch (failure) { setError(failure instanceof Error ? failure.message : '无法加载波形工具') }

    /* Detector 事件叠加层：页面自己负责绘制；这里只按它暴露的视口画事件框。
     * 映射与页面一致：左边距 68，右边距 16（见 viewer.js 的 pointer()）。 */
    /* 只保留画图能力：移除内置的筛查/事件/历史/反馈面板与外部事件导入。 */
    /* 只保留画图：把内置筛查/事件面板等用样式隐藏（不删节点，避免页面脚本取空）。
     * 同时加 event-panel-collapsed，让工作区变成两栏、波形占满宽度。 */
    body.classList.add('event-panel-collapsed')

    /* 只保留画图：用 display:none 隐藏内置筛查与事件面板。
     * 不删除节点——页面脚本仍会读取这些控件，删掉会抛 null。 */
    const hide = (element: Element | null | undefined) => {
      if (element) (element as HTMLElement).style.setProperty('display', 'none', 'important')
    }
    const applyLayout = () => {
      const scanAnchor = body.querySelector('#scan-profile')
      if (scanAnchor) {
        let box: Element | null = scanAnchor
        while (box && box !== body) {
          if (box.querySelector('#scan-all') && box.querySelector('#scan-window')) break
          box = box.parentElement
        }
        hide(box && box !== body ? box : scanAnchor.parentElement)
      }
      hide(body.querySelector('#event-panel'))
      hide(body.querySelector('#event-panel-backdrop'))
      hide(body.querySelector('.results-switch-row'))
      hide(body.querySelector('#external-tools'))
      hide(body.querySelector('#scan-result'))
    }
    applyLayout()


    let lastKey = ''
    const paintOverlay = () => {
      const api = (globalThis as unknown as { __somnusWave?: {
        view?: () => [number, number] | null
      } }).__somnusWave
      const view = api?.view?.()
      if (!view) return
      const key = view.join(':') + '|' + marks.current.length + '|' + (marksDirty.current ? '1' : '0')
      if (key === lastKey) return
      lastKey = key
      marksDirty.current = false
      const wraps = body.querySelectorAll('.wave-wrap')
      wraps.forEach(wrap => {
        const width = (wrap as HTMLElement).clientWidth
        const height = (wrap as HTMLElement).clientHeight
        if (!width || !height) return
        let canvas = wrap.querySelector('canvas.somnus-wave-overlay') as HTMLCanvasElement | null
        if (!canvas) {
          canvas = document.createElement('canvas')
          canvas.className = 'somnus-wave-overlay'
          wrap.append(canvas)
        }
        const dpr = Math.min(window.devicePixelRatio || 1, 3)
        if (canvas.width !== Math.round(width * dpr)) canvas.width = Math.round(width * dpr)
        if (canvas.height !== Math.round(height * dpr)) canvas.height = Math.round(height * dpr)
        const ctx = canvas.getContext('2d')
        if (!ctx) return
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        ctx.clearRect(0, 0, width, height)
        const span = view[1] - view[0]
        if (!(span > 0)) return
        const plot = width - 84
        const x = (seconds: number) => 68 + ((seconds - view[0]) / span) * plot
        for (const mark of marks.current) {
          if (mark.end < view[0] || mark.start > view[1]) continue
          const left = Math.max(68, x(mark.start))
          const right = Math.min(width - 16, x(mark.end))
          const device = mark.cause === 'device_associated'
          ctx.fillStyle = device ? 'rgba(183,121,31,.14)' : 'rgba(47,125,107,.12)'
          ctx.fillRect(left, 0, Math.max(2, right - left), height)
          ctx.strokeStyle = device ? '#b7791f' : '#2f7d6b'
          ctx.lineWidth = 1.4
          ctx.setLineDash(mark.cls === 'truncated' ? [3, 3] : mark.cls === 'short' ? [6, 4] : [])
          ctx.strokeRect(left + 0.5, 0.5, Math.max(2, right - left) - 1, height - 1)
          ctx.setLineDash([])
        }
      })
    }
    const runDetector = async () => {
      if (detBusy) return
      setDetBusy(true); setDetState('读取当前记录…')
      try {
        const meta = await (await request('/api/meta')).json() as { file_id?: string; name?: string }
        if (!meta?.file_id) throw new Error('页面里还没有打开 CSV')
        const csvReply = await request('/api/current-csv?file_id=' + encodeURIComponent(meta.file_id))
        const bytes = await csvReply.arrayBuffer()
        // 防御：拿不到真实 CSV（例如返回了错误 JSON）就不要启动 Detector
        if (!bytes || bytes.byteLength < 1024) throw new Error('没有取到当前 CSV 内容，请先在页面里打开 CSV')
        setDetState('已提交 Detector…')
        const started = await (await request('/api/expert/runs', {
          method: 'POST',
          headers: {
            'Content-Type': 'text/csv',
            'X-Filename': encodeURIComponent(meta.name || 'recording.csv'),
            'X-Mode': detMode,
          },
          body: bytes,
        })).json() as { id?: string; error?: string }
        if (!started?.id) throw new Error(started?.error || '任务创建失败')
        for (let attempt = 0; attempt < 600; attempt += 1) {
          await new Promise(resolve => setTimeout(resolve, 1200))
          const status = await (await request('/api/expert/runs/' + started.id)).json() as {
            status?: string; elapsed?: number; error?: string; log?: string[]
          }
          const tail = Array.isArray(status.log) && status.log.length ? String(status.log[status.log.length - 1]).slice(0, 80) : ''
          setDetState(`Detector ${status.status === 'running' ? '运行中' : status.status} · ${status.elapsed ?? 0}s${tail ? ' · ' + tail : ''}`)
          if (status.status === 'running') continue
          if (status.status === 'failed') throw new Error(status.error || 'Detector 未能完成')
          const packet = await (await request('/api/expert/runs/' + started.id + '/events')).json() as {
            events?: Record<string, string>[]
          }
          const parsed = (packet.events ?? []).map(row => {
            const start = Number(row.start_s), end = Number(row.end_s)
            if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return undefined
            return { start, end, cause: row.cause || '', cls: row.duration_class || '' }
          }).filter((item): item is { start: number; end: number; cause: string; cls: string } => item !== undefined)
          marks.current = parsed
          marksDirty.current = true
          setMarkStatus(`Detector 完成：${parsed.length} 段保留事件`)
          setDetState('')
          break
        }
      } catch (failure) {
        setDetState(failure instanceof Error ? failure.message : 'Detector 调用失败')
      } finally {
        setDetBusy(false)
      }
    }

    runDetectorRef.current = runDetector
    interval(() => { if (visible) { applyLayout(); paintOverlay() } }, 150)
    const observer = new ResizeObserver(() => { if (!abort.signal.aborted) resizes.forEach(listener => listener(new Event('resize'))) })
    observer.observe(container)
    return () => {
      dispose?.(); abort.abort(); observer.disconnect(); visibility.current = undefined; runDetectorRef.current = undefined
      listeners.forEach(remove => remove())
      timeouts.forEach(id => window.clearTimeout(id)); intervals.forEach(id => window.clearInterval(id)); frames.forEach(id => window.cancelAnimationFrame(id))
      urls.forEach(url => URL.revokeObjectURL(url)); shadow.replaceChildren()
    }
  }, [])
  useEffect(() => { visibility.current?.(active) }, [active])
  return <>
    <div className="somnus-waveform-marks">
      <label className="somnus-waveform-marks-btn">
        叠加 Detector 事件表
        <input type="file" accept=".csv" hidden
          onChange={event => { const file = event.target.files?.[0]; if (file) void loadMarks(file); event.target.value = '' }} />
      </label>
      <label className="somnus-waveform-marks-note">检测
        <select value={detMode} disabled={detBusy}
          onChange={event => setDetMode(event.target.value as 'light' | 'fast' | 'deep')}>
          <option value="light">轻量</option>
          <option value="fast">快速</option>
          <option value="deep">深度</option>
        </select>
      </label>
      <button type="button" className="somnus-waveform-marks-btn" disabled={detBusy}
        onClick={() => void runDetectorRef.current?.()}>
        {detBusy ? 'Detector 运行中…' : '运行 Detector'}
      </button>
      {detState && <span className="somnus-waveform-marks-note">{detState}</span>}
      {markStatus && <span className="somnus-waveform-marks-note">{markStatus}</span>}
      {marks.current.length > 0 && <button type="button" className="somnus-waveform-marks-btn"
        onClick={() => { marks.current = []; marksDirty.current = true; setMarkStatus('已清除叠加') }}>清除</button>}
    </div>
    {detEvents.length > 0 && <div className="somnus-waveform-events">
      <span className="somnus-waveform-marks-note">Detector 保留 {detEvents.length} 段：</span>
      {detEvents.map((item, index) => (
        <button key={index} type="button" className="somnus-waveform-event"
          title={item.cause === 'device_associated' ? '伴随设备变化' : undefined}
          onClick={() => {
            const api = (globalThis as unknown as { __somnusWave?: { setView?: (a: number, b: number) => void } }).__somnusWave
            const margin = Math.max(5, (item.end - item.start) * 1.5)
            api?.setView?.(Math.max(0, item.start - margin), item.end + margin)
          }}>
          {clock(item.start)}–{clock(item.end)} · {(item.end - item.start).toFixed(1)}s
          {item.cls ? ' · ' + item.cls : ''}
          {item.cause === 'device_associated' ? ' · 设备相关' : ''}
        </button>
      ))}
    </div>}
    {error && <p role="alert">{error}</p>}
    <div ref={host} className="somnus-native-waveform" />
  </>
}
