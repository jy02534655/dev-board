// tests/graph_unit.mjs — 关系图数据单元（需求 ↔ 计划 ↔ Bug ↔ 脚本：节点 / 边 / 统计）
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const ownsDataDir = !process.env.DEVBOARD_DATA_DIR;
const dataDir = ownsDataDir ? fs.mkdtempSync(path.join(os.tmpdir(), 'db-graph-data-')) : '';
if (dataDir) process.env.DEVBOARD_DATA_DIR = dataDir;

const m = await import('../server/src/core/managers.js');
const lw = await import('../server/src/core/libraryWrite.js');
const { linkPlanRequirements } = await import('../server/src/core/closure.js');
const { getRelationGraph } = await import('../server/src/core/graph.js');

const fails = [];
const ok = (name, cond, extra = '') => {
  if (cond) console.log(`  PASS ${name}`);
  else { fails.push(name); console.error(`  FAIL ${name} ${extra}`); }
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'db-graph-'));
const proj = m.createProject({ name: '关系图回归', path: tmp });
if (proj.errors) { console.error('建项目失败', proj.errors); process.exit(1); }
const pid = proj.data.id;
const cleanup = () => {
  try { m.deleteProject(pid); } catch { /* ignore */ }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
  if (dataDir) { try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ } }
};
process.on('exit', cleanup);

// 空项目：返回空图而不是报错
const empty = getRelationGraph(pid);
ok('空项目返回空节点/空边', !empty.errors && empty.data.nodes.length === 0 && empty.data.edges.length === 0, JSON.stringify(empty.errors || {}));

// 造数据：需求 → 计划 → Bug；计划 → 脚本；需求 → Bug（bug_ids）
const r = await lw.createRequirement({ project_id: pid, id: 'G-REQ-1', kind: 'requirement', title: '关系图需求', status: '有效', basis: '关系图单测' });
if (r.errors) { console.error('建需求失败', r.errors); process.exit(1); }
const plan = m.createPlan({ project_id: pid, title: '关系图计划', requirement_ids: ['G-REQ-1'], config: { test_cases: ['TC-G1'] } });
if (plan.errors) { console.error('建计划失败', plan.errors); process.exit(1); }
const planId = plan.data.id;
await linkPlanRequirements({ planId, requirementIds: ['G-REQ-1'], projectId: pid });
const bug = m.createBug({ project_id: pid, title: '关系图Bug', plan_id: planId, severity: 'normal' });
const bugId = bug.data.id;
const script = m.createScript({ project_id: pid, name: '关系图脚本', type: 'unit', command: 'echo hi' });
const scriptId = script.data.id;
m.createLink({ project_id: pid, source_type: 'plan', source_id: planId, script_id: scriptId, relation_type: 'regression' });
const g = getRelationGraph(pid);
ok('返回图数据成功', !g.errors && Array.isArray(g.data.nodes) && Array.isArray(g.data.edges), JSON.stringify(g.errors || {}));
const ids = new Set(g.data.nodes.map((n) => n.id));
ok('包含需求/计划/Bug/脚本四类节点', ids.has('req:G-REQ-1') && ids.has(`plan:${planId}`) && ids.has(`bug:${bugId}`) && ids.has(`script:${scriptId}`), [...ids].join(','));
const reqNode = g.data.nodes.find((n) => n.id === 'req:G-REQ-1');
ok('需求节点带派生状态', reqNode?.status === 'planned' || reqNode?.status === 'in_progress' || !!reqNode?.status, reqNode?.status);
const planNode = g.data.nodes.find((n) => n.id === `plan:${planId}`);
ok('计划节点带测试状态', planNode?.test_state === 'none', planNode?.test_state);
const hasEdge = (from, to, kind) => g.data.edges.some((e) => e.from === from && e.to === to && (!kind || e.kind === kind));
ok('需求→计划 边存在', hasEdge('req:G-REQ-1', `plan:${planId}`, 'requirement_plan'));
ok('计划→Bug 边存在', hasEdge(`plan:${planId}`, `bug:${bugId}`, 'plan_bug'));
ok('计划→脚本 边存在（link 表）', hasEdge(`plan:${planId}`, `script:${scriptId}`, 'script_link'));
ok('统计数字与节点/边一致', g.data.stats.requirements === 1 && g.data.stats.plans === 1 && g.data.stats.bugs === 1 && g.data.stats.scripts === 1 && g.data.stats.edges === g.data.edges.length, JSON.stringify(g.data.stats));
ok('无重复边', new Set(g.data.edges.map((e) => `${e.from}->${e.to}#${e.kind}`)).size === g.data.edges.length);

// 阶段（进度报表里的「分类」）：plan.stage_id → stage_plan 边 + 阶段节点指标
const stg = m.createStage({ project_id: pid, name: '阶段甲', sort: 1 });
if (stg.errors) { console.error('建阶段失败', stg.errors); process.exit(1); }
const stageId = stg.data.id;
const up = m.updatePlan(planId, { project_id: pid, stage_id: stageId });
ok('计划归入阶段', !up.errors, JSON.stringify(up.errors || {}));
const gs = getRelationGraph(pid);
const sn = gs.data.nodes.find((n) => n.id === `stage:${stageId}`);
ok('阶段节点存在', sn && sn.kind === 'stage' && sn.label === '阶段甲', JSON.stringify(sn));
ok('阶段节点带计划进度（1 个计划 / 0 完成 / 进行中）', sn.plan_total === 1 && sn.plan_done === 0 && sn.percent === 0 && sn.status === 'in_progress', JSON.stringify(sn));
ok('阶段→计划 边存在（plan.stage_id）', gs.data.edges.some((e) => e.from === `stage:${stageId}` && e.to === `plan:${planId}` && e.kind === 'stage_plan'));
const reqNode2 = gs.data.nodes.find((n) => n.id === 'req:G-REQ-1');
ok('需求节点带所属阶段（派生，口径同报表）', reqNode2?.stage_ref === stageId, reqNode2?.stage_ref);
ok('阶段统计与节点一致', gs.data.stats.stages === 1 && gs.data.stats.requirements === 1, JSON.stringify(gs.data.stats));
const { getProjectProgressReport } = await import('../server/src/core/progressReport.js');
const repStage = getProjectProgressReport(pid).data.stages.find((s) => s.id === stageId);
ok('阶段指标与进度报表逐项一致',
  repStage && repStage.plan_total === sn.plan_total && repStage.plan_done === sn.plan_done
  && repStage.requirement_total === sn.requirement_total && repStage.requirement_done === sn.requirement_done
  && repStage.percent === sn.percent && repStage.milestone === sn.status,
  JSON.stringify({ repStage, sn }));

// 归档 Bug 不进图
m.setBugArchived(bugId, true, pid);
const g2 = getRelationGraph(pid);
ok('归档 Bug 不进图', !g2.data.nodes.some((n) => n.id === `bug:${bugId}`), JSON.stringify(g2.data.nodes.map((n) => n.id)));

// 项目不存在 → 字段级错误
const bad = getRelationGraph('proj_not_exist');
ok('项目不存在返回字段级错误', !!bad.errors && bad.errors[0].field === 'project_id', JSON.stringify(bad.errors || {}));

if (fails.length) { console.error(`FAILED: ${fails.length} 项`); process.exit(1); }
console.log('graph unit ALL PASS');
