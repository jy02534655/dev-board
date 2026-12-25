// tests/auth_smoke.mjs — 令牌模式鉴权冒烟：读写统一鉴权、health 公开、Bearer/查询参数/Cookie 三种方式
// 端口策略：子进程用 PORT=0 由操作系统原子分配空闲端口（探测后再监听存在与并发实例抢端口的竞争），
// index.js 把实际监听端口打印到 stdout，这里解析后跑断言；DEVBOARD_AUTH_TEST_PORT 不再使用。
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const TOKEN = 'auth-smoke-token-123456';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
};

const server = spawn(process.execPath, ['src/index.js'], {
  cwd: path.join(ROOT, 'server'),
  env: { ...process.env, PORT: '0', HOST: '127.0.0.1', DEVBOARD_TOKEN: TOKEN },
  stdio: ['ignore', 'pipe', 'inherit'],
});
let childStdout = '';
server.stdout.on('data', (d) => { childStdout += String(d); });
let BASE = '';
let up = false;
for (let i = 0; i < 100; i++) {
  if (server.exitCode !== null) {
    console.error('令牌模式服务启动失败：子进程已退出');
    console.error(childStdout);
    process.exit(1);
  }
  const m = /listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(childStdout);
  if (m) {
    BASE = `http://127.0.0.1:${m[1]}/api`;
    try {
      const r = await fetch(`${BASE}/health`);
      if (r.ok) { up = true; break; }
    } catch { /* wait */ }
  }
  await sleep(200);
}
if (!up) {
  console.error('令牌模式服务启动失败：未解析到监听端口或 health 未就绪');
  console.error(childStdout);
  server.kill();
  process.exit(1);
}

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
