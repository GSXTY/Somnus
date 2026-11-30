/**
 * CSV → 绘图数据集（与 Detector V31 同一套时基）。
 *
 * 约定（来自 Detector 的 read_csv 实现）：
 *   - 第一列是时间，`YYYY-MM-DD HH:MM:SS`，同一整秒会在多行重复出现；
 *   - 同一整秒内的多行按该秒实际行数均匀展开为亚秒时间，这是估算时基，
 *     不代表独立通道采样率，也不还原缺失样本；
 *   - 其余列按通道读取，缺值记为 NaN，绘图时断开。
 *
 * 本模块不依赖 React / DOM，便于用 node 直接测。
 */

export type Mark = {
  type: string
  start: number
  end: number
  duration: number
  durationClass: string
  cause: string
  flags: string[]
  raw: Record<string, string>
}

export type Track = { name: string; values: Float64Array; color: string }

export type Dataset = {
  name: string
  start: string
  duration: number
  times: Float64Array
  tracks: Track[]
}

export const COLORS = ['#2f7d6b', '#c9761f', '#8b8f96', '#b8860b', '#7a4fb5', '#1f5fa8', '#c0392b']
export const MAX_TRACKS = 6

/** 默认展示的通道，按优先级匹配表头。 */
const CHANNEL_RULES: RegExp[] = [
  /^气压1$/, /^气压2$/, /差压/, /^控制压力$/, /^治疗压$/, /^流量$/, /漏气/,
]

export function decodeBuffer(buffer: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    return new TextDecoder('gbk').decode(buffer)
  }
}

/** `YYYY-MM-DD HH:MM:SS` → 秒（只用于做差）。 */
export function parseStamp(text: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(text)
  if (!match) return NaN
  const [, y, mo, d, h, mi, s] = match
  return Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s)) / 1000
}

export function splitLine(line: string): string[] {
  if (!line.includes('"')) return line.split(',')
  const out: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]
    if (quoted) {
      if (ch === '"') { if (line[i + 1] === '"') { field += '"'; i += 1 } else quoted = false } else field += ch
      continue
    }
    if (ch === '"') { quoted = true; continue }
    if (ch === ',') { out.push(field); field = ''; continue }
    field += ch
  }
  out.push(field)
  return out
}

export function pickTrackColumns(header: string[]): { index: number; name: string }[] {
  const available = header.map((name, index) => ({ name: name.trim(), index })).slice(1)
  const picked: { index: number; name: string }[] = []
  for (const pattern of CHANNEL_RULES) {
    const found = available.find(item => pattern.test(item.name) && !picked.some(p => p.index === item.index))
    if (found) picked.push(found)
    if (picked.length >= MAX_TRACKS) break
  }
  if (!picked.length) picked.push(...available.slice(0, 3))
  return picked
}

export type ParseResult = { dataset: Dataset; rows: number; skipped: number; milliseconds: number }

/** 解析文本内容（纯函数，便于测试）。 */
export function parseDataset(text: string, name: string): ParseResult {
  const started = Date.now()
  const lines = text.split('\n')
  if (lines.length < 3) throw new Error('CSV 至少需要两行数据')
  const header = splitLine(lines[0]).map(value => value.replace(/^\uFEFF/, '').trim())
  const columns = pickTrackColumns(header)
  if (!columns.length) throw new Error('没有找到可绘制的数值通道')

  const capacity = lines.length
  const stampAt = new Float64Array(capacity)
  const values = columns.map(() => new Float64Array(capacity))
  let n = 0
  let skipped = 0
  let startText = ''
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i]
    if (!line || line.length < 4) { skipped += 1; continue }
    const cells = splitLine(line)
    const stamp = parseStamp(cells[0] ?? '')
    if (!Number.isFinite(stamp)) { skipped += 1; continue }
    if (!startText) startText = (cells[0] ?? '').trim()
    stampAt[n] = stamp
    for (let c = 0; c < columns.length; c += 1) {
      const value = Number(cells[columns[c].index])
      values[c][n] = Number.isFinite(value) ? value : NaN
    }
    n += 1
  }
  if (n < 2) throw new Error('没有解析到有效数据行')

  // 同一整秒内的多行按该秒实际行数均匀展开（Detector 的时基约定）。
  const times = new Float64Array(n)
  const base = stampAt[0]
  let i = 0
  while (i < n) {
    let j = i
    while (j + 1 < n && stampAt[j + 1] === stampAt[i]) j += 1
    const span = j - i + 1
    for (let k = 0; k < span; k += 1) times[i + k] = stampAt[i] - base + (span > 1 ? k / span : 0)
    i = j + 1
  }

  const tracks: Track[] = columns.map((column, index) => ({
    name: column.name,
    values: values[index].subarray(0, n),
    color: COLORS[index % COLORS.length],
  }))

  return {
    dataset: {
      name,
      start: startText,
      duration: times[n - 1],
      times: times.subarray(0, n),
      tracks,
    },
    rows: n,
    skipped,
    milliseconds: Date.now() - started,
  }
}

/** 从 File/Blob 读取并解析。 */
export async function readDataset(
  file: Blob & { name?: string },
  onProgress?: (text: string) => void,
): Promise<ParseResult> {
  onProgress?.('正在解码 CSV…')
  const text = decodeBuffer(await file.arrayBuffer())
  onProgress?.('正在解析数据行…')
  return parseDataset(text, file.name ?? 'recording.csv')
}

export function parseMarks(text: string): Mark[] {
  const rows = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean)
  if (!rows.length) return []
  const header = splitLine(rows[0]).map(value => value.trim())
  return rows.slice(1).map(line => {
    const cells = splitLine(line)
    const row = Object.fromEntries(header.map((name, index) => [name, cells[index] ?? '']))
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
    } satisfies Mark
  }).filter((item): item is Mark => item !== undefined)
}

/** 第一个 ≥ value 的下标。 */
export function lowerBound(times: Float64Array, value: number): number {
  let lo = 0
  let hi = times.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (times[mid] < value) lo = mid + 1
    else hi = mid
  }
  return lo
}


/** 把数据集起始时间 + 偏移秒数格式化成本地时钟。 */
export function makeClock(start: string | undefined) {
  const base = start ? Date.parse(start.replace(" ", "T")) : NaN;
  return (seconds: number): string => {
    if (!Number.isFinite(base)) {
      const total = Math.max(0, Math.floor(seconds));
      return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
    }
    const at = new Date(base + seconds * 1000);
    return `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}:${String(at.getSeconds()).padStart(2, "0")}`;
  };
}
