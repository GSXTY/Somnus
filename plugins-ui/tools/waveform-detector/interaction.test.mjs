import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
const require = createRequire(import.meta.url)
const esbuild = require('../../../page_design/frontend/node_modules/esbuild')
async function sourceModule(name) {
  const result = await esbuild.build({ entryPoints: [new URL('./src/' + name, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')], bundle: true, write: false, format: 'esm', platform: 'node' })
  return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'))
}
const { envelopeIndices } = await sourceModule('waveEnvelope.ts')
const { eventAppearance } = await sourceModule('eventAppearance.ts')

test('event types have consistent, distinct colors and retain readable labels', () => {
  const reduced = eventAppearance({ group: 'respiratory', type: 'reduced' })
  const absent = eventAppearance({ group: 'respiratory', type: 'near_absent' })
  const gap = eventAppearance({ group: 'device', type: 'data_gap' })
  assert.equal(new Set([reduced.color, absent.color, gap.color]).size, 3)
  assert.notEqual(reduced.name, absent.name)
  assert.equal(gap.line, 'dashed')
})

test('dense views preserve extrema, endpoints, sample order and all missing/gap blocks', () => {
  const values = Float32Array.from({ length: 1_000_000 }, (_, i) => Math.sin(i * .017))
  values[300] = 9999; values[301] = -9999; values[800] = NaN
  const breaks = [1025, 300001]
  const indices = envelopeIndices(values, 5, values.length - 3, 900, breaks)
  assert.equal(indices[0], 5)
  assert.equal(indices.at(-1), values.length - 4)
  assert.ok(indices.includes(300) && indices.includes(301) && indices.includes(800))
  for (const gap of breaks) assert.ok(indices.includes(gap) && indices.includes(gap - 1))
  assert.ok(indices.length < 20_000)
  for (let i = 1; i < indices.length; i++) assert.ok(indices[i] > indices[i - 1])
  for (let start = 256; start + 256 < values.length - 3; start += 256) {
    const finite = Array.from(values.slice(start, start + 256)).filter(Number.isFinite)
    const retained = indices.filter(i => i >= start && i < start + 256).map(i => values[i]).filter(Number.isFinite)
    assert.equal(Math.min(...retained), Math.min(...finite))
    assert.equal(Math.max(...retained), Math.max(...finite))
  }
  assert.deepEqual(envelopeIndices(values, 250, 350, 900, breaks), Array.from({ length: 100 }, (_, i) => i + 250))
})

test('normal zoom retains every sample, including short peaks', () => {
  const values = new Float32Array(5000)
  values[3100] = 1
  assert.equal(envelopeIndices(values, 0, 5000, 900, []).length, 5000)
})

test('raw CSV submenu is removed while event export stays', async () => {
  const source = await readFile(new URL('./src/ReviewedEventList.tsx', import.meta.url), 'utf8')
  assert.ok(!source.includes('CSV_FILES') && !source.includes('onExport(file.name)'))
  assert.ok(source.includes('onExportType(filter)'))
})

const { buildPeakBreathRates, buildBreathRates } = await sourceModule('breathRates.ts')
test('rhythm matches report peak-cycle formula, start positions and continuity', () => {
  const row = (id, start, end, extra = {}) => ({ candidate_cycle_id: id, segment: 1,
    start_s: start, end_s: end, interval_s: end - start, candidate_valid: true, ...extra })
  const cycles = [row(1, 0, 4), row(2, 4, 7), row(3, 7, 10, { candidate_valid: false }),
    row(4, 10, 14), row(5, 14.0000001, 18), row(6, 18, 22, { segment: 2 }), row(7, 22, 26, { segment: 2 })]
  const points = buildPeakBreathRates(cycles)
  assert.deepEqual(points.map(p => p.at), [0, 4, 10, 14.0000001, 18, 22])
  assert.deepEqual(points.map(p => p.rate), cycles.filter(c => c.candidate_valid).map(c => 60 / c.interval_s))
  assert.deepEqual(points.map(p => p.connected), [false, true, false, true, false, true])
  const gapped = buildPeakBreathRates(cycles, [[23, 24]])
  assert.equal(gapped.length, 5)
  assert.ok(!gapped.some(p => p.start < 24 && p.end > 23))
  assert.deepEqual(buildPeakBreathRates([]), [])
  assert.equal(buildPeakBreathRates([row(1, 0, 4, { interval_s: 0 })]).length, 0)
  const legacy = buildBreathRates([{ cycle_id: 1, segment: 1, start_s: 0, end_s: 4,
    RR_estimate_per_min: 15, feature_valid: true }])
  assert.equal(legacy[0].at, 2)
})

test('present empty peak cycles stay empty; only absent old field selects legacy', async () => {
  const source = await readFile(new URL('./src/WavePlot.tsx', import.meta.url), 'utf8')
  assert.ok(source.includes('Array.isArray(analysis.peak_cycles) ? buildPeakBreathRates(analysis.peak_cycles, missing)'))
  assert.ok(source.includes(': buildBreathRates(analysis.features, missing)'))
})

const { denseEnvelopeIndices } = await sourceModule('waveEnvelope.ts')
const { orderDisplayGroups } = await sourceModule('signal.ts')
test('F3 existing panel is immediately above leak, without reinterpreting pressure channels', () => {
  const pressure = ['气压1−气压3（补偿）']
  assert.deepEqual(orderDisplayGroups([pressure, ['流量'], ['漏气量'], ['F3（计算）']]),
    [pressure, ['流量'], ['F3（计算）'], ['漏气量']])
  assert.deepEqual(orderDisplayGroups([pressure, ['流量'], ['漏气量']]), [pressure, ['流量'], ['漏气量']])
  assert.deepEqual(orderDisplayGroups([['F3（计算）'], ['流量']]), [['F3（计算）'], ['流量']])
})

test('ordinary zoom allocates no index array, medium zoom reuses exact multiscale summaries', () => {
  const values = Float32Array.from({ length: 80_000 }, (_, i) => Math.sin(i * .3))
  values[504] = 999
  const gaps = [1025]
  assert.equal(denseEnvelopeIndices(values, 0, 5000, 900, gaps), undefined)
  const dense = denseEnvelopeIndices(values, 0, 80_000, 900, gaps)
  assert.ok(dense.length < 8000)
  assert.ok(dense.includes(504) && dense.includes(1025) && dense.includes(1024))
  assert.deepEqual(denseEnvelopeIndices(values, 0, 80_000, 900, gaps), dense)
  const shifted = denseEnvelopeIndices(values, 29, 79_991, 900, gaps)
  assert.equal(shifted[0], 29)
  assert.equal(shifted.at(-1), 79_990)
})
