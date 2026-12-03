import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
const require = createRequire(import.meta.url)
const frontendRequire = createRequire(new URL('../../../page_design/frontend/package.json', import.meta.url))
const esbuild = require('../../../page_design/frontend/node_modules/esbuild')
const React = frontendRequire('react')
const { renderToStaticMarkup } = frontendRequire('react-dom/server')

async function source(name) {
  const result = await esbuild.build({ entryPoints: [new URL('./src/' + name, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')],
    bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'transform', external: ['react', 'react-dom'] })
  const module = { exports: {} }
  new Function('require', 'module', 'exports', 'React', result.outputFiles[0].text)(frontendRequire, module, module.exports, React)
  return module.exports
}
const { DETECTION_TOOL_NAMES, DETECTION_TASK_EVENT, detectionToolRecord, openDetectionTask } = await source('detectionToolAction.ts')
const { DetectionToolResult, registerDetectionToolViews } = await source('DetectionToolResult.tsx')
const refA = 'view_' + 'a'.repeat(64), refB = 'view_' + 'b'.repeat(64)
const block = (value, extra = {}) => ({ kind: 'tool-result', isError: false, content: [{ type: 'text', text: JSON.stringify(value) }], ...extra })
const tool = DETECTION_TOOL_NAMES[2]

test('only successful recorded detection tools with a top-level opaque report reference offer actions', () => {
  const value = { status: 'done', report_ref: refA, total: 3 }
  assert.equal(detectionToolRecord(tool, 'result', block(value)).reportRef, refA)
  assert.equal(detectionToolRecord(tool, 'result', block(value)).text, JSON.stringify(value))
  for (const [name, phase, data] of [
    ['assistant', 'result', block(value)], [tool, 'start', block(value)],
    [tool, 'result', block(value, { isError: true })], [tool, 'result', block(value, { isError: undefined })],
    [tool, 'result', block(value, { kind: 'assistant' })],
    [tool, 'result', block({ metadata: { report_ref: refA } })],
    [tool, 'result', block({ report_ref: 'http://127.0.0.1/report' })],
    [tool, 'result', block({ report_ref: '../../run' })],
  ]) assert.equal(detectionToolRecord(name, phase, data).reportRef, undefined)
});

test('unmounted viewer retains the latest click and mounted viewer receives references before navigation', () => {
  const target = new EventTarget(), steps = []
  openDetectionTask(refA, target, ref => steps.push(['navigate', ref]))
  assert.deepEqual(target.__somnusPendingDetectionTask, { reportRef: refA })
  openDetectionTask(refB, target, ref => steps.push(['navigate', ref]))
  assert.deepEqual(target.__somnusPendingDetectionTask, { reportRef: refB })
  const seen = []
  target.addEventListener(DETECTION_TASK_EVENT, event => {
    seen.push(event.detail.reportRef)
    steps.push(['event', event.detail.reportRef])
    assert.equal(target.__somnusPendingDetectionTask.reportRef, event.detail.reportRef)
  })
  openDetectionTask(refA, target, ref => steps.push(['navigate', ref]))
  openDetectionTask(refB, target, ref => steps.push(['navigate', ref]))
  assert.deepEqual(seen, [refA, refB])
  assert.deepEqual(steps.slice(-4), [['event', refA], ['navigate', refA], ['event', refB], ['navigate', refB]])
  assert.deepEqual(target.__somnusPendingDetectionTask, { reportRef: refB })
  assert.throws(() => openDetectionTask('arbitrary-run-id', target, () => assert.fail('must not navigate')), /引用无效/)
  assert.deepEqual(target.__somnusPendingDetectionTask, { reportRef: refB })
});

test('native tool view preserves original result text and renders an actual button, not a model-authored URL', () => {
  const value = { report_ref: refA, status: 'done', note: '<script>untrusted</script>' }
  const html = renderToStaticMarkup(React.createElement(DetectionToolResult, { toolName: tool, phase: 'result', block: block(value), navigate() {} }))
  assert.match(html, /<button type="button"/)
  assert.match(html, /在检测工具中查看/)
  assert.match(html, /report_ref/)
  assert.match(html, /&lt;script&gt;untrusted&lt;\/script&gt;/)
  assert.doesNotMatch(html, /<a |<script>/)
  const error = renderToStaticMarkup(React.createElement(DetectionToolResult, { toolName: tool, phase: 'result', block: block(value, { isError: true }), navigate() {} }))
  assert.doesNotMatch(error, /<button/)
  assert.match(error, /report_ref/)
});

test('registers only the four keyed native detection views and releases all registrations', () => {
  const entries = [], released = []
  const ctx = { slots: {
    inject(name, factory) { assert.equal(name, 'tool.call.toolview'); const stop = factory(); return () => { released.push(name); stop() } },
    register(options, component) { entries.push([options, component]); return () => released.push(options.key) },
  } }
  const dispose = registerDetectionToolViews(ctx, () => {})
  assert.deepEqual(entries.map(([options]) => options.key), [...DETECTION_TOOL_NAMES])
  assert.ok(entries.every(([options, component]) => options.name === 'tool.call.toolview' && typeof component === 'function'))
  dispose()
  assert.equal(released.length, 8)
});
