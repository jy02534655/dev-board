// graph.js — 关系图数据：阶段 / 需求 ↔ 计划 ↔ Bug ↔ 脚本（节点 + 边），供「关系图」页可视化
// 口径与闭环一致：需求→计划取 requirement.plan_ids（唯一权威），计划→Bug 取 bug.plan_id，
// 脚本→计划/Bug 取 link 表（source_type = plan | bug）；需求→Bug 取 requirement.bug_ids。
// 阶段（进度报表的「分类」）→计划取 plan.stage_id（唯一权威）；阶段节点的计划数 / 需求覆盖 / 完成度
// 直接取 getProjectProgressReport 的结果，保证图上徽标与进度报表逐字一致。
// 需求归入哪个阶段同样是派生值（口径同报表：第一个带阶段的关联计划），只作为 requirement.stage_ref 携带，不画成边。
import { pAll } from './db.js';
import { parseJson, requireEntry } from './shared.js';
import { requirementClosureCte } from './requirementStats.js';
import { getProjectProgressReport } from './progressReport.js';

const uniq = (arr) => [...new Set(arr)];

export function getRelationGraph(projectId) {
  const { entry, errors } = requireEntry(projectId);
  if (errors) return { errors };

  const cte = requirementClosureCte(entry);
  const reqRows = pAll(entry,
    `${cte.sql} SELECT key, id, title, plan_ids, bug_ids, _derived_status AS derived_status FROM req_closed
     WHERE kind = 'requirement' AND archived = 0`,
    cte.params);
  const plans = pAll(entry, "SELECT id, title, status, priority, stage_id FROM plan WHERE status <> 'archived'");
  const bugs = pAll(entry, "SELECT id, title, status, severity, plan_id FROM bug WHERE archived = 0");
  const links = pAll(entry, 'SELECT source_type, source_id, script_id FROM link');
  const runAgg = pAll(entry,
    `SELECT plan_id, COUNT(*) AS total, SUM(CASE WHEN status = 'passed' THEN 1 ELSE 0 END) AS passed
     FROM test_run WHERE plan_id IS NOT NULL GROUP BY plan_id`);
  const runByPlan = new Map(runAgg.map((r) => [r.plan_id, r]));

  // 只把「有链接的脚本」画进图里，避免没挂任何计划/Bug 的脚本把图撑满
  const linkedScriptIds = uniq(links.map((l) => l.script_id));
  const scriptRows = linkedScriptIds.length
    ? pAll(entry, `SELECT id, name, type FROM script WHERE id IN (${linkedScriptIds.map(() => '?').join(',')})`, linkedScriptIds)
    : [];

  const planIds = new Set(plans.map((p) => p.id));
  const bugIds = new Set(bugs.map((b) => b.id));
  const scriptIds = new Set(scriptRows.map((s) => s.id));

  // 阶段（分类）：指标直接复用进度报表，避免两套口径
  const report = getProjectProgressReport(projectId);
  const stageRows = report?.errors ? [] : (report?.data?.stages || []);
  const stageIds = new Set(stageRows.map((s) => s.id));
  const stageOfPlan = new Map(plans.map((p) => [p.id, p.stage_id || '']));

  const nodes = [];
  for (const s of stageRows) {
    nodes.push({
      id: `stage:${s.id}`, kind: 'stage', ref: s.id, code: '', label: s.name || s.id,
      status: s.milestone || 'not_started', percent: Number(s.percent) || 0,
      plan_total: Number(s.plan_total) || 0, plan_done: Number(s.plan_done) || 0,
      requirement_total: Number(s.requirement_total) || 0, requirement_done: Number(s.requirement_done) || 0,
    });
  }
  for (const r of reqRows) {
    const node = { id: `req:${r.key}`, kind: 'requirement', ref: r.key, code: r.id || r.key, label: r.title || r.id || r.key, status: r.derived_status || '' };
    // 所属阶段（派生，口径同报表）：第一个挂了阶段的关联计划
    for (const pid of parseJson(r.plan_ids, [])) {
      const sid = stageOfPlan.get(pid);
      if (sid && stageIds.has(sid)) { node.stage_ref = sid; break; }
    }
    nodes.push(node);
  }
  for (const p of plans) {
    const run = runByPlan.get(p.id);
    const testState = !run ? 'none' : (Number(run.passed) > 0 ? 'passed' : 'failed');
    nodes.push({ id: `plan:${p.id}`, kind: 'plan', ref: p.id, code: p.id, label: p.title || p.id, status: p.status || '', priority: p.priority || '', test_state: testState });
  }
  for (const b of bugs) {
    nodes.push({ id: `bug:${b.id}`, kind: 'bug', ref: b.id, code: b.id, label: b.title || b.id, status: b.status || '', severity: b.severity || '' });
  }
  for (const s of scriptRows) {
    nodes.push({ id: `script:${s.id}`, kind: 'script', ref: s.id, code: s.id, label: s.name || s.id, status: s.type || '' });
  }

  const edges = [];
  const seen = new Set();
  const addEdge = (from, to, kind) => {
    const key = `${from}->${to}#${kind}`;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ from, to, kind });
  };
  for (const r of reqRows) {
    for (const pid of parseJson(r.plan_ids, [])) {
      if (planIds.has(pid)) addEdge(`req:${r.key}`, `plan:${pid}`, 'requirement_plan');
    }
    for (const bid of parseJson(r.bug_ids, [])) {
      if (bugIds.has(bid)) addEdge(`req:${r.key}`, `bug:${bid}`, 'requirement_bug');
    }
  }
  for (const p of plans) {
    if (p.stage_id && stageIds.has(p.stage_id)) addEdge(`stage:${p.stage_id}`, `plan:${p.id}`, 'stage_plan');
  }
  for (const b of bugs) {
    if (b.plan_id && planIds.has(b.plan_id)) addEdge(`plan:${b.plan_id}`, `bug:${b.id}`, 'plan_bug');
  }
  for (const l of links) {
    if (!scriptIds.has(l.script_id)) continue;
    if (l.source_type === 'plan' && planIds.has(l.source_id)) addEdge(`plan:${l.source_id}`, `script:${l.script_id}`, 'script_link');
    else if (l.source_type === 'bug' && bugIds.has(l.source_id)) addEdge(`bug:${l.source_id}`, `script:${l.script_id}`, 'script_link');
  }

  const count = (kind) => nodes.filter((n) => n.kind === kind).length;
  return {
    data: {
      nodes,
      edges,
      stats: {
        stages: count('stage'),
        requirements: count('requirement'),
        plans: count('plan'),
        bugs: count('bug'),
        scripts: count('script'),
        edges: edges.length,
      },
    },
  };
}
