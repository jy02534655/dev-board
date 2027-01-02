// tests/requirement_test_groups.test.mjs — 需求 ↔ 用例组绑定（AB-060 / plan-78）
// 覆盖：PUT /api/requirements/:key/test-groups 写入、非法/跨项目组拒绝、字段级 change_log、无变更不留空记录、
//       通用 PUT/POST 白名单字段联动、资料同步（library/sync）保留 test_group_ids、no_test_group 缺口消除
// 隔离：临时数据目录 + 临时端口（默认从 5238 起探测空闲端口）；真实项目库零写入
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra ? `| ${extra}` : ''}`); }
};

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

const PORT = Number(process.env.DEVBOARD_TEST_PORT) || await pickFreePort(5238);
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'devboard-tg-data-'));
const TMP1 = fs.mkdtempSync(path.join(os.tmpdir(), 'devboard-tg-proj1-'));
const TMP2 = fs.mkdtempSync(path.join(os.tmpdir(), 'devboard-tg-proj2-'));
const BASE = `http://127.0.0.1:${PORT}/api`;

const stopServer = (proc) => {
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true });
    else proc.kill('SIGTERM');
  } catch { /* 已退出 */ }
};

const call = async (method, p, body) => {
  const res = await fetch(BASE + p, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch { /* ignore */ }
  return { status: res.status, json };
};

const server = spawn(process.execPath, ['src/index.js'], {
  cwd: path.join(ROOT, 'server'),
  env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DEVBOARD_DATA_DIR: DATA_DIR },
  stdio: ['ignore', 'inherit', 'inherit'],
});
let up = false;
for (let i = 0; i < 80; i++) {
  try {
    const r = await fetch(`${BASE}/health`);
    if (r.ok) { up = true; break; }
  } catch { /* 未就绪 */ }
  await sleep(250);
}
if (!up) {
  console.error('服务启动失败');
  stopServer(server);
  process.exit(1);
}

try {
  // 建两个隔离项目
  const p1 = await call('POST', '/projects', { name: '用例组绑定临时项目A', path: TMP1 });
  ok('创建临时项目A', p1.status === 200 && p1.json?.success, JSON.stringify(p1.json).slice(0, 200));
  const pid = p1.json.data.id;
  const p2 = await call('POST', '/projects', { name: '用例组绑定临时项目B', path: TMP2 });
  const pid2 = p2.json.data.id;

  // 需求 + 计划 + 用例组
  const rq = await call('POST', '/requirements', {
    project_id: pid, id: 'REQ-TG-1', kind: 'requirement', title: '用例组绑定回归需求', basis: 'AB-060 回归', impl_status: '',
  });
  ok('创建需求', rq.status === 200 && rq.json?.success, JSON.stringify(rq.json).slice(0, 200));
  const pl = await call('POST', '/plans', {
    project_id: pid, title: '用例组绑定回归计划', category: '测试', priority: 'P1', status: 'planning',
    requirement_ids: ['REQ-TG-1'], config: { test_cases: ['TC-TG-1'] },
  });
  ok('创建关联计划', pl.status === 200 && pl.json?.success, JSON.stringify(pl.json).slice(0, 200));
  const planId = pl.json.data.id;

  const g1 = await call('POST', '/test-groups', { project_id: pid, name: '[TEST] 项目A用例组1', description: '回归' });
  const g1b = await call('POST', '/test-groups', { project_id: pid, name: '[TEST] 项目A用例组2', description: '回归' });
  const g2 = await call('POST', '/test-groups', { project_id: pid2, name: '[TEST] 项目B用例组', description: '跨项目' });
  ok('创建用例组', g1.status === 200 && g1b.status === 200 && g2.status === 200, JSON.stringify([g1.status, g1b.status, g2.status]));
  const tg1 = g1.json.data.id;
  const tg1b = g1b.json.data.id;
  const tg2 = g2.json.data.id;
  await call('POST', '/test-cases', { project_id: pid, group_id: tg1, title: '用例1', detail: 'd', module: 'm' });

  const getReq = async () => (await call('GET', `/requirements/REQ-TG-1?project_id=${pid}`)).json.data;
  const getChanges = async () => (await call('GET', `/requirements/REQ-TG-1/changes?project_id=${pid}`)).json.data;
  const getTgChanges = async () => (await getChanges()).filter((c) => (c.changes || []).some((x) => x.field === 'test_group_ids'));

  let req = await getReq();
  ok('初始 gaps 含 no_test_group', (req.gaps || []).includes('no_test_group'), JSON.stringify(req.gaps));
  ok('计划已有验收用例，初始不含 no_test_case', !(req.gaps || []).includes('no_test_case'), JSON.stringify(req.gaps));
  ok('初始 test_group_ids 为空数组', Array.isArray(req.test_group_ids) && req.test_group_ids.length === 0);

  // 1) 合规写入点：合法同项目组
  const bind = await call('PUT', '/requirements/REQ-TG-1/test-groups', { project_id: pid, test_group_ids: [tg1] });
  ok('PUT /test-groups 合法写入成功', bind.status === 200 && bind.json?.success, JSON.stringify(bind.json).slice(0, 300));
  ok('返回体已归一化为数组', JSON.stringify(bind.json?.data?.test_group_ids) === JSON.stringify([tg1]), JSON.stringify(bind.json?.data?.test_group_ids));

  req = await getReq();
  ok('缺口 no_test_group 已消除', !(req.gaps || []).includes('no_test_group'), JSON.stringify(req.gaps));
  ok('详情回显 test_groups', Array.isArray(req.test_groups) && req.test_groups[0]?.id === tg1, JSON.stringify(req.test_groups)?.slice(0, 200));

  // 2) 字段级 change_log
  let tgChanges = await getTgChanges();
  const cl = tgChanges[0];
  ok('写入产生 change_log', tgChanges.length === 1 && cl?.entity === 'requirement' && cl?.entity_key === 'REQ-TG-1', JSON.stringify(cl));
  ok('change_log 记录动作/时间/字段级 old→new',
    cl?.action === 'update' && !!cl?.created_at
    && cl?.changes?.[0]?.field === 'test_group_ids'
    && cl?.changes?.[0]?.old === '[]'
    && cl?.changes?.[0]?.new === JSON.stringify([tg1]), JSON.stringify(cl));

  // 3) 幂等/无变更不产生空记录
  const same = await call('PUT', '/requirements/REQ-TG-1/test-groups', { project_id: pid, test_group_ids: [tg1] });
  ok('重复写入相同组 ID 成功', same.status === 200 && same.json?.success);
  tgChanges = await getTgChanges();
  ok('无变更不产生空 change_log', tgChanges.length === 1, `len=${tgChanges.length}`);

  // 4) 非法参数与校验
  const sortId = 'tg_not_exist_000';
  const badMissing = await call('PUT', '/requirements/REQ-TG-1/test-groups', { project_id: pid, test_group_ids: [sortId] });
  ok('不存在的组 ID 被拒绝(400)', badMissing.status === 400 && badMissing.json?.errors?.some((e) => e.field === 'test_group_ids'), JSON.stringify(badMissing.json));

  const badCross = await call('PUT', '/requirements/REQ-TG-1/test-groups', { project_id: pid, test_group_ids: [tg2] });
  ok('跨项目组 ID 被拒绝(400)', badCross.status === 400 && /不属于当前项目/.test(badCross.json?.errors?.[0]?.message || ''), JSON.stringify(badCross.json));

  const badType = await call('PUT', '/requirements/REQ-TG-1/test-groups', { project_id: pid, test_group_ids: 'not-array' });
  ok('非数组 test_group_ids 被拒绝(400)', badType.status === 400, JSON.stringify(badType.json));

  const badEmptyItem = await call('PUT', '/requirements/REQ-TG-1/test-groups', { project_id: pid, test_group_ids: [''] });
  ok('空字符串组 ID 被拒绝(400)', badEmptyItem.status === 400, JSON.stringify(badEmptyItem.json));

  const badField = await call('PUT', '/requirements/REQ-TG-1/test-groups', { project_id: pid, test_group_ids: [], extra_field: 1 });
  ok('未知字段被拒绝(400)', badField.status === 400, JSON.stringify(badField.json));

  const badNoProject = await call('PUT', '/requirements/REQ-TG-1/test-groups', { test_group_ids: [] });
  ok('缺 project_id 被拒绝(400)', badNoProject.status === 400, JSON.stringify(badNoProject.json));

  const badWrongProject = await call('PUT', '/requirements/REQ-TG-1/test-groups', { project_id: pid2, test_group_ids: [] });
  ok('错误项目找不到需求被拒绝(4xx)', badWrongProject.status >= 400, `${badWrongProject.status}`);

  tgChanges = await getTgChanges();
  ok('非法写入未污染 change_log', tgChanges.length === 1, `len=${tgChanges.length}`);

  // 5) 通用 PUT 白名单：test_group_ids 与标题同传
  const both = await call('PUT', '/requirements/REQ-TG-1', {
    project_id: pid, title: '用例组绑定回归需求（已改标题）', test_group_ids: [tg1b, tg1],
  });
  ok('通用 PUT 携带 test_group_ids 成功', both.status === 200 && both.json?.success, JSON.stringify(both.json).slice(0, 300));
  req = await getReq();
  ok('通用 PUT 同时更新标题与用例组', req.title === '用例组绑定回归需求（已改标题）' && JSON.stringify(req.test_group_ids) === JSON.stringify([tg1b, tg1]), JSON.stringify([req.title, req.test_group_ids]));
  tgChanges = await getTgChanges();
  ok('通用 PUT 产生两份 test_group_ids 留痕（绑定一次 + 组合一次）', tgChanges.length === 2, `len=${tgChanges.length} ${JSON.stringify(tgChanges.map((c) => c.changes))}`);
  const allChanges = await getChanges();
  ok('通用 PUT 标题变更留痕同样存在', allChanges.some((c) => (c.changes || []).some((x) => x.field === 'title' && x.new === '用例组绑定回归需求（已改标题）')), JSON.stringify(allChanges.map((c) => c.changes)));

  const badCombo = await call('PUT', '/requirements/REQ-TG-1', {
    project_id: pid, title: '不应写入的标题', test_group_ids: [sortId],
  });
  ok('通用 PUT 非法组 ID 预校验拒绝(400)', badCombo.status === 400, JSON.stringify(badCombo.json));
  req = await getReq();
  ok('预校验失败不修改标题', req.title !== '不应写入的标题' && JSON.stringify(req.test_group_ids) === JSON.stringify([tg1b, tg1]), req.title);

  // 6) 资料同步保留 test_group_ids（不影响 POST /api/library/sync 派生口径）
  const syncRes = await call('POST', '/library/sync', { project_id: pid });
  ok('POST /api/library/sync 成功', syncRes.status === 200 && syncRes.json?.success, JSON.stringify(syncRes.json).slice(0, 300));
  req = await getReq();
  ok('library/sync 后 test_group_ids 保留', JSON.stringify(req.test_group_ids) === JSON.stringify([tg1b, tg1]), JSON.stringify(req.test_group_ids));
  ok('library/sync 后 no_test_group 缺口保持消除', !(req.gaps || []).includes('no_test_group'), JSON.stringify(req.gaps));

  // 7) 解绑后缺口复现并有 old→new 留痕
  const unbind = await call('PUT', '/requirements/REQ-TG-1/test-groups', { project_id: pid, test_group_ids: [] });
  ok('PUT /test-groups 解绑成功', unbind.status === 200 && unbind.json?.success, JSON.stringify(unbind.json).slice(0, 200));
  req = await getReq();
  ok('解绑后 no_test_group 缺口复现', (req.gaps || []).includes('no_test_group'), JSON.stringify(req.gaps));
  tgChanges = await getTgChanges();
  const last = tgChanges[0];
  ok('解绑留痕 old→new 正确',
    last?.changes?.[0]?.field === 'test_group_ids'
    && last?.changes?.[0]?.old === JSON.stringify([tg1b, tg1])
    && last?.changes?.[0]?.new === '[]', JSON.stringify(last));

  // 8) 列表/统计口径一致性：绑定用例组后 no_test_group 计数下降；no_test_case 仅随计划验收用例变化
  const beforeSummary = await call('GET', `/requirements/summary?project_id=${pid}`);
  await call('PUT', '/requirements/REQ-TG-1/test-groups', { project_id: pid, test_group_ids: [tg1] });
  const afterSummary = await call('GET', `/requirements/summary?project_id=${pid}`);
  ok('summary no_test_group 计数随绑定下降',
    (beforeSummary.json?.data?.gaps?.no_test_group || 0) === 1
    && (afterSummary.json?.data?.gaps?.no_test_group || 0) === 0,
    JSON.stringify([beforeSummary.json?.data?.gaps, afterSummary.json?.data?.gaps]));
  ok('summary no_test_case 不受用例组绑定影响',
    (beforeSummary.json?.data?.gaps?.no_test_case || 0) === 0
    && (afterSummary.json?.data?.gaps?.no_test_case || 0) === 0,
    JSON.stringify([beforeSummary.json?.data?.gaps, afterSummary.json?.data?.gaps]));
  const gapCaseBefore = await call('GET', `/requirements?project_id=${pid}&gap=no_test_case`);
  ok('gap=no_test_case 筛选按计划验收用例判定（当前不命中）',
    gapCaseBefore.status === 200 && (gapCaseBefore.json?.total || 0) === 0, JSON.stringify(gapCaseBefore.json?.total));
  const delCases = await call('PUT', `/plans/${planId}`, { project_id: pid, config: { test_cases: [] } });
  ok('清空计划验收用例成功', delCases.status === 200 && delCases.json?.success, JSON.stringify(delCases.json).slice(0, 200));
  const gapCaseAfter = await call('GET', `/requirements?project_id=${pid}&gap=no_test_case`);
  const reqAfterClear = await getReq();
  ok('清空计划验收用例后 no_test_case 命中且 next_action 提示补计划验收用例',
    gapCaseAfter.status === 200 && (gapCaseAfter.json?.total || 0) === 1
    && (reqAfterClear.gaps || []).includes('no_test_case')
    && String(reqAfterClear.next_action || '').includes('验收用例'),
    JSON.stringify({ total: gapCaseAfter.json?.total, gaps: reqAfterClear.gaps, next: reqAfterClear.next_action }));
  // 恢复计划验收用例以不影响后续断言
  await call('PUT', `/plans/${planId}`, { project_id: pid, config: { test_cases: ['TC-TG-1'] } });

  // 9) 创建需求时直接携带 test_group_ids（白名单）
  const rq2 = await call('POST', '/requirements', {
    project_id: pid, id: 'REQ-TG-2', kind: 'requirement', title: '创建即绑定回归需求', basis: 'AB-060 回归', impl_status: '', test_group_ids: [tg1b],
  });
  ok('POST 需求携带 test_group_ids 成功', rq2.status === 200 && JSON.stringify(rq2.json?.data?.test_group_ids) === JSON.stringify([tg1b]), JSON.stringify(rq2.json).slice(0, 300));
  const ch2 = await call('GET', `/requirements/REQ-TG-2/changes?project_id=${pid}`);
  ok('创建即绑定留痕 old=[] → new=[tg1b]',
    ch2.json?.data?.[0]?.changes?.[0]?.field === 'test_group_ids'
    && ch2.json?.data?.[0]?.changes?.[0]?.old === '[]'
    && ch2.json?.data?.[0]?.changes?.[0]?.new === JSON.stringify([tg1b]), JSON.stringify(ch2.json?.data?.[0]));

  ok(`计划 ${planId ? '关联' : ''}需求闭环链路可用`, pl.status === 200);
} catch (e) {
  fail++;
  console.error('  FAIL 未捕获异常', e);
} finally {
  stopServer(server);
  await sleep(200);
  for (const d of [DATA_DIR, TMP1, TMP2]) {
    try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* Windows 文件锁，忽略 */ }
  }
}

console.log(`\n${fail === 0 ? 'ALL PASS' : `FAILED: ${fail}`} (pass=${pass}, fail=${fail})`);
process.exit(fail === 0 ? 0 : 1);
