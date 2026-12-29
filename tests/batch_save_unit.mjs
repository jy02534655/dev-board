// tests/batch_save_unit.mjs — 批量保存接口单元（计划 / Bug：带 id 更新、不带 id 创建、逐条独立成败）
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

// 单独运行时自建隔离数据目录，避免写真实注册库
const ownsDataDir = !process.env.DEVBOARD_DATA_DIR;
const dataDir = ownsDataDir ? fs.mkdtempSync(path.join(os.tmpdir(), 'db-batch-data-')) : '';
if (dataDir) process.env.DEVBOARD_DATA_DIR = dataDir;

const m = await import('../server/src/core/managers.js');
const lw = await import('../server/src/core/libraryWrite.js');
const { batchSavePlans, batchSaveBugs } = await import('../server/src/core/batch.js');

const fails = [];
const ok = (name, cond, extra = '') => {
  if (cond) console.log(`  PASS ${name}`);
  else { fails.push(name); console.error(`  FAIL ${name} ${extra}`); }
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'db-batch-'));
const proj = m.createProject({ name: '批量保存回归', path: tmp });
if (proj.errors) { console.error('建项目失败', proj.errors); process.exit(1); }
const pid = proj.data.id;
const cleanup = () => {
  try { m.deleteProject(pid); } catch { /* ignore */ }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
  if (dataDir) { try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ } }
};
process.on('exit', cleanup);

// 需求（走资料库写入，plan 创建要求先有需求）
const r1 = await lw.createRequirement({ project_id: pid, id: 'BR-1', kind: 'requirement', title: '批量需求1', status: '有效', basis: '批量保存单测' });
const r2 = await lw.createRequirement({ project_id: pid, id: 'BR-2', kind: 'requirement', title: '批量需求2', status: '有效', basis: '批量保存单测' });
if (r1.errors || r2.errors) { console.error('建需求失败', r1.errors || r2.errors); process.exit(1); }

// 1. 批量创建计划：2 条合法 + 1 条缺需求 → created=2 failed=1，逐条有结果
const c1 = await batchSavePlans({
  projectId: pid,
  items: [
    { title: '批量计划A', requirement_ids: ['BR-1'], config: { test_cases: [{ id: 'TC1', title: '用例1' }] } },
    { title: '批量计划B', requirement_ids: ['BR-2'], config: { test_cases: ['TC-B'] } },
    { title: '缺需求的计划' },
  ],
});
ok('批量创建计划：总体成功返回', !c1.errors && c1.data?.total === 3, JSON.stringify(c1.errors || {}));
ok('批量创建计划：2 成功 1 失败', c1.data?.created === 2 && c1.data?.failed === 1, JSON.stringify(c1.data && { c: c1.data.created, f: c1.data.failed }));
ok('批量创建计划：失败项带 index 与字段级错误', c1.data?.results?.[2]?.ok === false && c1.data.results[2].errors?.[0]?.field === 'requirement_ids', JSON.stringify(c1.data?.results?.[2]));
const planA = c1.data.results[0].id;
const planB = c1.data.results[1].id;
ok('批量创建计划：成功项返回 id 且 action=created', !!planA && !!planB && c1.data.results[0].action === 'created');

// 关联需求写回（linkPlanRequirements）生效：计划详情带 requirement_ids
const planADetail = m.getPlan(planA, pid);
ok('批量创建计划：需求关联已写回', (planADetail.data?.requirement_ids || []).includes('BR-1'), JSON.stringify(planADetail.data?.requirement_ids));

// 2. 批量更新计划：带 id 走更新；不存在 id 报失败
const u1 = await batchSavePlans({
  projectId: pid,
  items: [
    { id: planA, title: '批量计划A改', status: 'in_progress' },
    { id: 'plan_no_such_id', title: '不存在的计划' },
  ],
});
ok('批量更新计划：1 成功 1 失败', u1.data?.updated === 1 && u1.data?.failed === 1, JSON.stringify(u1.data && { u: u1.data.updated, f: u1.data.failed }));
ok('批量更新计划：标题与状态已生效', m.getPlan(planA, pid).data?.title === '批量计划A改' && m.getPlan(planA, pid).data?.status === 'in_progress');

// 3. 批量更新计划：带 requirement_ids 重置需求关联
const u2 = await batchSavePlans({ projectId: pid, items: [{ id: planB, requirement_ids: ['BR-1'] }] });
ok('批量更新计划：requirement_ids 重置关联', u2.data?.updated === 1 && (m.getPlan(planB, pid).data?.requirement_ids || []).join(',') === 'BR-1', JSON.stringify(u2.data || u2.errors));

// 4. 批量创建 Bug：1 合法 + 1 缺 title
const b1 = batchSaveBugs({
  projectId: pid,
  items: [
    { title: '批量Bug1', severity: 'normal', description: '描述' },
    { description: '没标题' },
  ],
});
ok('批量创建 Bug：1 成功 1 失败', b1.data?.created === 1 && b1.data?.failed === 1, JSON.stringify(b1.errors || b1.data));
const bugId = b1.data.results[0].id;
ok('批量创建 Bug：失败项带字段级错误', b1.data.results[1].ok === false && b1.data.results[1].errors?.[0]?.field === 'title', JSON.stringify(b1.data.results[1]));

// 5. 批量更新 Bug
const b2 = batchSaveBugs({ projectId: pid, items: [{ id: bugId, status: 'in_progress', severity: 'critical' }, { id: 'bug_no_such' }] });
ok('批量更新 Bug：1 成功 1 失败', b2.data?.updated === 1 && b2.data?.failed === 1, JSON.stringify(b2.data && { u: b2.data.updated, f: b2.data.failed }));
const bugRow = m.getBug(bugId, pid).data;
ok('批量更新 Bug：状态/严重度已生效', bugRow?.status === 'in_progress' && bugRow?.severity === 'critical');

// 6. 入参守卫
ok('缺 project_id 报错', !!batchSaveBugs({ projectId: '', items: [{ title: 'x' }] }).errors);
ok('空 items 报错', !!batchSaveBugs({ projectId: pid, items: [] }).errors);
ok('超 100 条报错', !!batchSaveBugs({ projectId: pid, items: Array.from({ length: 101 }, () => ({ title: 'x' })) }).errors);
ok('超 100 条报错（计划）', !!(await batchSavePlans({ projectId: pid, items: Array.from({ length: 101 }, () => ({ title: 'x' })) })).errors);

if (fails.length) { console.error(`FAILED: ${fails.length} 项`); process.exit(1); }
console.log('batch save unit ALL PASS');
