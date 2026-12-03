export const samplePassword = 'PreviewOnly123!';
const sampleUsers = [
  { username: 'demo.alex', display_name: '林予安 · 示例账号' },
  { username: 'demo.sales', display_name: '销售同事 · 示例账号' },
  { username: 'demo.support', display_name: '客服同事 · 示例账号' },
];
const root = '/api/assistant/business-server';
const response = (value, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});
const failure = (code, message, status) => response({ error: { code, message } }, status);

export function createReviewApi(scenario = 'normal') {
  let state;
  const listeners = new Set();
  const emit = () => { for (const listener of listeners) listener(); };
  function reset(next = 'normal') {
    if (!['normal', 'invalid', 'offline', 'saved'].includes(next)) throw new Error('Unknown preview scenario');
    state = { scenario: next, online: next !== 'offline', recent: sampleUsers.map(user => ({ ...user })),
      current: next === 'saved' ? { ...sampleUsers[0] } : null, saved: next === 'saved',
      authenticated: false, url: 'https://demo.somnus.invalid', requests: [], certificate: 'Somnus 示例证书.crt' };
    emit();
  }
  const snapshot = () => ({ scenario: state.scenario, online: state.online, recent: state.recent.map(user => ({ ...user })),
    current: state.current && { ...state.current }, saved: state.saved, authenticated: state.authenticated,
    requests: state.requests.map(request => ({ ...request })) });
  const connection = () => ({ url: state.url, certificate_name: state.certificate,
    certificate_sha256: '0123456789abcdef'.repeat(4), recent_accounts: state.recent.map(user => ({ ...user })),
    account: { saved: state.saved, authenticated: state.authenticated,
      ...(state.current ? { user: { ...state.current, id: '0'.repeat(32), role: 'member', active: true } } : {}) } });
  const gate = () => ({ authenticated: state.authenticated, reason: state.authenticated ? 'verified' : 'login_required',
    connectivity: state.online ? 'online' : 'locked', retryable: !state.online, valid_for_seconds: state.authenticated ? 60 : 0 });
  async function fetchMock(input, init = {}) {
    const path = typeof input === 'string' ? input : input?.url;
    if (typeof path !== 'string' || !path.startsWith('/api/') || path.startsWith('//')) {
      throw new Error('交互预览不访问网络');
    }
    init.signal?.throwIfAborted();
    const method = init.method || 'GET';
    // Deliberately record neither request bodies nor passwords/certificates/tokens.
    state.requests.push({ method, path });
    state.requests = state.requests.slice(-30);
    const requestState = state;
    await new Promise(resolve => setTimeout(resolve, 160));
    init.signal?.throwIfAborted();
    if (requestState !== state) return failure('preview_reset', '示例场景已切换，请重试。', 409);
    if (!state.online) return failure('connection_failed', '示例服务暂时离线，请恢复示例服务后重试。', 503);
    let body = {};
    if (init.body) { try { body = JSON.parse(init.body); } catch { return failure('invalid_request', '示例请求无效。', 400); } }
    if (path === root + '/status' && method === 'GET') return response(connection());
    if (path === '/api/desktop-login/status' && method === 'GET') return response(gate());
    if (path === root + '/account/recent/remove' && method === 'POST') {
      if (typeof body.username !== 'string') return failure('invalid_request', '请选择示例账号。', 400);
      state.recent = state.recent.filter(user => user.username !== body.username); emit(); return response(connection());
    }
    if (path === root + '/account/login' && method === 'POST') {
      const user = sampleUsers.find(user => user.username === body.username);
      if (state.scenario === 'invalid' || !user || body.password !== samplePassword) {
        return failure('invalid_credentials', '示例：账号或密码不正确，请重新输入。', 401);
      }
      state.current = { ...user }; state.saved = true; state.authenticated = false;
      state.recent = [{ ...user }, ...state.recent.filter(item => item.username !== user.username)].slice(0, 3);
      emit(); return response(connection());
    }
    if (path === '/api/desktop-login/verify' && method === 'POST') {
      if (!state.saved || !state.current) return failure('session_expired', '示例会话已过期，请重新登录。', 401);
      state.authenticated = true; emit(); return response(gate());
    }
    if (path === root + '/save' && method === 'POST') {
      state.url = 'https://demo.somnus.invalid'; state.saved = false; state.current = null; state.authenticated = false;
      emit(); return response(connection());
    }
    if (path === root + '/certificate' && method === 'POST') {
      // A preview must never retain the selected file's name or PEM contents.
      state.certificate = '已导入示例证书（预览不保存文件）'; emit(); return response(connection());
    }
    return failure('preview_unsupported', '该操作不在本次交互预览中，不会向外发送请求。', 404);
  }
  reset(scenario);
  return { fetch: fetchMock, snapshot, reset,
    recover() { state.online = true; emit(); },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); } };
}
