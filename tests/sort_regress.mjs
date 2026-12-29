// tests/sort_regress.mjs — 列表排序回归（隔离临时项目，真实库零写入）
// 覆盖：需求/文档/验收默认按更新时间倒序；各列表 sort_by/sort_order 指定字段排序；
//       同步脚本保留未变更行的 updated_at；非法排序参数返回字段级错误；REST 层参数透传与 400。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

// 单独运行（未设置 DEVBOARD_DATA_DIR）时自建隔离数据目录，避免写真实注册库
const ownsDataDir = !process.env.DEVBOARD_DATA_DIR;
const dataDir = ownsDataDir ? fs.mkdtempSync(path.join(os.tmpdir(), 'db-sort-data-')) : '';
if (dataDir) process.env.DEVBOARD_DATA_DIR = dataDir;

const m = await import('../server/src/core/managers.js');
const lw = await import('../server/src/core/libraryWrite.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
};
const ids = (list, key = 'id') => (list || []).map((r) => r[key]).join(',');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'db-sort-'));
const proj = m.createProject({ name: '排序回归', path: tmp });
if (proj.errors) { console.error('建项目失败', proj.errors); process.exit(1); }
const pid = proj.data.id;
const cleanup = () => {
  try { m.deleteProject(pid); } catch { /* ignore */ }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows 文件锁，忽略 */ }
  if (dataDir) { try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ } }
};
process.on('exit', cleanup);

// ── 1. 需求台账：默认按更新时间倒序 + 指定字段排序 ──
const mkReq = (id, title) => lw.createRequirement({
  project_id: pid, id, kind: 'requirement', title, status: '有效', basis: '排序回归测试数据',
});
const rA = await mkReq('R-SORT-A', 'Alpha 需求');
const rB = await mkReq('R-SORT-B', 'Beta 需求');
const rC = await mkReq('R-SORT-C', 'Gamma 需求');
if (rA.errors || rB.errors || rC.errors) {
  console.error('创建需求失败', rA.errors || rB.errors || rC.errors);
  process.exit(1);
}
const reqIds = (list) => ids((list || []).filter((r) => r.kind === 'requirement'));
const reqDefault = m.listRequirements({ projectId: pid, kind: 'requirement' });
ok('需求默认按更新时间倒序', reqIds(reqDefault.list) === 'R-SORT-C,R-SORT-B,R-SORT-A', reqIds(reqDefault.list));
const reqIdAsc = m.listRequirements({ projectId: pid, kind: 'requirement', sortBy: 'id', sortOrder: 'asc' });
ok('需求按编号升序', reqIds(reqIdAsc.list) === 'R-SORT-A,R-SORT-B,R-SORT-C', reqIds(reqIdAsc.list));
const reqTitleDesc = m.listRequirements({ projectId: pid, kind: 'requirement', sortBy: 'title', sortOrder: 'desc' });
ok('需求按标题降序', reqIds(reqTitleDesc.list) === 'R-SORT-C,R-SORT-B,R-SORT-A', reqIds(reqTitleDesc.list));

const beforeB = reqDefault.list.find((r) => r.id === 'R-SORT-B');
await sleep(40);
const updatedA = await lw.updateRequirement('R-SORT-A', { project_id: pid, title: 'Alpha 需求（已更新）' });
ok('需求更新成功', !updatedA.errors, JSON.stringify(updatedA.errors || {}).slice(0, 200));
const reqAfter = m.listRequirements({ projectId: pid, kind: 'requirement' });
const afterA = reqAfter.list.find((r) => r.id === 'R-SORT-A');
const afterB = reqAfter.list.find((r) => r.id === 'R-SORT-B');
ok('需求更新后默认排序把最新更新排最前', reqIds(reqAfter.list).startsWith('R-SORT-A,'), reqIds(reqAfter.list));
ok('同步保留未变更行的 updated_at', !!beforeB && !!afterB && beforeB.updated_at === afterB.updated_at, `${beforeB?.updated_at} vs ${afterB?.updated_at}`);
ok('变更行 updated_at 刷新为更新后时间', !!afterA && !!beforeB && afterA.updated_at > beforeB.updated_at, `${afterA?.updated_at} vs ${beforeB?.updated_at}`);

const reqClosure = m.listRequirements({ projectId: pid, kind: 'requirement', sort: 'closure' });
ok('sort=closure 仍按缺口优先可用', !reqClosure.errors && reqClosure.list.length === 3, JSON.stringify(reqClosure.errors || {}));
const reqPage = m.listRequirements({ projectId: pid, kind: 'requirement', sortBy: 'id', sortOrder: 'asc', page: 1, limit: 2 });
ok('需求排序后分页正确', reqPage.list.length === 2 && reqPage.total === 3 && reqIds(reqPage.list) === 'R-SORT-A,R-SORT-B', `${reqPage.total}/${reqIds(reqPage.list)}`);

// ── 2. 资料库文档：默认按更新时间倒序 ──
const dA = await lw.createDoc({ project_id: pid, title: 'SortDoc-A', category: '规范', content: '# SortDoc-A\n\n文档 A' });
await sleep(40);
const dB = await lw.createDoc({ project_id: pid, title: 'SortDoc-B', category: '规范', content: '# SortDoc-B\n\n文档 B' });
if (dA.errors || dB.errors) { console.error('创建文档失败', dA.errors || dB.errors); process.exit(1); }
const docDefault = m.listDocs({ projectId: pid, q: 'SortDoc' });
ok('文档默认按更新时间倒序', ids(docDefault.list) === `${dB.data.id},${dA.data.id}`, ids(docDefault.list));
const docTitleAsc = m.listDocs({ projectId: pid, q: 'SortDoc', sortBy: 'title', sortOrder: 'asc' });
ok('文档按标题升序', ids(docTitleAsc.list) === `${dA.data.id},${dB.data.id}`, ids(docTitleAsc.list));

// ── 3. 验收清单：默认按更新时间倒序 ──
const a1 = await lw.createAcceptance({ project_id: pid, id: 'S1', must: '验收项一', method: '人工', status: '待验收' });
await sleep(40);
const a2 = await lw.createAcceptance({ project_id: pid, id: 'S2', must: '验收项二', method: '人工', status: '待验收' });
if (a1.errors || a2.errors) { console.error('创建验收条目失败', a1.errors || a2.errors); process.exit(1); }
const accDefault = m.listAcceptance({ projectId: pid });
ok('验收默认按更新时间倒序', ids(accDefault.list, 'id') === 'S2,S1', ids(accDefault.list, 'id'));
const accIdAsc = m.listAcceptance({ projectId: pid, sortBy: 'id', sortOrder: 'asc' });
ok('验收按编号升序', ids(accIdAsc.list, 'id') === 'S1,S2', ids(accIdAsc.list, 'id'));

// ── 4. 计划 / Bug / 脚本 / 测试记录：指定字段排序 ──
const pB = m.createPlan({ project_id: pid, title: 'B 计划', requirement_ids: ['R-SORT-A'], config: { test_cases: [{ id: 'TC1', title: '用例' }] } });
await sleep(20);
const pA = m.createPlan({ project_id: pid, title: 'A 计划', requirement_ids: ['R-SORT-B'], config: { test_cases: [{ id: 'TC2', title: '用例' }] } });
if (pB.errors || pA.errors) { console.error('创建计划失败', pB.errors || pA.errors); process.exit(1); }
const planDefault = m.listPlans({ projectId: pid });
ok('计划默认按创建时间倒序', ids(planDefault.list) === `${pA.data.id},${pB.data.id}`, ids(planDefault.list));
const planTitleAsc = m.listPlans({ projectId: pid, sortBy: 'title', sortOrder: 'asc' });
ok('计划按标题升序', ids(planTitleAsc.list) === `${pA.data.id},${pB.data.id}`, ids(planTitleAsc.list));
const planTitleDesc = m.listPlans({ projectId: pid, sortBy: 'title', sortOrder: 'desc' });
ok('计划按标题降序', ids(planTitleDesc.list) === `${pB.data.id},${pA.data.id}`, ids(planTitleDesc.list));

const bLow = m.createBug({ project_id: pid, title: 'Bug-B', severity: 'low', description: '低严重度' });
await sleep(20);
const bCritical = m.createBug({ project_id: pid, title: 'Bug-A', severity: 'critical', description: '严重' });
if (bLow.errors || bCritical.errors) { console.error('创建Bug失败', bLow.errors || bCritical.errors); process.exit(1); }
const bugSev = m.listBugs({ projectId: pid, sortBy: 'severity', sortOrder: 'asc' });
ok('Bug 按严重度升序（critical 在前）', ids(bugSev.list) === `${bCritical.data.id},${bLow.data.id}`, ids(bugSev.list));
const bugTitleAsc = m.listBugs({ projectId: pid, sortBy: 'title', sortOrder: 'asc' });
ok('Bug 按标题升序', ids(bugTitleAsc.list) === `${bCritical.data.id},${bLow.data.id}`, ids(bugTitleAsc.list));

const sZ = m.createScript({ project_id: pid, name: 'Z 脚本', type: 'other', command: 'node -e "0"' });
const sA = m.createScript({ project_id: pid, name: 'A 脚本', type: 'other', command: 'node -e "0"' });
if (sZ.errors || sA.errors) { console.error('创建脚本失败', sZ.errors || sA.errors); process.exit(1); }
const scriptNameAsc = m.listScripts({ projectId: pid, sortBy: 'name', sortOrder: 'asc' });
ok('脚本按名称升序', ids(scriptNameAsc.list) === `${sA.data.id},${sZ.data.id}`, ids(scriptNameAsc.list));
const scriptNameDesc = m.listScripts({ projectId: pid, sortBy: 'name', sortOrder: 'desc' });
ok('脚本按名称降序', ids(scriptNameDesc.list) === `${sZ.data.id},${sA.data.id}`, ids(scriptNameDesc.list));

const run1 = m.createPlanVerification({ plan_id: pB.data.id, project_id: pid, result: 'passed' });
await sleep(30);
const run2 = m.createPlanVerification({ plan_id: pB.data.id, project_id: pid, result: 'passed' });
if (run1.errors || run2.errors) { console.error('创建测试记录失败', run1.errors || run2.errors); process.exit(1); }
const runAsc = m.listTestRuns({ projectId: pid, sortBy: 'started_at', sortOrder: 'asc' });
ok('测试记录按开始时间升序', ids(runAsc.list) === `${run1.data.run.id},${run2.data.run.id}`, ids(runAsc.list));
const runDesc = m.listTestRuns({ projectId: pid, sortBy: 'started_at', sortOrder: 'desc' });
ok('测试记录按开始时间降序', ids(runDesc.list) === `${run2.data.run.id},${run1.data.run.id}`, ids(runDesc.list));

// ── 5. 非法排序参数：字段级错误 ──
const badField = m.listRequirements({ projectId: pid, sortBy: 'bogus' });
ok('非法 sort_by 返回字段级错误', !!badField.errors && badField.errors[0].field === 'sort_by', JSON.stringify(badField.errors || {}));
const badOrder = m.listDocs({ projectId: pid, sortBy: 'id', sortOrder: 'sideways' });
ok('非法 sort_order 返回字段级错误', !!badOrder.errors && badOrder.errors[0].field === 'sort_order', JSON.stringify(badOrder.errors || {}));

// ── 6. REST 层透传与 400（仅在 run_all 传入 DEVBOARD_BASE 时执行） ──
const base = process.env.DEVBOARD_BASE;
if (base) {
  const get = async (url) => {
    const res = await fetch(`${base}${url}`);
    let body = null;
    try { body = await res.json(); } catch { /* ignore */ }
    return { status: res.status, body };
  };
  const r1 = await get(`/requirements?project_id=${pid}&sort_by=id&sort_order=asc&kind=requirement`);
  ok('REST 需求按编号升序', r1.status === 200 && ids(r1.body?.data) === 'R-SORT-A,R-SORT-B,R-SORT-C', `${r1.status} ${ids(r1.body?.data)}`);
  const r2 = await get(`/docs?project_id=${pid}&q=SortDoc`);
  ok('REST 文档默认按更新时间倒序', r2.status === 200 && ids(r2.body?.data) === `${dB.data.id},${dA.data.id}`, `${r2.status} ${ids(r2.body?.data)}`);
  const r3 = await get(`/requirements?project_id=${pid}&sort_by=bogus`);
  ok('REST 非法 sort_by 返回 400', r3.status === 400 && r3.body?.errors?.[0]?.field === 'sort_by', `${r3.status} ${JSON.stringify(r3.body?.errors || {})}`);
  const r4 = await get(`/docs?project_id=${pid}&sort_order=sideways`);
  ok('REST 非法 sort_order 返回 400', r4.status === 400 && r4.body?.errors?.[0]?.field === 'sort_order', `${r4.status} ${JSON.stringify(r4.body?.errors || {})}`);
} else {
  console.log('  SKIP REST 透传检查（未传 DEVBOARD_BASE）');
}

console.log(`\n排序回归: PASS ${pass} / FAIL ${fail}`);
// 不直接 process.exit：fetch(undici) 的 keep-alive 句柄未关闭时强退，Windows 下会触发 libuv 断言
// （Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)）；设 exitCode 让事件循环自然退出。
process.exitCode = fail === 0 ? 0 : 1;
