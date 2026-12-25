// tests/auth_smoke.mjs — 令牌模式鉴权冒烟：读写统一鉴权、health 公开、Bearer/查询参数/Cookie 三种方式
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
// 选一个真正空闲的端口：固定端口被其他实例占用时，健康检查会探到占用者，鉴权断言全部误判
const pickFreePort = async (start) => {
  for (let p = start; p < start + 20; p++) {
    const free = await new Promise((res) => {
      const s = net.createServer();
      s.once('error', () => res(false));
      s.once('listening', () => s.close(() => res(true)));
      s.listen(p, '127.0.0.1');
    });
    if (free) return p;
  }
  throw new Error('找不到空闲测试端口');
};
const startPort = Number(process.env.DEVBOARD_AUTH_TEST_PORT) || 5198;
const PORT = await pickFreePort(startPort);
const BASE = `http://127.0.0.1:${PORT}/api`;
const TOKEN = 'auth-smoke-token-123456';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
};

const server = spawn(process.execPath, ['src/index.js'], {
  cwd: path.join(ROOT, 'server'),
  env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DEVBOARD_TOKEN: TOKEN },
  stdio: ['ignore', 'ignore', 'inherit'],
});
let up = false;
for (let i = 0; i < 60; i++) {
  if (server.exitCode !== null) { console.error('令牌模式服务启动失败：子进程已退出（常见原因：端口被占用导致 EADDRINUSE）'); process.exit(1); }
  try {
    const r = await fetch(`${BASE}/health`);
    if (r.ok) { up = true; break; }
  } catch { /* wait */ }
  await sleep(200);
}
if (!up) { console.error('令牌模式服务启动失败'); server.kill(); process.exit(1); }

try {
  const health = await fetch(`${BASE}/health`);
  ok('health 无需令牌', health.status === 200, String(health.status));

  const noToken = await fetch(`${BASE}/projects`);
  ok('读接口无令牌返回 401', noToken.status === 401, String(noToken.status));

  const noTokenWrite = await fetch(`${BASE}/projects`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  ok('写接口无令牌返回 401', noTokenWrite.status === 401, String(noTokenWrite.status));

  const bearer = await fetch(`${BASE}/projects`, { headers: { Authorization: `Bearer ${TOKEN}` } });
  const setCookie = bearer.headers.get('set-cookie') || '';
  ok('Bearer 访问读接口成功', bearer.status === 200, String(bearer.status));
  ok('Bearer 校验后下发 HttpOnly Cookie', /devboard_token=/.test(setCookie) && /HttpOnly/i.test(setCookie), setCookie);

  const cookieVal = (setCookie.match(/devboard_token=([^;]+)/) || [])[1] || '';
  const byCookie = await fetch(`${BASE}/projects`, { headers: { Cookie: `devboard_token=${cookieVal}` } });
  ok('Cookie 访问读接口成功', byCookie.status === 200, String(byCookie.status));

  const byQuery = await fetch(`${BASE}/projects?token=${encodeURIComponent(TOKEN)}`);
  ok('查询参数 token 访问成功', byQuery.status === 200, String(byQuery.status));

  const wrong = await fetch(`${BASE}/projects`, { headers: { Authorization: 'Bearer wrong-token' } });
  ok('错误令牌返回 401', wrong.status === 401, String(wrong.status));
} finally {
  await new Promise((resolve) => {
    server.once('exit', resolve);
    server.kill();
    setTimeout(resolve, 1500);
  });
}

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
process.exitCode = fail ? 1 : 0;
