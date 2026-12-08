import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../package.json',import.meta.url)),esbuild=createRequire(require.resolve('vite/package.json'))('esbuild'),React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
async function load(name){const result=await esbuild.build({entryPoints:[fileURLToPath(new URL('../src/feedback/'+name,import.meta.url))],bundle:true,write:false,format:'cjs',platform:'node',packages:'external',loader:{'.css':'empty'}});const module={exports:{}};new Function('module','exports','require',result.outputFiles[0].text)(module,module.exports,require);return module.exports;}
const {weeklyPeriod,weeklyPresentation,localPreviewWeekFilters}=await load('weeklyPresentation.ts'),{FeedbackWeeklyReport}=await load('FeedbackWeeklyReport.tsx');
const base={id:'week_2026-11-23',week_start:'2026-11-23',week_end:'2026-11-30',generated_at:100,issue_count:5,method:'rules-v1',model_status:'not_enabled',counts:{total:5,new:1,in_progress:1,resolved:2,closed:1,deferred:0},categories:[{category:'bug',count:3},{category:'other',count:2}],products:[{product:'YA70A',count:5}],questions:[{title:'Synthetic recurring question',summary:'Synthetic summary',category:'bug',product:'YA70A',count:3,source_issue_ids:['synthetic']}],summary_text:'RULES_SOURCE',source_issue_ids:['synthetic'],source_issue_count:5,source_ids_truncated:true,questions_truncated:true,question_group_count:12};
const html=report=>renderToStaticMarkup(React.createElement(FeedbackWeeklyReport,{report,onIssue(){},onWeek(){}}));
test('weekly exclusive end displays Sunday including leap and year boundaries without changing stored range',()=>{
 for(const [start,end,display] of [['2026-11-23','2026-11-30','2026-11-29'],['2024-02-26','2024-03-04','2024-03-03'],['2025-12-29','2026-01-05','2026-01-04']]){const value=weeklyPeriod(start,end);assert.equal(value.end,display);assert.equal(value.valid,true);}
 assert.equal(weeklyPeriod('2026-11-24','2026-12-01').valid,false);assert.equal(weeklyPeriod('2026-02-30','2026-03-09').valid,false);const report=html(base);assert(report.includes('2026-11-23 — 2026-11-29'));assert(report.includes('至 2026-11-30 前'));
});
test('weekly cards describe a recorded cohort snapshot, never weekly resolution flow or global backlog',()=>{
 const p=weeklyPresentation(base);assert.equal(p.active,2);assert.equal(p.resolved,2);assert.equal(p.closed,1);const rendered=html(base);for(const label of ['本期录入','生成时状态','高频问题','问题分类','产品分布','前 1 组 / 共 12 组'])assert(rendered.includes(label),label);assert(!rendered.includes('本周解决数'));assert(!rendered.includes('同比'));assert(!rendered.includes('环比'));assert(!rendered.includes('负责人'));
 const projected=html({...base,projection:'current_visible',filtered_withdrawn:true});assert(projected.includes('当前可见记录状态'));assert(projected.includes('原生成时间'));assert(!projected.includes('生成时快照'));
});
test('unknown status values remain unknown, actual zeros stay zero and inconsistent denominators hide ratios',()=>{
 const partial=weeklyPresentation({...base,counts:{total:5,new:1,in_progress:1,resolved:2}});assert.equal(partial.closed,null);assert.equal(partial.deferred,null);assert.equal(partial.active,2);
 const empty=weeklyPresentation({...base,issue_count:0,counts:{total:0,new:0,in_progress:0,resolved:0,closed:0,deferred:0}});assert.equal(empty.active,0);assert.equal(empty.closed,0);assert.equal(empty.questions.length,0);assert(html({...base,issue_count:0,counts:{total:0,new:0,in_progress:0,resolved:0},questions:[],categories:[],products:[]}).includes('本期没有录入反馈'));
 const inconsistent=weeklyPresentation({...base,counts:{...base.counts,total:7}});assert.equal(inconsistent.active,null);assert(inconsistent.categories.every(row=>row.share===null));assert(html({...base,counts:{...base.counts,total:7}}).includes('部分统计不一致'));
});
test('source lists stay folded, authoritative group and week actions preserve identifiers and manual scope',()=>{
 const tree=FeedbackWeeklyReport({report:base,onIssue:id=>selected=id,onWeek:week=>selected=week,manualOnly:true});let selected;
 function nodes(v){return v&&typeof v==='object'?[v,...[v.props?.children].flat(30).flatMap(nodes)]:[];}
 const all=nodes(tree),details=all.filter(node=>node.type==='details');assert(details.length>=3);assert(details.every(node=>!node.props.open));const issue=all.find(node=>node.type==='button'&&Array.isArray(node.props.children)&&node.props.children[0]==='反馈 #');assert(issue);issue.props.onClick();assert.equal(selected,'synthetic');const week=all.find(node=>node.type==='button'&&node.props.children==='查看本期人工反馈');week.props.onClick();assert.equal(selected,base.week_start);
});
test('local feedback-date preview is explicit and never renders a supplied AI narrative',()=>{
 const report={...base,local_preview:true,local_weekly_date_basis:'feedback_date',ai:{status:'ready',summary:{overview:'DO_NOT_RENDER_LOCAL_AI'}}};const rendered=html(report);for(const text of ['本地周报预览','按原反馈日期','预览生成于','不上传服务器','不调用 AI'])assert(rendered.includes(text),text);assert(!rendered.includes('DO_NOT_RENDER_LOCAL_AI'));assert.deepEqual(localPreviewWeekFilters('2026-11-23'),{range:'custom',date_from:'2026-11-23',date_to:'2026-11-29',date_basis:'feedback',week:''});assert.equal(localPreviewWeekFilters('invalid'),undefined);
});
