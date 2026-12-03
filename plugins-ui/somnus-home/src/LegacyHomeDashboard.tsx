/**
 * 主页仪表盘：布局移植自 docs/design/home-dashboard-classic-v2.html
 * （浅色白卡 / 4 KPI / 趋势 / 型号区 / 口径脚注），配色已统一到 Somnus 品牌绿；
 * 但所有数值、日期、型号、趋势都来自 useWorkbench 返回的真实 Dashboard。
 * 原型的示意数字、30 天序列、分型号明细都没有被搬进来；数据不足时一律降级为空态。
 */
import { useState } from 'react'
import { LegacyChart } from './LegacyChart'
import { activityOption, eventsOption, homeTrendOption } from '../../../page_design/frontend/src/analysis/chartOptions'
import { comparison, formatNumber, numeric } from '../../../page_design/frontend/src/shared/logic.mjs'
import type { Dashboard, HomeMetric, Metric } from '../../../page_design/frontend/src/shared/types.ts'

type ActivityMetric = 'active_users' | 'treatment_hours'
const activityModes = [
  { value: 'active_users', label: '活跃人数' },
  { value: 'treatment_hours', label: '治疗时长' },
] satisfies { value: ActivityMetric; label: string }[]

const rangeOptions = [7, 14, 30] as const
type TrendRange = typeof rangeOptions[number]

export function homeModelLabel(value: string, label?: string) {
  return value === 'all' ? '全部 YA70' : /^\d+$/.test(value) ? `YA${value}` : label || value
}

/** 分钟单位在 KPI 卡下压缩显示。 */
function displayUnit(unit?: string) {
  return unit === '小时' ? 'h' : unit ?? ''
}

function KpiValue({ metric, digits = 1 }: { metric?: HomeMetric | Pick<Metric, 'value' | 'unit'>; digits?: number }) {
  const hasValue = numeric(metric?.value)
  return <div className={`ch-kpi-value${hasValue ? '' : ' ch-empty'}`}>
    {formatNumber(metric?.value, digits)}
    {hasValue && <small>{displayUnit(metric?.unit)}</small>}
  </div>
}

/** 环比小标签：沿用 logic.mjs 的 comparison，unknown 时显示克制的「环比 —」。 */
function Delta({ value, previous }: { value?: number | null; previous?: number | null }) {
  const change = comparison(value, previous)
  const arrow = change.direction === 'up' ? '▲' : change.direction === 'down' ? '▼' : ''
  return <>
    <span className="ch-delta" data-direction={change.direction}>{change.direction === 'unknown' ? '环比 —' : `${arrow} ${change.text}`}</span>
    <span className="ch-kpi-sub">较前日</span>
  </>
}

/**
 * 真实 trend 的迷你图；不足两个点时画一条虚线基线（AHI 等无 trend 的指标也走这里），
 * 绝不根据 KPI 估值补点。
 */
function Sparkline({ values, variant = 'line', label, tone }: {
  values: (number | null)[]; variant?: 'line' | 'bar'; label: string; tone?: string
}) {
  const known = values.filter((value): value is number => numeric(value))
  if (known.length < 2 || values.length < 2) {
    return <svg className="ch-spark" viewBox="0 0 220 40" preserveAspectRatio="none"
      role="img" aria-label={`${label}：暂无趋势数据`}>
      <line className="ch-empty" x1="2" y1="20" x2="218" y2="20" />
      <text className="ch-empty-label" x="110" y="14" textAnchor="middle">—</text>
    </svg>
  }
  const width = 220, top = 5, bottom = 35
  if (variant === 'bar') {
    const max = Math.max(...known, 0)
    const step = width / values.length
    const barWidth = Math.max(step * 0.55, 2)
    return <svg className="ch-spark" viewBox={`0 0 ${width} 40`} preserveAspectRatio="none"
      role="img" aria-label={`${label}：近 ${values.length} 天`}>
      {values.map((value, index) => {
        if (!numeric(value)) return null
        const height = max > 0 ? Math.max((value / max) * (bottom - top), 1) : 1
        return <rect key={index} className="ch-bar" x={index * step + (step - barWidth) / 2}
          y={bottom - height} width={barWidth} height={height} rx="2" />
      })}
    </svg>
  }
  const min = Math.min(...known), max = Math.max(...known)
  const span = max - min || 1
  const points = values.map((value, index) => numeric(value)
    ? { x: (index / (values.length - 1)) * width, y: top + (1 - (value - min) / span) * (bottom - top) }
    : null)
  const path = points.reduce((line, point) => point ? `${line}${line ? ' L' : 'M'}${point.x.toFixed(1)},${point.y.toFixed(1)}` : line, '')
  const usable = points.filter((point): point is { x: number; y: number } => point !== null)
  const first = usable[0], last = usable[usable.length - 1]
  const area = first && last ? `${path} L${last.x.toFixed(1)},40 L${first.x.toFixed(1)},40 Z` : ''
  return <svg className="ch-spark" style={tone ? { color: tone } : undefined}
    viewBox={`0 0 ${width} 40`} preserveAspectRatio="none"
    role="img" aria-label={`${label}：近 ${values.length} 天`}>
    <path className="ch-area" d={area} />
    <path className="ch-line" d={path} />
  </svg>
}

const KPI_ICONS: Record<string, JSX.Element> = {
  active: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="9" cy="8" r="3.2" /><path d="M3.5 19c0-3 2.5-4.8 5.5-4.8s5.5 1.8 5.5 4.8M16 5.4a3 3 0 0 1 0 5.6M17.5 14.6c2 .5 3.2 1.9 3.2 4.4" /></svg>,
  hours: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>,
  events: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12h4l2.5-6 4 12 2.5-6H21" /></svg>,
  ahi: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M4 18a8 8 0 1 1 16 0" /><path d="M12 18l4-5" /></svg>,
}

function KpiCard({ tone, title, icon, metric, digits, sub, variant = 'line', emptyNote }: {
  tone: 'k1' | 'k2' | 'k3' | 'k4'; title: string; icon: string
  metric?: Pick<Metric, 'value' | 'previous' | 'trend' | 'unit' | 'label'>
  digits: number; sub?: string; variant?: 'line' | 'bar'; emptyNote?: string
}) {
  const hasValue = numeric(metric?.value)
  return <article className={`ch-card ch-kpi ${tone}`}>
    <div className="ch-kpi-top">
      <span className="ch-kpi-title">{title}</span>
      <span className="ch-kpi-icon" aria-hidden="true">{KPI_ICONS[icon]}</span>
    </div>
    <KpiValue metric={metric} digits={digits} />
    <div className="ch-kpi-foot">
      {hasValue
        ? <Delta value={metric?.value} previous={metric?.previous} />
        : null}
      {hasValue && sub && <span className="ch-kpi-sub">{sub}</span>}
    </div>
    <Sparkline values={metric?.trend ?? []} variant={variant} label={title} />
  </article>
}

/** 轻量的折线/柱图空态：只显示提示，不画示意曲线（原型的曲线是静态演示）。 */
function EmptyTrend({ note, detail }: { note: string; detail?: string }) {
  return <div className="ch-plot-empty" role="status">
    <span>{note}{detail && <span className="ch-mini">{detail}</span>}</span>
  </div>
}

/** 页头 + 工具栏：去掉原「数据更新工具条」感，保留全部真实控件与状态。 */
export function HomeUpdate({ data, loading, error, auto, model, modelOptions, onModelChange, onAutoChange, onReload }: {
  data: Pick<Dashboard, 'source' | 'period' | 'generated_at'> | null
  loading: boolean
  error: string
  auto: boolean
  model: string
  modelOptions: NonNullable<Dashboard['model_options']>
  onModelChange: (model: string) => void
  onAutoChange: (checked: boolean) => void
  onReload: () => void
}) {
  const connected = Boolean(data && data.source.mode !== 'unconfigured')
  const time = connected ? data!.generated_at.slice(11, 16) : undefined
  const status = loading ? '正在更新' : error ? '更新失败' : time ? `更新于 ${time}` : '暂无更新记录'
  const state = loading ? 'loading' : error ? 'error' : time ? 'fresh' : 'empty'

  return <div className="ch-page-head">
    <div>
      <div className="ch-title-row"><h1>运营总览</h1>
        <span className="ch-update-pill" data-state={state} role="status">
          <span className="ch-dot" aria-hidden="true" />{status}
        </span>
      </div>
      <details className="ch-statistics"><summary>统计说明</summary><p className="ch-sub">
        <span className="ch-source-line" title={data?.source.label}>来源：{connected ? data!.source.label : '待服务器确认'}</span>
        {connected
          ? <>
            <span>昨日统计 <b>{data!.period.kpi_date}</b></span>
            <span className="ch-sep" aria-hidden="true" />
            <span>趋势 {data!.period.start_date} — {data!.period.end_date}</span>
            <span className="ch-sep" aria-hidden="true" />
            <span>{data!.period.time_zone} · {data!.period.date_basis || '自然日'}</span>
          </>
          : <span>数据暂不可用，等待数据源接入</span>}
      </p></details>
    </div>
    <div className="ch-toolbar">
      <div className="ch-field ch-date-group">
        <label htmlFor="ch-date-from">日期范围</label>

        <div className="ch-date-group">
          <input id="ch-date-from" className="ch-control" type="date"
            value={data?.period.start_date ?? ''} readOnly title="统计周期由服务端返回，暂不支持自选日期" aria-label="开始日期" />
          <span className="ch-dash" aria-hidden="true">—</span>
          <input id="ch-date-to" className="ch-control" type="date"
            value={data?.period.end_date ?? ''} readOnly title="统计周期由服务端返回，暂不支持自选日期" aria-label="结束日期" />
        </div>
      </div>
      <div className="ch-field">
        <label htmlFor="ch-model-select">设备型号</label>
        <select id="ch-model-select" className="ch-control" aria-label="设备型号筛选" value={model}
          onChange={event => onModelChange(event.target.value)}>
          {modelOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </div>
      <div className="ch-field">
        <label htmlFor="ch-auto-update">自动更新</label>
        <span id="ch-auto-update" className="ch-update-pill" title="每小时自动更新">
          <input type="checkbox" checked={auto} onChange={event => onAutoChange(event.target.checked)} aria-label="每小时自动更新" />
          每小时
        </span>
      </div>
      <div className="ch-field">
        <label aria-hidden="true">&nbsp;</label>
        <button type="button" className="ch-btn" disabled={loading} onClick={onReload}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
            <path d="M20 6v5h-5M4 18v-5h5" /><path d="M18.5 11A7 7 0 0 0 6 7.5L4 11M5.5 13A7 7 0 0 0 18 16.5L20 13" />
          </svg>
          {loading ? '更新中' : '刷新'}
        </button>
      </div>
    </div>
  </div>
}

/** 型号筛选下，后端可能给出 home.metrics / home.charts（真实设备主页数据）。 */
function ModelDashboard({ home, modelLabel, loading, dark }: {
  home?: Dashboard['home']; modelLabel: string; loading: boolean; dark: boolean
}) {
  const metrics = home?.metrics ?? []
  const charts = home?.charts ?? []
  return <div aria-busy={loading} aria-label={modelLabel}>
    {metrics.length > 0 && <section className="ch-kpi-grid" aria-label={`${modelLabel} 指标`}>
      {metrics.map((metric, index) => <article className={`ch-card ch-kpi k${(index % 4) + 1}`} key={metric.label}>
        <div className="ch-kpi-top"><span className="ch-kpi-title">{metric.label}</span></div>
        <KpiValue metric={metric} digits={metric.digits ?? 1} />
      </article>)}
    </section>}
    {charts.length > 0 && <section className="ch-charts-grid">
      {charts.map(trend => <article className="ch-card ch-chart-card" key={trend.label}>
        <div className="ch-chart-head"><h3>{trend.label}</h3></div>
        {trend.points.some(point => numeric(point.value))
          ? <div className="ch-chart"><LegacyChart height={238} label={trend.label} option={homeTrendOption(trend, dark)} /></div>
          : <EmptyTrend note="暂无趋势数据" />}
      </article>)}
    </section>}
    {!metrics.length && !charts.length && <div className="ch-card ch-plot-empty" role="status">
      {loading ? `正在读取 ${modelLabel} 数据` : `${modelLabel} 暂无可展示的数据`}
    </div>}
  </div>
}

export function HomeDashboard({ data, loading, modelLabel, modelSpecific, dark }: {
  data: Dashboard | null; loading: boolean; modelLabel: string; modelSpecific: boolean; dark: boolean
}) {
  const [activityMetric, setActivityMetric] = useState<ActivityMetric>('active_users')
  const [range, setRange] = useState<TrendRange>(7)

  if (data?.home) {
    return <ModelDashboard home={data?.home} loading={loading} modelLabel={modelLabel} dark={dark} />
  }

  const kpis = data?.kpis
  const daily = data?.daily ?? []
  const connected = Boolean(data && data.source.mode !== 'unconfigured')
  const unconfigured = data?.source.mode === 'unconfigured'
  const average = daily.length === 7 && daily.every(day => numeric(day.active_users))
    ? daily.reduce((total, day) => total + day.active_users, 0) / 7 : null
  const active = kpis?.active_users
  const hours = kpis?.treatment_hours
  const events = kpis?.reported_events
  const ahi = kpis?.avg_ahi
  const perDevice = numeric(hours?.value) && numeric(active?.value) && active!.value! > 0
    ? hours!.value! / active!.value! : null
  const ranged = range < daily.length ? daily.slice(-range) : daily
  const hasActiveSeries = ranged.some(day => numeric(day[activityMetric]))
  const hasReportedEvents = ranged.some(day => numeric(day.event_count))
  const rangeNote = loading && !data ? '正在读取数据' : !connected ? '等待数据源 · 全部为未知' : null
  const trendNote = loading && !data ? '趋势加载中' : connected ? '数据源未提供该指标' : '等待数据源'

  // 后端只有近 7 天，14/30 按钮在不足时禁用（原型里的 30 天序列是示意数据，不能照搬）。
  const rangeDisabled = (days: TrendRange) => days > 7 && days > daily.length

  return <div aria-busy={loading}>
    {unconfigured && <div className="ch-notice" role="status">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9" /><path d="M12 8v5M12 16.5v.01" />
      </svg>
      <span><b>数据暂不可用，请联系管理员。</b>当前数值均显示为「—」，不展示推测值。</span>
    </div>}

    <section className="ch-kpi-grid" aria-label="昨日关键指标">
      <KpiCard tone="k1" icon="active" title="昨日活跃用户" metric={active} digits={0}
        sub={average === null ? undefined : `近 7 天日均 ${formatNumber(average)} 人`}
        emptyNote={connected ? '数据源未提供活跃用户' : '连接后显示去重活跃用户与环比'} />
      <KpiCard tone="k2" icon="hours" title="昨日治疗时长" metric={hours} digits={1}
        sub={perDevice === null ? undefined : `单台均 ${formatNumber(perDevice)} h`}
        emptyNote={emptyNote(connected)} />
      <KpiCard tone="k3" icon="events" title="昨日设备上报事件" metric={events} digits={0}
        sub="设备侧口径" emptyNote={emptyNote(connected)} variant="bar" />
      <KpiCard tone="k4" icon="ahi" title={ahi?.label || '昨日平均 AHI'} metric={ahi} digits={2}
        sub="不作诊断依据" emptyNote={emptyNote(connected)} />
    </section>

    <div className="ch-section-head">
      <h2>趋势分析</h2>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <span className="ch-hint">近 {range} 天 · {data?.period.time_zone ?? 'Asia/Shanghai'} 自然日{rangeNote ? ` · ${rangeNote}` : ''}</span>
        <div className="ch-segments" role="group" aria-label="趋势时长">
          {rangeOptions.map(days => {
            const disabled = rangeDisabled(days)
            return <button type="button" key={days} aria-pressed={range === days} disabled={disabled}
              title={disabled ? '数据源当前仅提供近 7 天' : undefined}
              onClick={() => setRange(days)}>{days} 天</button>
          })}
        </div>
      </div>
    </div>
    <section className="ch-charts-grid">
      <article className="ch-card ch-chart-card">
        <div className="ch-chart-head">
          <div>
            <h3>活跃度与治疗趋势</h3>
            <p className="ch-cap">数据源提供：每日活跃人数 / 治疗时长（按自然日）</p>
          </div>
          <span className="ch-hint">{data ? `${data.period.start_date} — ${data.period.end_date}` : ''}</span>
        </div>
        <div className="ch-segments" role="group" aria-label="活跃趋势指标">
          {activityModes.map(mode => <button type="button" key={mode.value}
            aria-pressed={activityMetric === mode.value} onClick={() => setActivityMetric(mode.value)}>{mode.label}</button>)}
        </div>
        {hasActiveSeries
          ? <div className="ch-chart"><LegacyChart height={238}
            label={`近${range}天每日${activityMetric === 'active_users' ? '活跃人数' : '治疗时长'}`}
            option={activityOption(ranged, activityMetric, dark)} /></div>
          : <EmptyTrend note={trendNote}
            detail={`近 ${range} 天暂无${activityMetric === 'active_users' ? '活跃人数' : '治疗时长'}数据`} />}
      </article>
      <article className="ch-card ch-chart-card">
        <div className="ch-chart-head">
          <div>
            <h3>设备型号分布</h3>
            <p className="ch-cap">型号列表（来自当前数据源）· 未提供占比数据</p>
          </div>
        </div>
        <ModelListCard data={data} model={modelLabel} />
      </article>
    </section>

    <section className="ch-card ch-table-card">
      <div className="ch-table-head">
        <h3>当前筛选昨日汇总</h3>
        <span className="ch-cap">当前筛选真实指标，不代表多型号分组统计</span>
      </div>
      <div className="ch-table-scroll">
        <table className="ch-table">
          <thead><tr>
            <th scope="col">设备型号</th>
            <th scope="col">活跃用户（人）</th>
            <th scope="col">治疗时长（小时）</th>
            <th scope="col">上报事件（次）</th>
            <th scope="col">{ahi?.label || '平均 AHI'}{ahi?.unit ? `（${ahi.unit}）` : ''}</th>
          </tr></thead>
          <tbody>{connected ? <tr>
            <td>{modelSpecific ? modelLabel : '当前统计范围合计'}</td>
            <td>{formatNumber(active?.value, 0)}</td>
            <td>{formatNumber(hours?.value, 1)}</td>
            <td>{formatNumber(events?.value, 0)}</td>
            <td>{formatNumber(ahi?.value, 2)}</td>
          </tr> : <tr><td colSpan={5} className="ch-table-empty">{loading ? '正在读取当前筛选汇总' : '暂无当前筛选汇总数据'}</td></tr>}</tbody>
        </table>
      </div>
    </section>

    {data && <details className="ch-footnote"><summary>指标口径</summary>
      <div className="ch-row">
        <span><b>口径</b>：昨日统计按 {data.period.time_zone} 自然日；活跃用户为当日去重。</span>
        <span><b>边界</b>：设备上报指标（AHI / 呼吸事件指数）为设备侧口径，与工程候选事件不同口径，不作诊断依据。</span>
        <span><b>数据</b>：{data.source.label}；未连接时不展示推测数值。</span>
      </div>
    </details>}
  </div>
}

function emptyNote(connected: boolean) {
  return connected ? '数据源未提供该指标' : '等待接入'
}

/** 型号清单卡片：只展示数据源 model_options 中的真实型号，不画假饼图。 */
function ModelListCard({ data, model }: { data: Dashboard | null; model: string }) {
  const options = (data?.model_options ?? []).map(option => ({ ...option, label: homeModelLabel(option.value, option.label) }))
  if (!options.length) {
    return <div className="ch-plot-empty" role="status">
      <span>暂无型号列表</span>
    </div>
  }
  return <>
    <div className="ch-model-list">
      {options.filter(option => option.value !== 'all').map((option, index) =>
        <div className={`ch-model-row${option.label === model ? ' ch-on' : ''}`} key={option.value}>
          <i style={{ background: ['var(--ch-teal)', 'var(--ch-indigo)', 'var(--ch-blue)', 'var(--ch-amber)'][index % 4] }} aria-hidden="true" />
          <span className="ch-name">{option.label}</span>
          <span className="ch-num">型号</span>
        </div>)}
    </div>

  </>
}
