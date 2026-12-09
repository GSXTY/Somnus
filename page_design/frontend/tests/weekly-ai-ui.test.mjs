import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../package.json',import.meta.url)),esbuild=createRequire(require.resolve('vite/package.json'))('esbuild'),React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
async function load(name){const built=await esbuild.build({entryPoints:[fileURLToPath(new URL('../src/feedback/'+name,import.meta.url))],bundle:true,write:false,format:'cjs',platform:'node',packages:'external',loader:{'.css':'empty'}});const m={exports:{}};new Function('module','exports','require',built.outputFiles[0].text)(m,m.exports,require);return m.exports;}
const {FeedbackWeeklyDetail,FeedbackWeeklyAi}=await load('FeedbackDetails.tsx'),{feedbackApi}=await load('feedbackApi.ts'),{FeedbackDashboard}=await load('FeedbackDashboard.tsx');
const id='a'.repeat(32),report={id:'week_2026-11-23',week_start:'2026-11-23',week_end:'2026-11-30',generated_at:100,issue_count:300,method:'rules-v1',model_status:'not_enabled',counts:{total:300,new:290,in_progress:8,resolved:2},categories:[{category:'bug',count:300}],products:[],questions:[],summary_text:'RULES_EXACT_300',source_issue_ids:[id],source_issue_count:300,source_ids_truncated:true};
const ai={status:'ready',method:'model-v1',generated_at:200,profile:{id:'team',label:'团队模型',model:'model-current',vision:false},coverage:{total_issue_count:300,included_issue_count:1,truncated:true},source_issue_ids:[id],summary:{overview:'AI_OVERVIEW',highlights:[{text:'AI_HIGHLIGHT',source_issue_ids:[id]}],recommendations:[{text:'AI_RECOMMENDATION',source_issue_ids:[id]}]}};
function render(value){return renderToStaticMarkup(React.createElement(FeedbackWeeklyDetail,{report:value,onIssue(){},onWeek(){}}));}

test('legacy rules report remains readable without pretending an AI narrative or generating history',()=>{
 const html=render(report);assert.ok(html.includes('基础统计说明'));assert.ok(html.includes('规则版，未附AI总结'));assert.ok(html.includes('RULES_EXACT_300'));assert.ok(!html.includes('AI未启用'));assert.ok(!html.includes('AI_OVERVIEW'));assert.ok(html.includes('不会在打开时自动生成'));
});
test('ready AI supplements exact rule statistics with separate provenance, coverage, timestamp and source actions',()=>{
 const html=render({...report,ai});for(const value of ['RULES_EXACT_300','AI_OVERVIEW','AI_HIGHLIGHT','AI_RECOMMENDATION','团队模型','model-current','覆盖 1 / 300','分析基于所列反馈','规则统计为数量依据','不读取私密原文或图片','关注要点','后续建议'])assert.ok(html.includes(value),value);
 assert.ok(!html.includes('AI未启用'));let selected;const tree=FeedbackWeeklyAi({report:{...report,ai},onIssue:value=>selected=value});
 function nodes(v){if(!v||typeof v!=='object')return[];return[v,...[v.props?.children].flat(30).flatMap(nodes)];}
 const button=nodes(tree).find(n=>n.type==='button');button.props.onClick();assert.equal(selected,id);
});
test('all unavailable states preserve rule counts; stale or invalid-source summaries never render leaked narrative',()=>{
 for(const status of ['pending','failed','not_enabled','empty','stale']){const html=render({...report,ai:{...ai,status}});assert.ok(html.includes('RULES_EXACT_300'));assert.ok(!html.includes('AI_OVERVIEW'));assert.ok(!html.includes('AI_HIGHLIGHT'));}
 const stale=render({...report,filtered_withdrawn:true,projection:'current_visible',ai:{...ai,status:'stale'}});assert.ok(stale.includes('本周有撤回反馈，当前仅显示规则统计'));assert.ok(stale.includes('已排除撤回记录'));
 const malformed=render({...report,ai:{...ai,source_issue_ids:['b'.repeat(32)]}});assert.ok(!malformed.includes('AI_OVERVIEW'));assert.ok(malformed.includes('来源关联不完整'));
 assert.ok(render({...report,ai:{...ai,summary:{}}}).includes('RULES_EXACT_300'));
 for(const patch of [{coverage:undefined},{summary:{...ai.summary,highlights:[null]}},{summary:null}]){const html=render({...report,ai:{...ai,...patch}});assert.ok(html.includes('RULES_EXACT_300'));assert.ok(!html.includes('AI_OVERVIEW'));}
 const filteredReady=render({...report,filtered_withdrawn:true,projection:'current_visible',ai});assert.ok(!filteredReady.includes('AI_OVERVIEW'));assert.ok(filteredReady.includes('本周有撤回反馈，当前仅显示规则统计'));
 const historical=render({...report,summary_text:'原始记录：AI未启用',ai});assert.ok(historical.includes('<details class="fb-weekly-rules"><summary>基础统计说明</summary>'));assert.ok(historical.includes('原始记录：AI未启用'));assert.ok(historical.includes('AI_OVERVIEW'));assert.ok(historical.includes('是否存在AI解读以独立AI区块为准'));
});
test('dashboard wording is neutral and weekly read paths only GET already generated reports',async t=>{
 const overview={enabled:true,counts:{total:0,new:0,in_progress:0,resolved:0},categories:[],products:[],latest_weekly_report_id:report.id};
 const html=renderToStaticMarkup(React.createElement(FeedbackDashboard,{overview,focus:[],onFilter(){},onIssue(){},onWeekly(){}}));assert.ok(html.includes('总反馈'));assert.ok(html.includes('待处理'));assert.ok(!html.includes('AI_OVERVIEW'));assert.ok(!html.includes('自动生成'));assert.ok(!html.includes('AI未启用'));
 const old=globalThis.window;t.after(()=>globalThis.window=old);const calls=[];
 globalThis.window={somnusApi:{async request(path,init){calls.push({path,init});return{status:200,headers:{'content-type':'application/json'},body:new TextEncoder().encode(JSON.stringify(path.includes('weekly-reports?')?{items:[report],total:1,offset:0,limit:10}:{report:{...report,ai}})).buffer};}}};
 await feedbackApi.reports();await feedbackApi.report(report.id);assert.equal(calls.length,2);assert.ok(calls.every(c=>c.init.method==='GET'&&c.init.body===undefined));assert.ok(calls.every(c=>!c.path.includes('/raw')&&!c.path.includes('/attachments')&&!c.path.includes('/ai/')));
});
