/**
 * Detector 报告（comparison.html）解析。
 *
 * 报告把全部数据内嵌在 <script id="data" type="application/json"> 里：
 *   plots      每个通道的波形点 [时间, 值, 原始值?] 与 y_bounds
 *   candidates 通过准入并复核的候选（含 duration_class / cause / 证据字段）
 *   admission_funnel / expert_review 汇总数字
 * 这里只做解析与整形，不改变 Detector 的任何计算。
 */

export type ReportPlot = {
  name: string
  /** 时间（秒） */
  times: Float64Array
  /** 值；缺值 NaN */
  values: Float64Array
  yBounds: [number, number]
}

export type ReportCandidate = {
  id: string
  start: number
  end: number
  type: string
  durationClass: string
  cause: string
  status: string
  raw: Record<string, unknown>
}

export type ReportExcludedLead = { id: string; start: number; end: number; reasons: string[] }

export type ReportData = {
  name: string
  duration: number
  plots: ReportPlot[]
  candidates: ReportCandidate[]
  excluded: ReportExcludedLead[]
  funnel: Record<string, unknown> | null
  expert: Record<string, unknown> | null
  missingSpans: [number, number][]
  rules: Record<string, unknown> | null
}

const DATA_TAG = /<script[^>]*id=["']data["'][^>]*>([\s\S]*?)<\/script>/i

function number(value: unknown, fallback = NaN): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

export function parseReport(html: string, name: string): ReportData {
  const match = DATA_TAG.exec(html)
  if (!match) throw new Error('这不是 Detector 报告（找不到内嵌数据段）')
  let data: Record<string, unknown>
  try {
    data = JSON.parse(match[1]) as Record<string, unknown>
  } catch {
    throw new Error('报告内嵌数据解析失败')
  }

  const rawPlots = Array.isArray(data.plots) ? data.plots : []
  const plots: ReportPlot[] = []
  for (const entry of rawPlots) {
    if (!entry || typeof entry !== 'object') continue
    const plot = entry as { name?: unknown; points?: unknown; y_bounds?: unknown }
    const points = Array.isArray(plot.points) ? plot.points : []
    if (!points.length) continue
    const times = new Float64Array(points.length)
    const values = new Float64Array(points.length)
    let last = 0
    for (let i = 0; i < points.length; i += 1) {
      const point = points[i] as unknown[] | null
      if (!Array.isArray(point)) { times[i] = last; values[i] = NaN; continue }
      const at = number(point[0], last)
      last = at
      times[i] = at
      values[i] = number(point[1])
    }
    const bounds = Array.isArray(plot.y_bounds) ? plot.y_bounds : []
    const low = number(bounds[0], NaN)
    const high = number(bounds[1], NaN)
    plots.push({
      name: text(plot.name) || `通道 ${plots.length + 1}`,
      times,
      values,
      yBounds: Number.isFinite(low) && Number.isFinite(high) && high > low ? [low, high] : [NaN, NaN],
    })
  }
  if (!plots.length) throw new Error('报告里没有可绘制的通道')

  const candidates: ReportCandidate[] = (Array.isArray(data.candidates) ? data.candidates : [])
    .map(entry => {
      const row = entry as Record<string, unknown>
      const start = number(row.start_s)
      const end = number(row.end_s)
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return undefined
      return {
        id: text(row.candidate_id) || `${start}-${end}`,
        start,
        end,
        type: text(row.type),
        durationClass: text(row.duration_class),
        cause: text(row.cause),
        status: text(row.status),
        raw: row,
      } satisfies ReportCandidate
    })
    .filter((item): item is ReportCandidate => item !== undefined)

  const funnel = (data.admission_funnel ?? null) as Record<string, unknown> | null
  const excluded: ReportExcludedLead[] = []
  if (funnel && Array.isArray(funnel.excluded_leads)) {
    for (const entry of funnel.excluded_leads) {
      const row = entry as Record<string, unknown>
      const start = number(row.start_s)
      const end = number(row.end_s)
      if (!Number.isFinite(start) || !Number.isFinite(end)) continue
      const reasons = Array.isArray(row.reason_codes) ? row.reason_codes.map(code => String(code)) : []
      excluded.push({ id: text(row.candidate_id), start, end, reasons })
    }
  }

  const missingSpans: [number, number][] = []
  if (Array.isArray(data.missing_spans_s)) {
    for (const entry of data.missing_spans_s) {
      if (!Array.isArray(entry) || entry.length < 2) continue
      const start = number(entry[0])
      const end = number(entry[1])
      if (Number.isFinite(start) && Number.isFinite(end) && end > start) missingSpans.push([start, end])
    }
  }

  const rawEnd = number(data.end, NaN)
  const duration = Number.isFinite(rawEnd) && rawEnd > 0
    ? rawEnd
    : Math.max(...plots.map(plot => plot.times[plot.times.length - 1] || 0))

  return {
    name,
    duration,
    plots,
    candidates,
    excluded,
    funnel,
    expert: (data.expert_review ?? null) as Record<string, unknown> | null,
    missingSpans,
    rules: (data.detection_rules ?? null) as Record<string, unknown> | null,
  }
}

/** 默认显示的通道：气流与关键压力优先，其余按报告顺序补足。 */
export function defaultChannels(plots: ReportPlot[]): string[] {
  const priority = [/^流量$/, /差压/, /^气压1$/, /^控制压力$/, /^治疗压$/, /漏气/]
  const picked: string[] = []
  for (const pattern of priority) {
    const found = plots.find(plot => pattern.test(plot.name) && !picked.includes(plot.name))
    if (found) picked.push(found.name)
  }
  for (const plot of plots) {
    if (picked.length >= 6) break
    if (!picked.includes(plot.name)) picked.push(plot.name)
  }
  return picked
}
