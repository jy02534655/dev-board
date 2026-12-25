// tests/longterm/lib/util.mjs — 长测公共工具：路径、JSON 读写、端口、进程与日志
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const LT = path.resolve(__dirname, '..');
export const ROOT = path.resolve(LT, '..', '..');
export const CASES_DIR = path.join(LT, 'cases');
export const IMPL_DIR = path.join(LT, 'impl');
export const STATE_DIR = path.join(LT, '.state');
export const REPORT_DIR = path.join(LT, 'reports');
export const TMP_DIR = path.join(LT, '.tmp');

export const ensureDir = (dir) => { fs.mkdirSync(dir, { recursive: true }); return dir; };

export function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJson(file, data) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
  return file;
}

export function appendText(file, text) {
  ensureDir(path.dirname(file));
  fs.appendFileSync(file, text, 'utf8');
}

export const nowIso = () => new Date().toISOString();
export const stamp = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function pickPort(start, host = '127.0.0.1', tries = 40) {
  for (let p = start; p < start + tries; p++) {
    const free = await new Promise((resolve) => {
      const s = net.createServer();
      s.once('error', () => resolve(false));
      s.once('listening', () => s.close(() => resolve(true)));
      s.listen(p, host);
    });
    if (free) return p;
  }
  throw new Error(`在 ${start}~${start + tries} 之间找不到空闲端口`);
}

export function runProcess(cmd, args, { cwd = ROOT, env = {}, timeout = 120000, input = null } = {}) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timer = null;
    const child = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, windowsHide: true, shell: false });
    const done = (code, error) => {
      if (timer) clearTimeout(timer);
      resolve({ code, stdout, stderr, error });
    };
    child.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
    child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
    child.on('error', (e) => done(null, e));
    child.on('close', (code) => done(code));
    if (input != null) {
      child.stdin.write(input);
      child.stdin.end();
    }
    if (timeout > 0) {
      timer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch { /* ignore */ }
        done(null, new Error(`命令超时（${timeout}ms）：${cmd} ${args.join(' ')}`));
      }, timeout);
    }
  });
}

export const truncate = (text, max = 4000) => {
  const s = String(text ?? '');
  return s.length > max ? `${s.slice(0, max)}…（截断 ${s.length - max} 字符）` : s;
};

export const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');

export function fmtDuration(ms) {
  if (!Number.isFinite(ms)) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  const m = Math.floor(ms / 60000);
  return `${m}m${Math.round((ms % 60000) / 1000)}s`;
}

const COLORS = { gray: '\x1b[90m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', cyan: '\x1b[36m', reset: '\x1b[0m' };
const useColor = process.stdout.isTTY && process.env.NO_COLOR !== '1';
export const paint = (text, color) => (useColor && COLORS[color] ? `${COLORS[color]}${text}${COLORS.reset}` : text);

export const log = {
  info: (msg) => console.log(msg),
  step: (msg) => console.log(`\n${paint('▶', 'cyan')} ${msg}`),
  ok: (msg) => console.log(`  ${paint('PASS', 'green')} ${msg}`),
  fail: (msg) => console.log(`  ${paint('FAIL', 'red')} ${msg}`),
  skip: (msg) => console.log(`  ${paint('SKIP', 'yellow')} ${msg}`),
  detail: (msg) => console.log(`       ${paint(msg, 'gray')}`),
};

export function rmrf(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); return true; } catch { return false; }
}

export function exists(p) {
  try { fs.accessSync(p); return true; } catch { return false; }
}

export function readText(file, fallback = '') {
  try { return fs.readFileSync(file, 'utf8'); } catch { return fallback; }
}

export function listDir(dir) {
  try { return fs.readdirSync(dir); } catch { return []; }
}
