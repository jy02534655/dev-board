// tests/backup_smoke.mjs — 备份/恢复 + session_id + 脚本最近执行 + ID 错误引导（HTTP 冒烟）
import fs from 'node:fs';
import path from 'node:path';
const BASE = process.env.DEVBOARD_BASE || 'http://127.0.0.1:5180/api';
const TMP = path.resolve(process.env.DEVBOARD_TMP || './.tmp-test-data');
let failures = 0;
const check = (name, cond, extra = '') => {
  if (cond) console.log(`  PASS ${name}`);
  else { failures++; console.error(`  FAIL ${name} ${extra}`); }
};

async function api(method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: body ? JSON.stringify(body) : undefined,
  });
  let j = {};
  try { j = await res.json(); } catch { /* 非 JSON */ }
  return { status: res.status, body: j };
}

const mkProject = async (name) => {
  const dir = `${TMP}\\${name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  fs.mkdirSync(dir, { recursive: true });
  const r = await api('POST', '/projects', { name, path: dir });
  if (r.body.success !== true) throw new Error(`建项目失败: ${JSON.stringify(r.body)}`);
  return r.body.data.id;
};
function fsSyncMkdir(dir) { fs.mkdirSync(dir, { recursive: true }); }

const main = async () => {
  // ── 1. ID 不存在错误引导 ──
  const hintRun = await api('POST', '/test-runs/run/nope-script-xyz', { confirm: true });
  check('未知脚本执行报错含 list_scripts 引导',
    hintRun.status === 400 && /list_scripts/.test(JSON.stringify(hintRun.body)), JSON.stringify(hintRun.body).slice(0, 200));
  const hintPlan = await api('GET', '/plans/nope-plan-xyz');
  check('未知计划读取报错含 list_plans 引导',
    hintPlan.status === 404 && /list_plans/.test(JSON.stringify(hintPlan.body)), JSON.stringify(hintPlan.body).slice(0, 200));

  // ── 2. session_id 透传 ──
  const pid = await mkProject('smoke-backup');
  const s = await api('POST', '/scripts', {
    project_id: pid, name: 'smoke-echo', type: 'other',
    command: 'node -e process.exit(0)', timeout: 30,
  });
  check('注册冒烟脚本', s.body.success === true, JSON.stringify(s.body).slice(0, 200));
  const sid = 'smoke-session-a1b2';
  const run1 = await api('POST', `/test-runs/run/${s.body.data.id}`, { confirm: true, session_id: sid });
  check('run 记录带 session_id', run1.body.success === true && run1.body.data.session_id === sid,
    JSON.stringify(run1.body).slice(0, 200));
  const run2 = await api('POST', `/test-runs/run/${s.body.data.id}`, { confirm: true, session_id: 'smoke-session-other' });
  check('第二次执行 session_id 不同', run2.body.success === true && run2.body.data.session_id === 'smoke-session-other');

  const listSid = await api('GET', `/test-runs?project_id=${pid}&session_id=${sid}`);
  const rows = listSid.body.data || [];
  check('按 session_id 过滤命中 1 条', listSid.body.total === 1 && rows[0].session_id === sid,
    `total=${listSid.body.total}`);

  // ── 3. 脚本卡片最近执行 ──
  const scripts = await api('GET', `/scripts?project_id=${pid}&include_latest_run=1`);
  const sc = (scripts.body.data || []).find((x) => x.id === s.body.data.id);
  check('脚本列表带 latest_run', !!sc?.latest_run && !!sc.latest_run.status, JSON.stringify(sc?.latest_run || null));

  // ── 4. 备份快照 ──
  const bk = await api('POST', '/backup', { project_id: pid });
  check('手动备份生成文件', bk.body.success === true && /dev-board-.*\.db/.test(bk.body.data?.filename || ''), JSON.stringify(bk.body).slice(0, 200));
  const listBk = await api('GET', `/backups?project_id=${pid}`);
  check('备份列表可读', (listBk.body.data || []).some((b) => b.filename === bk.body.data?.filename), JSON.stringify(listBk.body).slice(0, 200));
  const filename = bk.body.data?.filename;

  // ── 5. 导出 → 新项目导入 ──
  const exp = await api('GET', `/export?project_id=${pid}`);
  check('导出 JSON 含全表', exp.body.success === true && (exp.body.data?.tables?.script?.length >= 1), JSON.stringify(exp.body).slice(0, 200));
  const pid2 = await mkProject('smoke-imported');
  const imp = await api('POST', '/import', { project_id: pid2, data: exp.body.data, confirm: true });
  check('导入到新项目成功', imp.body.success === true && (imp.body.data?.imported?.script >= 1), JSON.stringify(imp.body).slice(0, 300));
  const scripts2 = await api('GET', `/scripts?project_id=${pid2}`);
  check('导入后新项目可见脚本', scripts2.body.total >= 1, `total=${scripts2.body.total}`);

  // ── 6. 备份文件恢复 ──
  const bug = await api('POST', '/bugs', { project_id: pid, title: 'smoke-bug-should-vanish', type: '界面', severity: 'low' });
  check('备份后新增 Bug', bug.body.success === true, JSON.stringify(bug.body).slice(0, 200));
  const beforeRestore = await api('GET', `/bugs?project_id=${pid}`);
  check('恢复前 Bug 存在', beforeRestore.body.total >= 1);
  const restore = await api('POST', '/backups/restore', { project_id: pid, filename, confirm: true });
  check('从快照恢复成功', restore.body.success === true, JSON.stringify(restore.body).slice(0, 300));
  const afterRestore = await api('GET', `/bugs?project_id=${pid}`);
  check('恢复后 Bug 消失（回到快照时点）', afterRestore.body.total === 0, `total=${afterRestore.body.total}`);

  // ── 7. 未确认操作被拒 ──
  const noConfirm = await api('POST', '/import', { project_id: pid2, data: exp.body.data });
  check('导入未 confirm 被拒', noConfirm.status === 400, `status=${noConfirm.status}`);
  const noRestore = await api('POST', '/backups/restore', { project_id: pid, filename });
  check('恢复未 confirm 被拒', noRestore.status === 400, `status=${noRestore.status}`);

  // ── 清理 ──
  await api('DELETE', `/projects/${pid}`).catch(() => {});
  await api('DELETE', `/projects/${pid2}`).catch(() => {});

  if (failures) { console.error(`FAILED: ${failures} 项`); process.exit(1); }
  console.log('backup smoke ALL PASS');
};
main().catch((e) => { console.error('backup smoke 异常:', e.message); process.exit(1); });
