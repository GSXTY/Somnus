import { spawn } from 'node:child_process';

/** Kill only this explicitly owned child tree, never processes by image/name. */
export async function stopOwnedProcessTree(child, { platform = process.platform, spawnProcess = spawn } = {}) {
  if (!child || !Number.isInteger(child.pid) || child.pid <= 0 || child.exitCode !== null) return;
  if (platform !== 'win32') { child.kill(); return; }
  await new Promise((resolve, reject) => {
    const killer = spawnProcess('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    killer.once('error', reject);
    killer.once('exit', code => code === 0 || child.exitCode !== null ? resolve() : reject(new Error('Could not stop the owned Somnus runtime tree')));
  });
}

/** Native login lifecycle. Renderer messages never establish authorization. */
export class DesktopLoginController {
  constructor({ request, start, stop, showLogin, hideLogin, onError = () => {}, now = Date.now, elapsedNow = () => performance.now() }) {
    Object.assign(this, { request, start, stop, showLogin, hideLogin, onError, now, elapsedNow });
    this.epoch = 0; this.unlocked = false; this.until = 0; this.runtime = false;
    this.closed = false; this.stopping = Promise.resolve(); this.lastVerify = 0;
    this.elapsedUntil = 0; this.retryable = false; this.state = undefined;
  }
  current(epoch) { return !this.closed && !this.isStopping && this.unlocked && this.epoch === epoch && this.now() < this.until && this.elapsedNow() < this.elapsedUntil; }
  remaining(state) {
    if (!state?.authenticated || !Number.isFinite(state.verified_until)) return 0;
    const maximum = state.connectivity === 'reconnecting' ? 300000 : 60000;
    let remaining = Math.min(state.verified_until * 1000 - this.now(), maximum);
    if (state.valid_for_seconds !== undefined) {
      if (!Number.isFinite(state.valid_for_seconds)) return 0;
      remaining = Math.min(remaining, state.valid_for_seconds * 1000);
    }
    if (Number.isFinite(state.session_expires_at)) remaining = Math.min(remaining, state.session_expires_at * 1000 - this.now());
    return Math.max(0, remaining);
  }
  async accept(state, epoch) {
    if (this.closed || epoch !== this.epoch) return;
    if (this.isStopping || this.shutdownFailed) return;
    this.state = state;
    this.retryable = state?.retryable === true;
    const remaining = this.remaining(state);
    if (remaining <= 0) {
      await this.lock(); return;
    }
    this.unlocked = true; this.until = this.now() + remaining; this.elapsedUntil = this.elapsedNow() + remaining;
    if (this.runtime) return;
    this.runtime = true;
    const startedEpoch = ++this.epoch;
    this.starting = this.stopping.then(async () => {
      if (!this.current(startedEpoch)) return;
      await this.start(() => this.current(startedEpoch));
      if (this.current(startedEpoch)) await this.hideLogin();
    }).catch(error => { this.onError(error); if (this.current(startedEpoch)) void this.lock().catch(this.onError); });
  }
  async lock() {
    const hadRuntime = this.runtime || this.unlocked;
    this.unlocked = false; this.until = 0; this.elapsedUntil = 0; this.runtime = false;
    if (hadRuntime) this.epoch++;
    // Publish the stop chain before any await: a concurrent unlock must wait for it.
    const shown = Promise.resolve().then(() => this.showLogin()).catch(this.onError);
    if (hadRuntime) {
      this.isStopping = true;
      this.stopping = this.stopping.catch(this.onError).then(() => this.stop())
        .catch(error => { this.shutdownFailed = true; this.onError(error); throw error; })
        .finally(() => { this.epoch++; this.isStopping = false; });
    }
    await Promise.all([shown, this.stopping]);
    // A restarted local service has no proof. Reconnect by real /me again;
    // cached credentials alone never unlock the replacement service.
    if (hadRuntime && this.retryable && !this.closed && !this.shutdownFailed) setTimeout(() => {
      if (this.retryable && !this.closed && !this.shutdownFailed) void this.verify({ force: true });
    }, 0);
  }
  async requestFailed(error, epoch) {
    this.onError(error);
    if (epoch !== this.epoch || this.closed) return;
    if (!error?.fatal && this.current(epoch)) return;
    this.retryable = !error?.fatal;
    return this.lock();
  }
  poll() {
    if (this.polling || this.closed) return this.polling;
    const epoch = this.epoch;
    this.polling = this.request('status').then(state => this.accept(state, epoch))
      .catch(error => this.requestFailed(error, epoch))
      .catch(error => this.onError(error))
      .finally(() => { this.polling = undefined; });
    return this.polling;
  }
  verify({ force = false } = {}) {
    if (this.verifying || this.closed) return this.verifying;
    if (!force && this.now() - this.lastVerify < 5000) return Promise.resolve();
    this.lastVerify = this.now();
    const epoch = this.epoch;
    this.verifying = this.request('verify').then(state => this.accept(state, epoch))
      .catch(error => this.requestFailed(error, epoch))
      .catch(error => this.onError(error))
      .finally(() => { this.verifying = undefined; });
    return this.verifying;
  }
  async require() {
    const epoch = this.epoch;
    let state;
    try { state = await this.request('status'); }
    catch (error) {
      if (!error?.fatal && this.current(epoch)) { this.onError(error); return; }
      void this.requestFailed(error, epoch).catch(this.onError); throw error;
    }
    if (epoch !== this.epoch || this.closed) throw new Error('Somnus login changed');
    if (!this.unlocked || !state?.authenticated || this.remaining(state) <= 0) {
      void this.lock().catch(this.onError); throw new Error('Somnus login is required');
    }
    // Adopt the current backend proof first: it may have legitimately entered
    // its bounded reconnection grace while this renderer/event loop was paused.
    await this.accept(state, epoch);
    if (!this.current(epoch)) throw new Error('Somnus login is required');
  }
  async close() { this.closed = true; this.unlocked = false; this.epoch++; await this.stopping; }
}

/** The first request after a backend restart must use that service's authority/token. */
export async function requestLoginState(fetch, service, action) {
  const failed = (code, fatal = false) => Object.assign(new Error(code), { code, fatal });
  let response;
  try { response = await fetch(service.origin + '/api/desktop-login/' + action, {
    method: action === 'status' ? 'GET' : 'POST', redirect: 'error',
    signal: AbortSignal.timeout(10000), headers: { 'X-Data-Agent-Native': service.token,
      'X-Data-Agent-Local': '1', 'Content-Type': 'application/json' },
    ...(action === 'status' ? {} : { body: '{}' }),
  }); } catch { throw failed('local_connection_failed'); }
  if (!response.ok) throw failed(response.status >= 500 ? 'local_connection_failed' : 'login_authority_rejected', response.status < 500);
  let text;
  try { text = await response.text(); } catch { throw failed('local_connection_failed'); }
  if (text.length > 16384) throw failed('invalid_login_response', true);
  let state;
  try { state = JSON.parse(text); } catch { throw failed('invalid_login_response', true); }
  if (typeof state?.authenticated !== 'boolean') throw failed('invalid_login_response', true);
  return state;
}
