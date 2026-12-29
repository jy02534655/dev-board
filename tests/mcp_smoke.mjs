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

  // 进度报告导出（MCP 通道）
  const rep = await client.callTool({ name: 'export_progress_report', arguments: { project_id: projId } });
  const repdata = JSON.parse(rep.content[0].text);
  check('export_progress_report 返回 Markdown 报告',
    repdata.success === true && /^# 项目进度报告/.test(repdata.data?.markdown || '') && String(repdata.data?.filename || '').endsWith('.md'),
    JSON.stringify(repdata).slice(0, 200));

  // 批量保存（MCP 通道）
  const bb = await client.callTool({ name: 'batch_save_bugs', arguments: { project_id: projId, items: [{ title: 'mcp 批量Bug' }, { description: '缺标题' }] } });
  const bbdata = JSON.parse(bb.content[0].text);
  check('batch_save_bugs 逐条成败', bbdata.success === true && bbdata.data?.created === 1 && bbdata.data?.failed === 1, JSON.stringify(bbdata).slice(0, 200));

  // 未设 DEVBOARD_MCP_ALLOW_RUN：run_script 应被拒绝
  const r1 = await client.callTool({ name: 'run_script', arguments: { script_id: sid, confirm: true } });
  const r1data = JSON.parse(r1.content[0].text);
  check('run_script 未设开关被拒绝', r1data.success === false, `success=${r1data.success}`);

  // 未传 confirm：也应被拒绝
  const r2 = await client.callTool({ name: 'run_script', arguments: { script_id: sid } });
  const r2data = JSON.parse(r2.content[0].text);
  check('run_script 未传 confirm 被拒绝', r2data.success === false, `success=${r2data.success}`);

  // gate=confirm 的高风险脚本：开了执行开关也不能由 MCP 自己确认，必须转人工确认队列
  const gret = await client.callTool({ name: 'register_script', arguments: {
    project_id: projId, name: 'gated', type: 'unit', command: 'node --version', gate: 'confirm',
  } });
  const gsid = JSON.parse(gret.content[0].text).data?.id;
  const transport2 = new StdioClientTransport({
    command: process.execPath, args: ['src/mcp/server.js'], cwd: SERVER,
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined)), DEVBOARD_MCP_ALLOW_RUN: '1' },
  });
  const client2 = new Client({ name: 'mcp-smoke-run', version: '1.0' });
  await client2.connect(transport2);
  const g1 = await client2.callTool({ name: 'run_script', arguments: { script_id: gsid, confirm: true, confirm_note: '冒烟：验证 gate=confirm 转人工确认队列' } });
  const g1data = JSON.parse(g1.content[0].text);
  check('gate=confirm：MCP run_script 转人工确认队列（不直接执行）',
    g1data.success === true && g1data.data?.status === 'pending_approval' && !!g1data.data?.approval_id,
    JSON.stringify(g1data).slice(0, 200));
  const apv = await fetch(`${BASE}/approvals?project_id=${encodeURIComponent(projId)}`).then((r) => r.json()).catch(() => ({}));
  const pend = (apv.data || []).find((a) => a.id === g1data.data?.approval_id);
  check('gate=confirm：确认队列里出现 run 请求', pend?.action === 'run' && pend?.status === 'pending', JSON.stringify(pend || {}).slice(0, 200));
  const dec = await fetch(`${BASE}/approvals/${encodeURIComponent(g1data.data?.approval_id)}/decide`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ approved: true, project_id: projId }),
  }).then((r) => r.json()).catch(() => ({}));
  check('gate=confirm：人工批准后真正执行', dec.success === true && dec.data?.status === 'approved', JSON.stringify(dec).slice(0, 200));
  let ran = null;
  for (let i = 0; i < 50; i++) {
    const runs = await fetch(`${BASE}/test-runs?project_id=${encodeURIComponent(projId)}&script_id=${encodeURIComponent(gsid)}`).then((r) => r.json()).catch(() => ({}));
    ran = (runs.data || [])[0];
    if (ran && !['running', 'queued', 'retrying'].includes(ran.status)) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  check('gate=confirm：批准后产生 passed 测试记录', ran?.status === 'passed', JSON.stringify({ status: ran?.status, exit: ran?.exit_code }));
  await client2.close();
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
