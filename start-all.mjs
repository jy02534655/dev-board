// start-all.mjs — dev-board 一键启动管理器
// 后端 5180 + 桌面驱动 8000 + 前端 5175 全部作为子进程由本脚本托管：
//   - 关闭窗口 / Ctrl+C / 前端退出 → 全部子进程停止
//   - 每次运行强制重启后端（先结束占用 5180 的旧进程），保证加载最新代码
//   - 桌面驱动 8000 / 前端 5175 端口占用即跳过
import { spawn, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = dirname(fileURLToPath(import.meta.url));
const children = [];
let exiting = false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const killChild = (c) => {
  try { if (c.pid && !c.killed) c.kill('SIGTERM'); } catch { /* 已退出 */ }
};
const shutdown = () => {
  if (exiting) return;
  exiting = true;
  console.log('\n[start-all] 正在停止全部服务...');
  for (const c of children) killChild(c);
  // Windows 下 kill 可能需要一点时间，兜底强杀
  setTimeout(() => {
    for (const c of children) { try { c.kill('SIGKILL'); } catch { /* noop */ } }
    process.exit(0);
  }, 1500).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('exit', () => { for (const c of children) { try { c.kill(); } catch { /* noop */ } } });

const portPid = (port) => {
  try {
    const out = execSync(`netstat -ano | findstr /c:":${port} " | findstr /c:"LISTENING"`, { shell: 'cmd.exe', encoding: 'utf8' });
    const m = out.trim().match(/(\d+)\s*$/m);
    return m ? m[1] : null;
  } catch { return null; }
};

const waitHealthy = async (url, timeoutMs = 20000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url);
      if (r.ok) return true;
    } catch { /* 未就绪 */ }
    await sleep(500);
  }
  return false;
};

// ── 1) 后端：每次运行强制重启（先结束旧进程） ──
const old5180 = portPid(5180);
if (old5180) {
  console.log(`[start-all] 结束占用 5180 的旧进程 PID ${old5180}...`);
  try { execSync(`taskkill /F /PID ${old5180}`, { shell: 'cmd.exe' }); } catch { /* noop */ }
  await sleep(800);
}
console.log('[start-all] 启动后端（127.0.0.1:5180）...');
const backend = spawn('npm', ['start'], { cwd: join(ROOT, 'server'), stdio: 'inherit', shell: true });
children.push(backend);
backend.on('exit', (code) => { if (!exiting) { console.log(`[start-all] 后端退出 code=${code}，停止全部服务`); shutdown(); } });

if (!(await waitHealthy('http://127.0.0.1:5180/api/health'))) {
  console.error('[start-all] 后端启动失败（health 未就绪），终止');
  shutdown();
  process.exit(1);
}

// ── 2) 桌面驱动（Windows-MCP；同样强制重启，保证生命周期确定） ──
const old8000 = portPid(8000);
if (old8000) {
  console.log(`[start-all] 结束占用 8000 的旧进程 PID ${old8000}...`);
  try { execSync(`taskkill /F /PID ${old8000}`, { shell: 'cmd.exe' }); } catch { /* noop */ }
  await sleep(800);
}
console.log('[start-all] 启动桌面驱动（127.0.0.1:8000/mcp）...');
const mcp = spawn('uvx', ['windows-mcp', 'serve', '--transport', 'streamable-http', '--port', '8000'], { stdio: 'inherit', shell: true });
children.push(mcp);
mcp.on('exit', (code) => { if (!exiting && code !== 0) console.log(`[start-all] 桌面驱动退出 code=${code}`); });

// ── 3) 前端（Vite；同样强制重启，退出即停止全部服务） ──
const old5175 = portPid(5175);
if (old5175) {
  console.log(`[start-all] 结束占用 5175 的旧进程 PID ${old5175}...`);
  try { execSync(`taskkill /F /PID ${old5175}`, { shell: 'cmd.exe' }); } catch { /* noop */ }
  await sleep(800);
}
console.log('[start-all] 启动前端（localhost:5175）...');
const web = spawn('npm', ['run', 'dev'], { cwd: join(ROOT, 'web'), stdio: 'inherit', shell: true });
children.push(web);
web.on('exit', (code) => { if (!exiting) { console.log(`[start-all] 前端退出 code=${code}，停止全部服务`); shutdown(); } });

console.log('--------------------------------------------');
console.log('  后端 API ：http://127.0.0.1:5180（每次运行强制重启）');
console.log('  前端页面 ：http://localhost:5175');
console.log('  桌面驱动 ：http://127.0.0.1:8000/mcp');
console.log('  关闭本窗口 / Ctrl+C / 前端退出 → 全部服务自动停止');
console.log('--------------------------------------------');

// 保持进程存活直到子进程退出（上面的 exit 回调负责收尾）
await new Promise(() => {});
