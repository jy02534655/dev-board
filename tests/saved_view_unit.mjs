// tests/saved_view_unit.mjs — 保存的筛选视图单元（saved_view 表：按项目 + 页面隔离的 CRUD + 校验）
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const ownsDataDir = !process.env.DEVBOARD_DATA_DIR;
const dataDir = ownsDataDir ? fs.mkdtempSync(path.join(os.tmpdir(), 'db-sv-data-')) : '';
if (dataDir) process.env.DEVBOARD_DATA_DIR = dataDir;

const m = await import('../server/src/core/managers.js');
const { listSavedViews, createSavedView, deleteSavedView } = await import('../server/src/core/savedViews.js');

const fails = [];
const ok = (name, cond, extra = '') => {
  if (cond) console.log(`  PASS ${name}`);
  else { fails.push(name); console.error(`  FAIL ${name} ${extra}`); }
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'db-sv-'));
const proj = m.createProject({ name: '筛选视图回归', path: tmp });
if (proj.errors) { console.error('建项目失败', proj.errors); process.exit(1); }
const pid = proj.data.id;
const cleanup = () => {
  try { m.deleteProject(pid); } catch { /* ignore */ }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
  if (dataDir) { try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ } }
};
process.on('exit', cleanup);

// 1. 空列表
const empty = listSavedViews({ projectId: pid, page: 'plans' });
ok('空列表返回 []', !empty.errors && Array.isArray(empty.data) && empty.data.length === 0, JSON.stringify(empty.errors || {}));

// 2. 创建 → 列表按页面过滤；query 反序列化为对象
const c1 = createSavedView({ projectId: pid, page: 'plans', name: 'P0 未完成', query: { priority: 'P0', status: 'in_progress', gap: 'no_test_case' } });
ok('创建视图成功', !c1.errors && !!c1.data?.id, JSON.stringify(c1.errors || {}));
ok('query 存为对象', c1.data?.query?.priority === 'P0' && c1.data?.query?.gap === 'no_test_case', JSON.stringify(c1.data?.query));
const c2 = createSavedView({ projectId: pid, page: 'bugs', name: '我的重点', query: { focusOnly: 'true' } });
ok('第二个页面视图创建成功', !c2.errors && !!c2.data?.id);
const plansList = listSavedViews({ projectId: pid, page: 'plans' });
ok('按 page 过滤', plansList.data.length === 1 && plansList.data[0].name === 'P0 未完成', JSON.stringify(plansList.data.map((x) => x.name)));
const allList = listSavedViews({ projectId: pid });
ok('不传 page 返回全部', allList.data.length === 2, String(allList.data.length));

// 3. 同页面重名被拒绝；不同页面同名允许
const dup = createSavedView({ projectId: pid, page: 'plans', name: 'P0 未完成', query: {} });
ok('同页面重名被拒绝', !!dup.errors && dup.errors[0].field === 'name', JSON.stringify(dup.errors || {}));
const sameNameOtherPage = createSavedView({ projectId: pid, page: 'requirements', name: 'P0 未完成', query: {} });
ok('不同页面允许同名', !sameNameOtherPage.errors, JSON.stringify(sameNameOtherPage.errors || {}));

// 4. 入参校验
ok('缺 name 报错', createSavedView({ projectId: pid, page: 'plans', name: '   ', query: {} }).errors?.[0]?.field === 'name');
ok('非法 page 报错', createSavedView({ projectId: pid, page: 'Bad Page!', name: 'x', query: {} }).errors?.[0]?.field === 'page');
ok('query 非对象报错', createSavedView({ projectId: pid, page: 'plans', name: 'x', query: [1, 2] }).errors?.[0]?.field === 'query');
ok('项目不存在报错', createSavedView({ projectId: 'proj_nope', page: 'plans', name: 'x', query: {} }).errors?.[0]?.field === 'project_id');

// 5. 删除
const del = deleteSavedView(c1.data.id, pid);
ok('删除视图成功', !del.errors && del.data?.deleted === true, JSON.stringify(del.errors || {}));
ok('删除后列表少一条', listSavedViews({ projectId: pid, page: 'plans' }).data.length === 0);
ok('删除不存在的视图报错', deleteSavedView('sv_nope', pid).errors?.[0]?.field === 'id');

// 6. 跨项目隔离：另建项目看不到本项目的视图
const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'db-sv2-'));
const proj2 = m.createProject({ name: '筛选视图回归2', path: tmp2 });
const list2 = listSavedViews({ projectId: proj2.data.id, page: 'bugs' });
ok('项目间视图隔离', list2.data.length === 0, String(list2.data.length));
m.deleteProject(proj2.data.id);
try { fs.rmSync(tmp2, { recursive: true, force: true }); } catch { /* ignore */ }

if (fails.length) { console.error(`FAILED: ${fails.length} 项`); process.exit(1); }
console.log('saved view unit ALL PASS');
