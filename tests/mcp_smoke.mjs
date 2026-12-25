// tests/mcp_smoke.mjs — MCP 冒烟：initialize → tools/list → tools/call
// 用 REST API 创建/清理临时项目（不污染注册库），MCP SDK Client 做协议冒烟 + run_script 开关验证。
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SERVER = path.join(ROOT, 'server');
const PORT = process.env.DEVBOARD_TEST_PORT || 5199;
const BASE = `http://127.0.0.1:${PORT}/api`;

// 用 REST 创建临时项目（隔离目录），跑完删除
const TMP = mkdtempSync(path.join(tmpdir(), 'devboard-mcp-smoke-'));
const PROJ = path.join(TMP, 'proj');
mkdirSync(PROJ, { recursive: true });
let projId = null;
const cleanup = async () => {
  // 先从注册表删除临时项目，避免每次冒烟在项目管理页留下一条 mcp-smoke 残留
  if (projId) {
    try { await fetch(`${BASE}/projects/${encodeURIComponent(projId)}`, { method: 'DELETE' }); } catch { /* */ }
  }
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* */ }
};

let projOk = false;
try {
  const r = await fetch(`${BASE}/projects`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'mcp-smoke', path: PROJ }),
  });
  const j = await r.json();
  projId = j.data?.id;
  projOk = !!projId;
} catch { /* */ }

if (!projOk) {
  console.log('SKIP REST 服务不可达，跳过 MCP 冒烟');
  await cleanup();
  process.exit(0);
}

// 用 MCP SDK Client 连接 stdio server（正确管理 pipe 生命周期）
const sdk = (p) => pathToFileURL(path.join(SERVER, 'node_modules/@modelcontextprotocol/sdk/dist/esm', p)).href;
const { Client } = await import(sdk('client/index.js'));
const { StdioClientTransport } = await import(sdk('client/stdio.js'));

const transport = new StdioClientTransport({
  command: process.execPath, args: ['src/mcp/server.js'], cwd: SERVER,
  // 透传隔离数据目录等环境变量给 MCP 子进程（SDK 默认会裁剪 env）
  env: Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined)),
});
const client = new Client({ name: 'mcp-smoke', version: '1.0' });

const fails = [];
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${extra ? ' | ' + extra : ''}`);
  if (!cond) fails.push(name);
};

try {
  await client.connect(transport);

  const init = await client.listTools();
  check('tools/list 工具数 > 10', init.tools.length > 10, `${init.tools.length} tools`);

  const p = await client.callTool({ name: 'list_projects', arguments: {} });
  const pdata = JSON.parse(p.content[0].text);
  check('list_projects 返回 success', pdata.success === true, `success=${pdata.success}`);

  // 注册脚本 + 验证 run_script 开关
  const sret = await client.callTool({ name: 'register_script', arguments: {
    project_id: projId, name: 'echo', type: 'unit', command: 'echo hello',
  } });
  const sdata = JSON.parse(sret.content[0].text);
  const sid = sdata.data?.id;
  check('register_script', !!sid, `sid=${sid}`);

  // 未设 DEVBOARD_MCP_ALLOW_RUN：run_script 应被拒绝
  const r1 = await client.callTool({ name: 'run_script', arguments: { script_id: sid, confirm: true } });
  const r1data = JSON.parse(r1.content[0].text);
  check('run_script 未设开关被拒绝', r1data.success === false, `success=${r1data.success}`);

  // 未传 confirm：也应被拒绝
  const r2 = await client.callTool({ name: 'run_script', arguments: { script_id: sid } });
  const r2data = JSON.parse(r2.content[0].text);
  check('run_script 未传 confirm 被拒绝', r2data.success === false, `success=${r2data.success}`);
} catch (e) {
  console.error('ERROR', e);
  fails.push('exception');
} finally {
  try { await client.close(); } catch { /* */ }
  await cleanup();
  // 给 libuv 时间清理 async handle，避免 Windows 进程退出时断言
  await new Promise((r) => setTimeout(r, 300));
}
console.log('\nFAILED:', fails.length ? fails : 'none');
process.exitCode = fails.length ? 1 : 0;
