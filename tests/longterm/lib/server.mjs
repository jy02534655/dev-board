// tests/longterm/lib/server.mjs — 隔离临时服务、调试锁、前端构建/新鲜度
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { ROOT, ensureDir, exists, readJson, writeJson, sleep, nowIso, runProcess } from './util.mjs';

const LOCK_FILE = path.join(ROOT, '.dev-board', 'locks', 'longterm-test.lock');
const LOCK_STALE_MS = 6 * 60 * 60 * 1000;

function pidAlive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

// 调试排队（AGENTS 2.2）：同一时间只允许一份长测/构建；锁超 6 小时视为残留
export function acquireLock(meta = {}) {
  ensureDir(path.dirname(LOCK_FILE));
  const prev = readJson(LOCK_FILE, null);
  if (prev) {
    const age = Date.now() - new Date(prev.started_at || 0).getTime();
    if (age < LOCK_STALE_MS && pidAlive(prev.pid)) {
      return {
        ok: false,
        reason: `已有长测在运行（pid=${prev.pid}，开始于 ${prev.started_at}，已 ${Math.round(age / 60000)} 分钟）。按调试排队约束请等待或先确认残留。`,
      };
    }
    try { fs.rmSync(LOCK_FILE, { force: true }); } catch { /* ignore */ }
  }
  const payload = { pid: process.pid, started_at: nowIso(), ...meta };
  writeJson(LOCK_FILE, payload);
  return { ok: true, file: LOCK_FILE, release: () => releaseLock(payload) };
}

export function releaseLock(payload) {
  const cur = readJson(LOCK_FILE, null);
  if (cur && payload && cur.pid === payload.pid) {
    try { fs.rmSync(LOCK_FILE, { force: true }); } catch { /* ignore */ }
  }
}

export async function startServer({ port, dataDir, configDir, logFile }) {
  ensureDir(dataDir);
  ensureDir(configDir);
  ensureDir(path.dirname(logFile));
  const out = fs.openSync(logFile, 'a');
  const child = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(ROOT, 'server'),
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      DEVBOARD_DATA_DIR: dataDir,
      DEVBOARD_CONFIG_DIR: configDir,
      DEVBOARD_TEST_RUN_ID: '',
    },
    windowsHide: true,
    stdio: ['ignore', out, out],
  });
  let exited = null;
  child.on('exit', (code, signal) => { exited = { code, signal }; });
  const base = `http://127.0.0.1:${port}`;
  let up = false;
  for (let i = 0; i < 80; i++) {
    if (exited) break;
    try {
      const r = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1200) });
      if (r.ok) { up = true; break; }
    } catch { /* 未就绪 */ }
    await sleep(250);
  }
  const stop = () => {
    try { fs.closeSync(out); } catch { /* ignore */ }
    try {
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
      else child.kill('SIGTERM');
    } catch { /* 已退出 */ }
  };
  if (!up) {
    stop();
    const tail = (() => { try { return fs.readFileSync(logFile, 'utf8').slice(-4000); } catch { return ''; } })();
    throw new Error(`临时服务启动失败（port=${port}）${exited ? `，退出码 ${exited.code}` : ''}\n${tail}`);
  }
  return { port, base, apiBase: `${base}/api`, child, stop, logFile };
}

export function checkDist() {
  const distIndex = path.join(ROOT, 'web', 'dist', 'index.html');
  if (!exists(distIndex)) return { exists: false, stale: true, reason: 'web/dist/index.html 不存在' };
  const distMtime = fs.statSync(distIndex).mtimeMs;
  let newest = 0;
  let newestFile = '';
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      if (name === 'node_modules' || name === 'dist') continue;
      const abs = path.join(dir, name);
      const st = fs.statSync(abs);
      if (st.isDirectory()) walk(abs);
      else if (st.mtimeMs > newest) { newest = st.mtimeMs; newestFile = abs; }
    }
  };
  try { walk(path.join(ROOT, 'web', 'src')); } catch { /* ignore */ }
  const viteConfig = path.join(ROOT, 'web', 'vite.config.js');
  if (exists(viteConfig)) {
    const t = fs.statSync(viteConfig).mtimeMs;
    if (t > newest) { newest = t; newestFile = viteConfig; }
  }
  const stale = newest > distMtime + 1000;
  return {
    exists: true,
    stale,
    distMtime,
    newestSrcMtime: newest,
    newestFile: newestFile ? path.relative(ROOT, newestFile).split(path.sep).join('/') : '',
    reason: stale ? `web/dist 早于源码 ${path.basename(newestFile || '')}（${new Date(newest).toISOString()}）` : '',
  };
}

export async function buildWeb() {
  const viteBin = path.join(ROOT, 'web', 'node_modules', 'vite', 'bin', 'vite.js');
  if (!exists(viteBin)) return { ok: false, output: `未找到 vite：${viteBin}` };
  const r = await runProcess(process.execPath, [viteBin, 'build'], { cwd: path.join(ROOT, 'web'), timeout: 300000 });
  return { ok: r.code === 0, code: r.code, output: `${r.stdout}\n${r.stderr}`.trim() };
}

export async function runPreview({ port, apiTarget, logFile }) {
  const viteBin = path.join(ROOT, 'web', 'node_modules', 'vite', 'bin', 'vite.js');
  ensureDir(path.dirname(logFile));
  const out = fs.openSync(logFile, 'a');
  const child = spawn(process.execPath, [viteBin, 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: path.join(ROOT, 'web'),
    env: { ...process.env, DEVBOARD_API_TARGET: apiTarget },
    windowsHide: true,
    stdio: ['ignore', out, out],
  });
  const base = `http://127.0.0.1:${port}`;
  let up = false;
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`${base}/`, { signal: AbortSignal.timeout(1200) }); if (r.ok) { up = true; break; } } catch { /* */ }
    await sleep(250);
  }
  const stop = () => {
    try { fs.closeSync(out); } catch { /* ignore */ }
    try {
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
      else child.kill('SIGTERM');
    } catch { /* ignore */ }
  };
  if (!up) { stop(); throw new Error(`vite preview 启动失败（port=${port}）`); }
  return { base, stop };
}

export async function waitFor(fn, { timeout = 20000, interval = 300, label = '条件' } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const v = await fn();
    if (v) return v;
    await sleep(interval);
  }
  throw new Error(`等待超时（${timeout}ms）：${label}`);
}
