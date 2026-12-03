const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const APP_ID = 'vvfly-respiratory-viewer';
const HOST = '127.0.0.1';
// Allow a second, isolated instance (for example a colleague/demo profile) to
// run alongside the primary one. Default keeps the historical port unchanged.
function resolveBackendPort(value) {
  const port = Number(value);
  return Number.isInteger(port) && port > 1024 && port < 65536 ? port : 8765;
}
const PREFERRED_PORT = resolveBackendPort(process.env.SOMNUS_BACKEND_PORT);

function backendCommand({ packaged, resourcesPath, sourceRoot, platform = process.platform, env = process.env }) {
  if (packaged) {
    const directory = path.join(resourcesPath, 'backend');
    const suffix = platform === 'win32' ? '.exe' : '';
    const executable = path.join(directory, 'SomnusBackend' + suffix);
    const legacy = path.join(directory, 'RespiratoryViewer' + suffix);
    // Permit updating the desktop shell before replacing the frozen service.
    const selected = !fs.existsSync(executable) && fs.existsSync(legacy) ? legacy : executable;
    return { executable: selected, args: [], cwd: directory };
  }
  return {
    executable: env.RESPIRATORY_VIEWER_PYTHON || (platform === 'win32' ? 'python' : 'python3'),
    args: [path.join(sourceRoot, 'launcher.py')],
    cwd: sourceRoot,
  };
}

function startupUrl(record, childPid) {
  if (!Number.isInteger(childPid) || childPid < 1 || !Number.isInteger(record?.pid) || record.pid !== childPid) {
    throw new Error(`无法验证本机服务的进程编号（启动 PID ${childPid}，就绪文件 PID ${Number.isInteger(record?.pid) ? record.pid : '无效'}）。`);
  }
  if (!Number.isInteger(record.port) || record.port < 1 || record.port > 65535) {
    throw new Error(`无法验证本机服务 PID ${childPid} 报告的监听端口。`);
  }
  return `http://${HOST}:${record.port}`;
}

function checkHealth(origin, signal) {
  return new Promise((resolve, reject) => {
    // A direct loopback request must work even with a system HTTP proxy.
    const request = http.get(origin + '/api/health', { agent: false, signal }, response => {
      if (response.statusCode !== 200) {
        response.resume();
        resolve(`HTTP ${response.statusCode}`);
        return;
      }
      response.setEncoding('utf8');
      let body = '';
      response.on('error', reject);
      response.on('data', chunk => {
        body += chunk;
        if (body.length > 65536) {
          resolve('状态响应过大');
          request.destroy();
        }
      });
      response.on('end', () => {
        try {
          const health = JSON.parse(body);
          resolve(health?.app_id === APP_ID && health.framework === 'fastapi' ? undefined : '服务身份不匹配');
        } catch {
          resolve('状态响应不是有效 JSON');
        }
      });
    });
    request.on('error', reject);
  });
}

async function waitForBackend({ child, readyFile, getExit, signal, timeoutMs }) {
  const deadline = performance.now() + timeoutMs;
  let origin;
  let lastHealth;
  while (performance.now() < deadline) {
    signal.throwIfAborted();
    const failure = getExit();
    if (failure) throw failure;

    if (!origin) {
      let record;
      try {
        record = await fs.promises.readFile(readyFile, 'utf8');
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      if (record !== undefined) {
        let ready;
        try { ready = JSON.parse(record); }
        catch { throw new Error(`无法验证本机服务 PID ${child.pid} 的就绪文件（不是有效 JSON）。`); }
        origin = startupUrl(ready, child.pid);
      }
    }
    if (origin) {
      const healthSignal = AbortSignal.any([signal, AbortSignal.timeout(1000)]);
      // An already-bound service may still be finishing its startup.
      try {
        lastHealth = await checkHealth(origin, healthSignal);
      } catch (error) {
        if (healthSignal.reason?.name === 'TimeoutError') lastHealth = '请求超时';
        else if (['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EACCES', 'EPERM', 'EHOSTUNREACH'].includes(error.code)) {
          lastHealth = error.code;
        } else lastHealth = '连接失败';
      }
      signal.throwIfAborted();
      const failure = getExit();
      if (failure) throw failure;
      if (lastHealth === undefined) return origin;
    }
    await delay(100, undefined, { signal });
  }
  if (!origin) throw new Error(`本机分析服务启动超时：PID ${child.pid} 尚未写入就绪文件。`);
  throw new Error(`本机分析服务启动超时：PID ${child.pid} 已报告 ${origin}，/api/health 最近一次检查：${lastHealth}。`);
}

function startBackend(command, logFile, { timeoutMs = 45_000, shutdownMs = 8_000, env = process.env } = {}) {
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'respiratory-viewer-'));
  const readyFile = path.join(tempDir, 'ready.json');
  const control = new AbortController();
  let child;
  let log;
  try {
    log = fs.openSync(logFile, 'w');
    child = spawn(command.executable, [
      ...command.args, '--host', HOST, '--port', String(PREFERRED_PORT),
      '--no-window', '--no-browser', '--ready-file', readyFile, '--shutdown-on-stdin-close',
    ], { cwd: command.cwd, stdio: ['pipe', log, log], windowsHide: true, env });
  } catch (error) {
    fs.rmdirSync(tempDir);
    throw error;
  } finally {
    if (log !== undefined) fs.closeSync(log);
  }
  let exit;
  const exited = new Promise(resolve => {
    child.on('error', error => {
      exit = error;
      resolve(error);
    });
    child.once('exit', (code, signal) => {
      exit = new Error(`本机分析服务已退出（${signal || code}）。`);
      resolve(exit);
    });
  });
  // The backend may already have closed its input when a startup error occurs.
  child.stdin.on('error', () => {});

  let stopping;
  function stop() {
    stopping ??= (async () => {
      control.abort();
      child.stdin.end();
      const force = setTimeout(() => { if (!exit) child.kill('SIGKILL'); }, shutdownMs);
      try {
        await exited;
      } finally {
        clearTimeout(force);
        await fs.promises.rm(readyFile, { force: true }).catch(() => {});
        await fs.promises.rmdir(tempDir).catch(() => {});
      }
    })();
    return stopping;
  }

  return {
    exited,
    ready: waitForBackend({ child, readyFile, getExit: () => exit, signal: control.signal, timeoutMs }),
    stopTree: async () => {
      if (process.platform === 'win32' && child && Number.isInteger(child.pid) && child.pid > 0 && child.exitCode === null && !exit) {
        await new Promise((resolve, reject) => {
          const killer = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
          killer.once('error', reject);
          killer.once('exit', code => code === 0 || child.exitCode !== null ? resolve() : reject(new Error('Could not stop the owned Somnus backend tree')));
        });
      }
      return stop();
    },
    stop,
  };
}

module.exports = { backendCommand, startBackend, resolveBackendPort };
