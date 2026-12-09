import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
const require = createRequire(new URL('../../page_design/frontend/package.json', import.meta.url));
const ts = require(process.env.SOMNUS_FRONTEND_NODE_MODULES ? process.env.SOMNUS_FRONTEND_NODE_MODULES + '/typescript' : 'typescript');
const plain = value => JSON.parse(JSON.stringify(value));
const metric = (value, unit = '人', label = '上报值') => ({ value, previous: null, trend: [], unit, label });
const base = () => ({ schema_version: 1, source: { mode: 'live', connected: true, label: '测试聚合' }, generated_at: '2026-12-07T00:00:00+08:00', period: { start_date: '2026-11-30', end_date: '2026-12-06', kpi_date: '2026-12-06', time_zone: 'Asia/Shanghai' }, kpis: { active_users: metric(2), treatment_hours: metric(4, '小时'), reported_events: metric(null, '次'), avg_ahi: metric(1, '次/小时', '昨日平均 AHI') }, daily: [{ date: '2026-12-04', active_users: 2, treatment_hours: null }, { date: '2026-12-05', active_users: 2, treatment_hours: 8 }, { date: '2026-12-06', active_users: 2, treatment_hours: 4 }] });
function harness(globals = {}) {
  const cache = new Map(), state = []; let cursor = 0, chart;
  const react = { useState(initial) { const index = cursor++; if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial; return [state[index], value => { state[index] = value; }]; } };
  const jsx = (type, props) => typeof type === 'function' ? type(props) : ({ type, props });
  function load(name) {
    if (cache.has(name)) return cache.get(name);
    const exports = {}; cache.set(name, exports);
    const code = ts.transpileModule(readFileSync(new URL('./src/' + name + (name.endsWith('Panels') || name === 'LegacyHomeDashboard' ? '.tsx' : '.ts'), import.meta.url), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
    vm.runInNewContext(code, { exports, Intl, Date, Map, Set, Number, Math, Object, Blob, URL, setTimeout, navigator: {}, document: { getElementById() { return null; } }, ...globals, require: dependency => {
      if (dependency === 'react') return react;
      if (dependency === 'react/jsx-runtime') return { jsx, jsxs: jsx };
      if (dependency === './LegacyChart') return { LegacyChart: props => { chart = props.option; return { type: 'chart', props }; } };
      if (dependency === './homeChartAppearance') return { refinedTrendOption: (trend, _dark, selectedDate) => ({ ...trend, selectedDate }) };
      if (dependency.includes('logic.mjs')) return { formatNumber: value => value == null ? '—' : String(value) };
      if (dependency.startsWith('./')) return load(dependency.slice(2));
      throw new Error('Unexpected dependency ' + dependency);
    } });
    return exports;
  }
  return { load, render(fn) { cursor = 0; return fn(); }, get chart() { return chart; } };
}
const nodes = node => Array.isArray(node) ? node.flatMap(nodes) : node && typeof node === 'object' ? [node, ...nodes(node.props?.children)] : [];
const text = node => Array.isArray(node) ? node.map(text).join('') : node && typeof node === 'object' ? text(node.props?.children) : node == null || typeof node === 'boolean' ? '' : String(node);

test('dashboard API forwards real range and rejects old server seven-day response for longer requests', async () => {
  let requested, packet=base(); const exports={};
  const code=ts.transpileModule(readFileSync(new URL('../../page_design/frontend/src/shared/api.ts',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  vm.runInNewContext(code,{exports,Date,Promise,Error,DOMException,URLSearchParams,setTimeout,clearTimeout,require:name=>name.includes('nativeFetch')?{nativeFetch:async(url)=>{requested=url;return{ok:true,json:async()=>packet};}}:name.includes('logic')?{validateDashboard:value=>value}:{}});
  await exports.fetchDashboard('live','all',new AbortController().signal,7);assert.ok(!requested.includes('days='));
  await assert.rejects(()=>exports.fetchDashboard('live','all',new AbortController().signal,14),/服务器尚未支持/);assert.ok(requested.includes('days=14'));
  packet={...base(),period:{...base().period,start_date:'2026-11-07'}};
  const result=await exports.fetchDashboard('live','all',new AbortController().signal,30);assert.equal(result.period.start_date,'2026-11-07');assert.ok(requested.includes('days=30'));
});

test('date evidence normalizes only within a metric and ranks known values including zero', () => {
  const { metricMagnitude, rankedDates } = harness().load('homeAnalysis');
  const rows = [{date:'2026-12-04',values:{a:0,b:100}}, {date:'2026-12-05',values:{a:2,b:200}}, {date:'2026-12-06',values:{a:null,b:0}}, {date:'2026-12-03',values:{a:2,b:null}}];
  assert.equal(metricMagnitude(rows,'a',2),1); assert.equal(metricMagnitude(rows,'b',100),.5); assert.equal(metricMagnitude(rows,'a',null),null); assert.equal(metricMagnitude(rows,'a',0),0);
  assert.deepEqual(plain(rankedDates(rows,'a').map(row=>row.date)),['2026-12-05','2026-12-03','2026-12-04']);
  assert.deepEqual(plain(rows.map(row=>row.date)),['2026-12-04','2026-12-05','2026-12-06','2026-12-03']);
});

test('matrix and date ranking share date selection, preserve missing cells and never rank missing as zero', () => {
  const h = harness(), components=h.load('HomeAnalysisPanels'); let date='';
  const columns=[{key:'a',label:'上报用户',unit:'人',digits:0}],rows=[{date:'2026-12-04',values:{a:0}},{date:'2026-12-05',values:{a:null}},{date:'2026-12-06',values:{a:10}}];
  const props=()=>({columns,rows,selectedDate:date,onSelectDate:value=>{date=value;}});
  let matrix=h.render(()=>components.DailyMatrix(props())); const cells=nodes(matrix).filter(node=>node.props?.className==='ch-matrix-cell');
  assert.equal(cells.length,3);assert.equal(cells[0].props['data-missing'],undefined);assert.equal(cells[1].props['data-missing'],true);assert.match(cells[1].props['aria-label'],/暂无数据/);
  cells[2].props.onClick(); assert.equal(date,'2026-12-06');
  let ranking=h.render(()=>components.DateRanking(props())); let ranks=nodes(ranking).filter(node=>node.props?.className==='ch-rank-row');
  assert.equal(ranks.length,2);assert.equal(ranks[0].props['aria-pressed'],true);assert.match(text(ranks[1]),/2026-12-04/);
  ranks[1].props.onClick();matrix=h.render(()=>components.DailyMatrix(props()));assert.equal(nodes(matrix).find(node=>node.props?.className==='ch-matrix-cell').props['aria-pressed'],true);
});

test('period statistics use person-days and common date coverage, without averaging orphan hours', () => {
  const { analyzeDashboard } = harness().load('homeAnalysis'); const data = base();
  let result = analyzeDashboard(data, 'all'); assert.equal(result.summary[0].value, 6); assert.equal(result.summary[0].unit, '人日'); assert.match(result.summary[0].note, /3\/7/); assert.equal(result.summary[2].value, 3); assert.match(result.summary[2].note, /2\/7/);
  data.daily[0] = { date: '2026-12-04', active_users: 0, treatment_hours: 10 }; result = analyzeDashboard(data, 'all'); assert.equal(result.summary[2].value, null); assert.match(result.summary[2].note, /人数为零/);
});

test('specialized rate series are not added; missing and duplicate days stay unknown and zero stays zero', () => {
  const { analyzeDashboard } = harness().load('homeAnalysis'); const data = base();
  data.home = { metrics: [], charts: [{ label: '每日上报用户', unit: '人', points: [{ date: '2026-12-04', value: 0 }, { date: '2026-12-05', value: 2 }, { date: '2026-12-05', value: 4 }] }, { label: '平均 AHI', unit: '次/小时', points: [{ date: '2026-12-04', value: 3 }, { date: '2026-12-05', value: 4 }] }] };
  const result = analyzeDashboard(data, 'YA43'); assert.equal(result.summary.length, 1); assert.equal(result.summary[0].value, 0); assert.equal(result.rows[0].values.series_0, 0); assert.equal(result.rows[1].values.series_0, null); assert.match(result.observations.find(item => item.title === '数据覆盖').text, /统计范围 7 天，返回 2/);
});

test('authenticated operations envelope is canonical when present instead of independently recalculating it', () => {
  const { analyzeDashboard } = harness().load('homeAnalysis'); const data = base();
  data.operations = { schema_version: 1, daily: { columns: [{ key: 'users', label: '后端上报用户', unit: '人' }], rows: [{ date: '2026-12-06', values: { users: 5 } }] }, summary: [{ label: '累计上报人日', value: 10, unit: '人日', known_days: 2, total_days: 7, note: '不是周期去重人数' }], observations: [{ kind: 'peak', text: '已返回峰值', date: '2026-12-06' }] };
  const result = analyzeDashboard(data, 'all'); assert.equal(result.rows[0].values.users, 5); assert.equal(result.summary[0].value, 10); assert.equal(result.observations[0].text, '已返回峰值');
});

test('daily sorting is stable, unknown last; CSV exports only displayed rows and escapes formulas', () => {
  const { sortedDailyRows, dailyCSV } = harness().load('homeAnalysis');
  const rows = [{ date: '2026-12-04', values: { x: null } }, { date: '2026-12-06', values: { x: 0 } }, { date: '2026-12-05', values: { x: 3 } }];
  const sorted = sortedDailyRows(rows, 'x'); assert.deepEqual(plain(sorted.map(row => row.date)), ['2026-12-05', '2026-12-06', '2026-12-04']);
  const csv = dailyCSV(base(), '=BAD', [{ key: 'x', label: '=FORMULA', unit: '人', digits: 0 }], sorted); assert.ok(csv.startsWith('\ufeff')); assert.ok(csv.includes('"\'=BAD"')); assert.ok(csv.includes('"\'=FORMULA（人）"')); assert.ok(csv.includes('"2026-12-04",""')); assert.ok(csv.includes('"2026-12-06","0"')); assert.ok(csv.indexOf('2026-12-05","3') < csv.indexOf('2026-12-06","0'));
});

test('expanded overview shows returned evidence and selecting a daily row locates the same trend', () => {
  const run = harness(); const Component = run.load('LegacyHomeDashboard').HomeDashboard;
  const render = () => run.render(() => Component({ data: base(), model: 'all', modelLabel: 'YA70 · 全部型号', loading: false, dark: false, trendLabel: '', onTrendChange() {} }));
  let tree = render(); assert.match(text(tree), /近 7 天汇总/); assert.match(text(tree), /数据观察/); assert.match(text(tree), /每日上报明细/); assert.match(text(tree), /累计上报人日/); assert.ok(!text(tree).includes('使用达标率'));
  const day = nodes(tree).find(node => node.type === 'button' && text(node) === '2026-12-05'); day.props.onClick(); tree = render(); assert.equal(run.chart.selectedDate, '2026-12-05'); assert.match(text(tree), /清除选择/);
});

test('single overview preserves specialized product fields and ignores obsolete user/product section preferences', () => {
  const run = harness(); const Component = run.load('LegacyHomeDashboard').HomeDashboard;
  const data = base(); data.home = { metrics: [{ label: '昨日上报用户', value: 2, unit: '人' }, { label: '昨日设备上报鼾声次数', value: 10, unit: '次' }], charts: [{ label: '每日上报用户', unit: '人', points: [{ date: '2026-12-06', value: 2 }] }] };
  const render = () => run.render(() => Component({ data, model: 'YA46', modelLabel: 'YA46', loading: false, dark: false, trendLabel: '', onTrendChange() {} }));
  for (const section of ['users','product']) {
    run.load('homeViewState').homeSectionPreferences.save('YA46',{section,date:'2026-12-06'});
    const tree=render(); assert.match(text(tree), /产品字段与口径/); assert.match(text(tree), /鼾声次数/); assert.match(text(tree), /每日指标矩阵/); assert.ok(!text(tree).includes('平均 AHI'));
    assert.ok(!nodes(tree).some(node=>node.props?.className==='ch-view-tabs')); assert.ok(!text(tree).includes('用户分析')); assert.ok(!text(tree).includes('PRODUCT OVERVIEW'));
  }
});

test('range control offers bounded 7, 14, 30 day choices without pointless settings menu', () => {
  const h=harness(), Header=h.load('LegacyHomeDashboard').HomeUpdate; let days=14;
  const tree=h.render(()=>Header({data:base(),loading:false,error:'',days,model:'all',modelOptions:[{value:'all'}],onModelChange(){},onDaysChange:v=>{days=v;},onReload(){}}));
  const range=nodes(tree).find(node=>node.props?.id==='ch-range-select');assert.ok(range);assert.equal(range.props.value,14);
  assert.deepEqual(nodes(range).filter(node=>node.type==='option').map(node=>node.props.value),[7,14,30]);
  range.props.onChange({target:{value:'30'}});assert.equal(days,30);
  assert.ok(!nodes(tree).some(node=>node.props?.className==='ch-query-settings'));
  assert.ok(!nodes(tree).some(node=>node.type==='input'&&node.props?.type==='checkbox'));
});
test('period summary heading follows selected range and does not relabel daily KPIs',()=>{
  const h=harness(), Component=h.load('HomeAnalysisPanels').PeriodSummary;
  const tree=h.render(()=>Component({days:30,metrics:[]}));assert.match(text(tree),/30/);assert.ok(!text(tree).includes('7'));
});

test('period cards retain precise units and definitions in expandable help while using concise labels',()=>{
  const h=harness(), Component=h.load('HomeAnalysisPanels').PeriodSummary;
  const tree=h.render(()=>Component({metrics:[{label:'已返回上报人日',value:5,unit:'人日',digits:0,note:'同一用户跨日重复计入，不是周期去重人数'},{label:'已返回日期人日均时长',value:4,unit:'小时 / 人日',digits:1,note:'总时长 ÷ 同日期人数合计'}]}));
  assert.match(text(tree),/累计上报人日/);assert.match(text(tree),/人日平均时长/);assert.match(text(tree),/不是周期去重人数/);
  assert.equal(nodes(tree).filter(node=>node.type==='details').length,2);assert.ok(!text(tree).includes('已返回日期人日均时长'));
});
