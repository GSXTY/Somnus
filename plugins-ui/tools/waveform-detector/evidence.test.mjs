import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const esbuild = require('../../../page_design/frontend/node_modules/esbuild')
const frontendRequire = createRequire(new URL('../../../page_design/frontend/package.json', import.meta.url))
const root = new URL('./src/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
async function source(name) {
  const result = await esbuild.build({ entryPoints: [root + name], bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'transform', external: ['react', 'react-dom'] })
  const module = { exports: {} }
  new Function('require', 'module', 'exports', 'React', result.outputFiles[0].text)(frontendRequire, module, module.exports, frontendRequire('react'))
  return module.exports
}
const { evidenceForRow, evidenceSections, decisionGroup } = await source('decisionEvidence.ts')
const { reviewEvents, filteredEventCsv, isEventVisible } = await source('reviewedEvents.ts')
const row = (id = 'R1', source_candidate_id = 'Q1') => ({ candidate_id: id, source_candidate_id, type: 'reduced', start_s: 0, end_s: 12, duration_s: 12, reason: 'published reason' })
const audit = (pub = 'R1', src = 'Q1', extra = {}) => ({ key: pub + ':' + src, stage: 'review', candidate_id: src, source_candidate_id: src, published_candidate_id: pub, start_s: 0, end_s: 12, status: 'accepted', ...extra })

test('ID reuse cannot override explicit published/source identity, and split source maps separately', () => {
  const first = audit('R1', 'Q1'), second = audit('R2', 'Q1')
  assert.deepEqual(evidenceForRow(row('R1'), [first, second]), [first])
  assert.deepEqual(evidenceForRow(row('R2'), [first, second]), [second])
  assert.deepEqual(evidenceForRow(row('R1'), [second, audit('R1', 'Q2')]), [])
  assert.deepEqual(evidenceForRow(row('R9'), [first]), [])
})

test('explicit multiple sources survive; multiple matching records stay separate; ambiguous legacy match stays unjoined', () => {
  const a = audit('R1', 'Q1', { source_candidate_ids: ['Q1', 'Q2'] })
  const b = audit('R1', 'Q2')
  assert.deepEqual(evidenceForRow(row('R1', 'Q2'), [a, b]), [a, b])
  assert.deepEqual(evidenceForRow(row('R1', 'Q3'), [a]), [])
  const legacy = { ...a, published_candidate_id: undefined }
  assert.deepEqual(evidenceForRow(row(), [legacy]), [legacy])
  assert.deepEqual(evidenceForRow(row(), [legacy, { ...legacy, key: 'another' }]), [])
})

test('uncertainty and unlinked accepted evidence are never described as review exclusions', () => {
  assert.equal(decisionGroup({ status: 'uncertain', event_status: 'rejected' }), 'unresolved')
  assert.equal(decisionGroup({ status: 'accepted' }), 'unresolved')
  assert.equal(decisionGroup({ status: 'rejected' }), 'excluded')
  assert.equal(decisionGroup({ status: 'merged' }), 'merged')
  const events = reviewEvents({ decision_evidence_version: 1, decision_evidence: [audit()] })
  assert.equal(events[0].group, 'unresolved')
  assert.match(events[0].evidenceNote, /缺少可唯一关联/)
  assert.ok(!isEventVisible(events[0], 'all'))
})

test('initial non-admission stays distinct and never changes formal counts or published CSV export', () => {
  const published = row()
  const records = [audit(), { key: 'screen0', stage: 'screening', admitted: false, source_candidate_id: 'Q0', screening_bounds_s: [0, 4], duration_lower_bound_s: 0 },
    { key: 'screen1', stage: 'screening', admitted: true, source_candidate_id: 'Q1', screening_bounds_s: [0, 12] }]
  const packet = { reviewed_events: [published], decision_evidence_version: 1, decision_evidence: records }
  const events = reviewEvents(packet)
  assert.equal(events.filter(e => isEventVisible(e, 'all')).length, 1)
  assert.equal(events.filter(e => e.group === 'screening').length, 1)
  assert.deepEqual(events[0].publishedRow, published)
  assert.equal(filteredEventCsv(events, 'all'), filteredEventCsv(reviewEvents({ reviewed_events: [published] }), 'all'))
})

test('zero and false are preserved, units remain uncalibrated, and raw/pressure/reference scopes never combine', () => {
  const published = { ...row(), flow_interval_amplitude: 0, flow_reference_amplitude: 100, flow_amplitude_metrics_scope: 'device_pressure_cycle_peak_excursion_medians' }
  const proof = audit('R1', 'Q1', { formal_timing: { valid: false, duration_lower_bound_s: 0 }, final_metrics: { flow_p95_minus_p5: 0 },
    verification: { verdict: 'uncertain', evidence: { observed_core_duration_s: 0, reference: { before: { peak_median: 0, reference_quality_passed: false }, after: { peak_median: 20 } },
      remaining_fractions: [0, .2], metrics: { ac_rms: { value: 0, reference: 10, remaining_fraction: 0 } } } } })
  const event = reviewEvents({ reviewed_events: [published], decision_evidence_version: 1, decision_evidence: [proof] })[0]
  const sections = evidenceSections(event)
  const raw = sections.find(s => s.title.startsWith('最终原始'))
  assert.equal(raw.fields.find(f => f.label === '原始幅度 P95−P5').value, '0')
  assert.ok(!raw.fields.some(f => f.label.includes('参考') || f.label.includes('比例')))
  assert.equal(sections.find(s => s.title.startsWith('原始波瓣')).fields.find(f => f.label === '前参考质量').value, '未通过')
  assert.equal(sections.find(s => s.title.startsWith('时长')).fields.find(f => f.label === '可信时长下界').value, '0 s')
  assert.equal(sections.find(s => s.title.startsWith('交流 RMS')).fields.find(f => f.label === '剩余比例').value, '0%')
  assert.ok(sections.flatMap(s => s.fields).some(f => f.value.includes('设备原始单位')))
})

test('old cached packets show missing evidence instead of inventing values', () => {
  const event = reviewEvents({ reviewed_events: [row()] })[0]
  const sections = evidenceSections(event)
  assert.equal(event.evidencePending, true)
  assert.match(sections[0].fields.find(f => f.label === '详细审计').value, /旧缓存/)
  assert.equal(sections[0].fields.find(f => f.label === '可信时长下界').value, '未记录')
})

test('details are a standalone focusable section; readouts retain all channel placeholders before hover', async () => {
  const React = frontendRequire('react'), server = frontendRequire('react-dom/server')
  const { ReviewedEventList } = await source('ReviewedEventList.tsx')
  const event = reviewEvents({ reviewed_events: [row()] })[0]
  const html = server.renderToStaticMarkup(React.createElement(ReviewedEventList, { events: [event], filter: 'all', selectedKey: event.key,
    clock: String, onSelect() {}, onFilter() {}, onExportType() {} }))
  assert.match(html, /当前候选判定证据/)
  assert.ok(html.indexOf('aria-label="当前候选判定证据"') > html.indexOf('</button>', html.indexOf('aria-current="true"')))
  const { WavePlot } = await source('WavePlot.tsx')
  const dataset = { times: new Float32Array([0, 1]), start: '', duration: 1, breakIndices: [], groups: [['F3（计算）', '漏气量']],
    tracks: ['F3（计算）', '漏气量'].map(name => ({ name, raw: new Float32Array([0, 1]), filtered: new Float32Array([0, 1]), color: '#000' })) }
  const plot = server.renderToStaticMarkup(React.createElement(WavePlot, { dataset, visible: ['F3（计算）', '漏气量'], viewport: { from: 0, to: 1 }, showRaw: true, showRhythm: false, showRate: false, events: [], onSelect() {}, onViewport() {}, onVisible() {}, onHideRate() {} }))
  assert.equal((plot.match(/class="wfd-sample-name"/g) || []).length, 2)
  assert.equal((plot.match(/class="wfd-sample-number"/g) || []).length, 4)
  assert.match(plot, /F3（计算）/)
})
