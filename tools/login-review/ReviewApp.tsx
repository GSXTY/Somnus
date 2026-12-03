import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LoginScreen } from '../../page_design/frontend/src/login/LoginScreen';
import loginCss from '../../page_design/frontend/src/login/login.css';
import { createTaskNotificationController } from '../../desktop/dsh_next/client/task-notification-controller.mjs';
import { TaskNotificationSetting } from '../../desktop/dsh_next/client/task-notifications';
import { createReviewApi, samplePassword } from './mock-api.mjs';
import reviewCss from './review.css';

const api = createReviewApi();
window.fetch = api.fetch as typeof window.fetch;
(window as any).__somnusReviewFetch = api.fetch;
const noNetwork = () => { throw new Error('交互预览不访问网络或操作系统通知'); };
(window as any).WebSocket = class { constructor() { noNetwork(); } };
(window as any).EventSource = class { constructor() { noNetwork(); } };
(window as any).XMLHttpRequest = class { constructor() { noNetwork(); } };
const preferences = new Map<string, string>();
const memoryStorage = { getItem: (key: string) => preferences.get(key) ?? null, setItem: (key: string, value: string) => { preferences.set(key, value); } };
const controller = createTaskNotificationController({ storage: memoryStorage, notify: async () => 'unsupported' });
let sequence = 0;
const sessions = {
  review_documents: '示例会话 · 整理产品文档',
  review_feedback: '示例会话 · 汇总团队反馈',
  review_export: '示例会话 · 导出周报',
};
const pending = new Map();
(window as any).__reviewMock = { snapshot: api.snapshot, taskSnapshot: controller.getSnapshot };

function ReviewApp() {
  const [tab, setTab] = useState('login');
  const [scenario, setScenario] = useState('normal');
  const [generation, setGeneration] = useState(0);
  const [state, setState] = useState(api.snapshot());
  const [opened, setOpened] = useState('');
  useEffect(() => api.subscribe(() => setState(api.snapshot())), []);
  function changeScenario(next: string) {
    api.reset(next); setScenario(next); setGeneration(value => value + 1);
  }
  function emitTerminal(reason: string) {
    const turn = ++sequence;
    controller.observeTurn({ type: 'turn/start', sessionId: 'review_documents', turn, seq: turn * 2 });
    controller.observeTurn({ type: 'turn/end', sessionId: 'review_documents', turn, seq: turn * 2 + 1, reason });
  }
  function emitPending() {
    pending.set('review_feedback', { pendingInteraction: { key: 'sample-confirmation', kind: 'approval' } });
    controller.observeStatus(new Map(pending));
  }
  async function openSession(id: string) { setOpened(id); }
  return <>
    <style>{loginCss + '\n' + reviewCss}</style>
    <header className="review-header">
      <div><strong>Somnus</strong><span className="review-badge">交互预览 · 示例数据</span></div>
      <p>用于确认设计，尚未更新你的软件。不会连接服务器、真实登录或保存密码。</p>
      <nav aria-label="预览区域">
        <button aria-pressed={tab === 'login'} onClick={() => setTab('login')}>登录与账号切换</button>
        <button aria-pressed={tab === 'tasks'} onClick={() => setTab('tasks')}>任务提醒与待确认</button>
        <button aria-pressed={tab === 'settings'} onClick={() => setTab('settings')}>设置精简</button>
      </nav>
    </header>
    {tab === 'login' && <>
      <aside className="review-scenarios" aria-label="登录示例场景">
        <span>切换场景</span>
        {([['normal', '正常登录'], ['invalid', '账号或密码错误'], ['offline', '服务离线'], ['saved', '已有会话']] as const).map(([id, label]) =>
          <button key={id} aria-pressed={scenario === id} onClick={() => changeScenario(id)}>{label}</button>)}
        {!state.online && <button className="review-recover" onClick={() => api.recover()}>恢复示例服务，再点页面重试</button>}
        <small>账号：demo.alex / demo.sales / demo.support　示例密码：<code>{samplePassword}</code></small>
      </aside>
      <section className="review-login" aria-label="真实登录组件预览"><LoginScreen key={generation}/></section>
      {state.authenticated && <aside className="review-verified" role="status">示例验证通过。正式程序会在这一步进入工作台；本预览保持在此供你检查。<button onClick={() => changeScenario('normal')}>重新体验登录</button></aside>}
    </>}
    {tab === 'tasks' && <main className="review-content">
      <span className="review-caption">真实提醒组件 · 合成任务事件</span>
      <h1>任务提醒</h1>
      <p className="review-subtitle">右下角是待评审的实际任务提醒组件。这里的按钮只模拟任务事件，不运行任务，不触发系统弹窗。</p>
      <div className="review-actions">
        <button onClick={() => emitTerminal('completed')}>模拟完成</button>
        <button onClick={emitPending}>模拟需要确认</button>
        <button onClick={() => emitTerminal('error')}>模拟失败</button>
        <button onClick={() => emitTerminal('aborted')}>模拟取消</button>
      </div>
      <section className="review-instructions"><h2>建议检查这三步</h2><ol><li>模拟完成，打开右下角任务提醒并查看。</li><li>模拟需要确认：即使关掉即时提醒，待确认仍保留。</li><li>点击“查看”进入本页示例会话，不会执行批准动作。</li></ol></section>
      {opened && <section className="review-session" role="status"><span className="review-caption">仅示例会话，不是真实工作台</span><h2>{sessions[opened as keyof typeof sessions] || '示例会话'}</h2><p>你会回到这条提醒对应的会话。需要确认的操作在原会话处理，本面板不提供代为批准。</p>{pending.has(opened) && <><p><strong>待确认：</strong>将示例总结保存为一份报告。</p><button onClick={() => { pending.delete(opened); controller.observeStatus(new Map(pending)); setOpened(''); }}>模拟原会话已处理（不执行任何操作）</button></>}</section>}
      <p role="note">此离线预览不触发 Windows 系统通知；应用内不显示任务提醒面板。</p>
    </main>}
    {tab === 'settings' && <main className="review-content">
      <section className="review-settings-detail">
        <p className="review-caption">真实设置组件 · Somnus {__SOMNUS_REVIEW_VERSION__}</p>
        <h1>设置精简</h1>
        <TaskNotificationSetting controller={controller}/>
        <p>此预览不调用系统通知。关闭即时提示不会移除仍需处理的确认事项。</p>
        <button onClick={() => setTab('tasks')}>查看任务提醒效果</button>
        <footer className="review-settings-note">本轮仅展示实际任务提醒开关，不包含“会话日志”入口。其他原有设置不在此预览展开。</footer>
      </section>
    </main>}
  </>;
}
document.addEventListener('click', event => {
  const anchor = (event.target as Element)?.closest?.('a[href]');
  if (anchor && /^(https?:|file:|mailto:)/i.test(anchor.getAttribute('href') || '')) event.preventDefault();
});
createRoot(document.getElementById('root')!).render(<ReviewApp/>);
