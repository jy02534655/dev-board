// progressReport.js — 项目进度报表（按阶段汇总）+ 进度报告 Markdown 导出（从 managers.js 抽出）
import { pAll, now } from './db.js';
import { requireEntry, parseJson } from './shared.js';
import { getRequirementSummary } from './requirementStats.js';
import { getFlakyStats } from './testRunStats.js';

// ─── 项目进度报表：按阶段汇总计划完成度 + 总体（传统项目管理口径） ───
// 里程碑/阶段门：阶段作为里程碑，状态 未启动/进行中/已完成
// 加权完成度：按计划优先级权重（P0=3,P1=2,P2=1,P3=0.5）算，比简单 done/total 更真实
// 时间线：阶段创建时间 + 阶段内计划时间跨度，供前端甘特式展示
export const PRIORITY_WEIGHT = { P0: 3, P1: 2, P2: 1, P3: 0.5 };
export function planWeight(p) {
  return PRIORITY_WEIGHT[p.priority] ?? 1;
}
export function milestoneStatus(stat) {
  if (!stat.total) return 'not_started';
  if (stat.done >= stat.total) return 'done';
  return 'in_progress';
}

export function getProjectProgressReport(projectId) {
  const { entry, errors } = requireEntry(projectId);
  if (errors) return { errors };
  const stages = pAll(entry, 'SELECT id, name, description, sort, created_at FROM stage ORDER BY sort ASC, created_at ASC, id ASC');
  const plans = pAll(entry,
    `SELECT id, stage_id, status, priority, title, created_at FROM plan WHERE status <> 'archived'`);
  const archivedPlans = pAll(entry, "SELECT COUNT(*) c FROM plan WHERE status = 'archived'")[0]?.c || 0;
  const planById = {};
  for (const p of plans) planById[p.id] = p;
  const planByStage = {};
  const totalPlans = plans.length;
  let donePlans = 0;
  let totalWeight = 0;
  let doneWeight = 0;
  // 状态分布 + 优先级分布
  const statusDist = { planning: 0, in_progress: 0, done: 0 };
  const priorityDist = { P0: 0, P1: 0, P2: 0, P3: 0, '': 0 };
  for (const p of plans) {
    const w = planWeight(p);
    totalWeight += w;
    if (p.status === 'done') { donePlans += 1; doneWeight += w; }
    if (statusDist[p.status] !== undefined) statusDist[p.status] += 1;
    const pr = p.priority || '';
    if (priorityDist[pr] !== undefined) priorityDist[pr] += 1;
    else priorityDist[''] += 1;
    const key = p.stage_id || '';
    if (!planByStage[key]) planByStage[key] = { total: 0, done: 0, weight: 0, done_weight: 0, min_at: null, max_at: null };
    const st = planByStage[key];
    st.total += 1;
    st.weight += w;
    if (p.status === 'done') { st.done += 1; st.done_weight += w; }
    const at = p.created_at || '';
    if (at) {
      if (!st.min_at || at < st.min_at) st.min_at = at;
      if (!st.max_at || at > st.max_at) st.max_at = at;
    }
  }
  // 测试通过率（直接从 test_run 表统计，修复之前 .get 三元表达式导致永远返回空数组的 bug）
  const testStats = pAll(entry,
    `SELECT
       COUNT(*) AS total,
       SUM(CASE WHEN status = 'passed' THEN 1 ELSE 0 END) AS passed,
       SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed
     FROM test_run`);
  const testTotal = testStats[0]?.total || 0;
  const testPassed = testStats[0]?.passed || 0;
  const testFailed = testStats[0]?.failed || 0;
  // Bug 统计
  const bugCounts = pAll(entry,
    `SELECT
       SUM(CASE WHEN status IN ('open','in_progress') THEN 1 ELSE 0 END) AS open_count,
       SUM(CASE WHEN status = 'fixed' THEN 1 ELSE 0 END) AS fixed_count,
       SUM(CASE WHEN status = 'verified' THEN 1 ELSE 0 END) AS verified_count,
       SUM(CASE WHEN severity = 'critical' AND status NOT IN ('closed','wont_fix','duplicate') THEN 1 ELSE 0 END) AS critical_open
     FROM bug`);
  const openBugs = bugCounts[0]?.open_count || 0;
  const fixedBugs = bugCounts[0]?.fixed_count || 0;
  const criticalOpen = bugCounts[0]?.critical_open || 0;
  // 需求覆盖度：需求经 plan_ids 关联计划，全部关联计划 done 视为已实现（不要求归入阶段）
  const reqs = pAll(entry, "SELECT id, plan_ids FROM requirement WHERE kind = 'requirement' AND archived = 0");
  const totalReqs = reqs.length;
  let doneReqs = 0;
  const reqByStage = {};
  for (const r of reqs) {
    const pids = parseJson(r.plan_ids, []);
    if (!Array.isArray(pids) || !pids.length) continue;
    // 需求已实现不依赖阶段归属：只要关联计划全部 done 即视为已实现
    const allDone = pids.every((pid) => planById[pid]?.status === 'done');
    if (allDone) doneReqs += 1;
    // 阶段内统计：仅在归入阶段时计数
    let stageKey = '';
    for (const pid of pids) { if (planById[pid]?.stage_id) { stageKey = planById[pid].stage_id; break; } }
    if (stageKey) {
      if (!reqByStage[stageKey]) reqByStage[stageKey] = { total: 0, done: 0 };
      reqByStage[stageKey].total += 1;
      if (allDone) reqByStage[stageKey].done += 1;
    }
  }
  const stageRows = stages.map((s) => {
    const stat = planByStage[s.id] || { total: 0, done: 0, weight: 0, done_weight: 0, min_at: null, max_at: null };
    const rstat = reqByStage[s.id] || { total: 0, done: 0 };
    const percent = stat.total ? Math.round((stat.done / stat.total) * 100) : 0;
    const weightedPercent = stat.weight ? Math.round((stat.done_weight / stat.weight) * 100) : 0;
    return {
      ...s,
      plan_total: stat.total,
      plan_done: stat.done,
      requirement_total: rstat.total,
      requirement_done: rstat.done,
      percent,
      weighted_percent: weightedPercent,
      milestone: milestoneStatus(stat),
      start_at: stat.min_at || s.created_at || '',
      end_at: stat.max_at || '',
    };
  });
  const unassignedStat = planByStage[''] || { total: 0, done: 0, weight: 0, done_weight: 0 };
  const unassignedReq = { total: 0, done: 0 };
  for (const r of reqs) {
    const pids = parseJson(r.plan_ids, []);
    if (!Array.isArray(pids) || !pids.length) continue;
    const linked = pids.some((pid) => planById[pid]);
    if (!linked) continue;
    unassignedReq.total += 1;
    if (pids.every((pid) => planById[pid]?.status === 'done')) unassignedReq.done += 1;
  }
  const overallPercent = totalPlans ? Math.round((donePlans / totalPlans) * 100) : 0;
  const overallWeighted = totalWeight ? Math.round((doneWeight / totalWeight) * 100) : 0;
  const testPassRate = testTotal ? Math.round((testPassed / testTotal) * 100) : 0;
  return {
    data: {
      stages: stageRows,
      unassigned: {
        ...unassignedStat,
        requirement_total: unassignedReq.total,
        requirement_done: unassignedReq.done,
        percent: unassignedStat.total ? Math.round((unassignedStat.done / unassignedStat.total) * 100) : 0,
        weighted_percent: unassignedStat.weight ? Math.round((unassignedStat.done_weight / unassignedStat.weight) * 100) : 0,
      },
      total_plans: totalPlans,
      archived_plans: archivedPlans,
      done_plans: donePlans,
      overall_percent: overallPercent,
      overall_weighted_percent: overallWeighted,
      status_dist: statusDist,
      priority_dist: priorityDist,
      test_total: testTotal,
      test_passed: testPassed,
      test_failed: testFailed,
      test_pass_rate: testPassRate,
      total_reqs: totalReqs,
      done_reqs: doneReqs,
      open_bugs: openBugs,
      fixed_bugs: fixedBugs,
      critical_open: criticalOpen,
    },
  };
}

// 进度报告导出：把 getProjectProgressReport 的结果拼成一份 Markdown（含阶段进度 / 状态分布 / 需求闭环缺口 / flaky）
export function exportProgressReportMarkdown(projectId) {
  const { entry, errors } = requireEntry(projectId);
  if (errors) return { errors };
  const rep = getProjectProgressReport(projectId);
  if (rep.errors) return rep;
  const d = rep.data;
  const sum = getRequirementSummary({ projectId }).data || {};
  const flaky = (getFlakyStats({ projectId, limit: 20 }).data?.list || []).slice(0, 10);
  const at = now();
  const L = [];
  L.push(`# 项目进度报告 · ${entry.project.name}`, '', `> 生成时间：${at}`, '');
  L.push('## 总览', '', '| 指标 | 数值 |', '| --- | --- |');
  L.push(`| 计划总数（不含归档） | ${d.total_plans} |`);
  L.push(`| 已完成计划 | ${d.done_plans}（完成度 ${d.overall_percent}%，加权 ${d.overall_weighted_percent}%） |`);
  L.push(`| 需求已实现 / 总数 | ${d.done_reqs} / ${d.total_reqs} |`);
  L.push(`| 测试记录 通过 / 总数 | ${d.test_passed} / ${d.test_total}（通过率 ${d.test_pass_rate}%） |`);
  L.push(`| Bug 未关闭 / 已修复 / 严重未关闭 | ${d.open_bugs} / ${d.fixed_bugs} / ${d.critical_open} |`);
  L.push('');
  L.push('## 阶段进度', '', '| 阶段 | 计划完成 / 总数 | 完成度 | 加权完成度 | 需求完成 / 总数 |', '| --- | --- | --- | --- | --- |');
  for (const st of d.stages || []) {
    L.push(`| ${String(st.name || '').replace(/\|/g, '\|')} | ${st.plan_done} / ${st.plan_total} | ${st.percent}% | ${st.weighted_percent}% | ${st.requirement_done || 0} / ${st.requirement_total || 0} |`);
  }
  const u = d.unassigned || {};
  L.push(`| 未分阶段 | ${u.done || 0} / ${u.total || 0} | ${u.percent || 0}% | ${u.weighted_percent || 0}% | ${u.requirement_done || 0} / ${u.requirement_total || 0} |`);
  L.push('');
  L.push('## 计划状态分布', '');
  L.push(`- 规划中：${d.status_dist?.planning || 0}`, `- 进行中：${d.status_dist?.in_progress || 0}`, `- 已完成：${d.status_dist?.done || 0}`);
  L.push(`- 优先级：P0 ${d.priority_dist?.P0 || 0} / P1 ${d.priority_dist?.P1 || 0} / P2 ${d.priority_dist?.P2 || 0} / P3 ${d.priority_dist?.P3 || 0}`, '');
  L.push('## 需求闭环缺口', '');
  const gaps = sum.gaps || {};
  const gapLabels = { no_plan: '未承接（没有计划）', no_test_case: '缺计划验收用例', no_test_record: '缺测试记录', no_pass: '测试未通过', no_acceptance: '缺验收编号', done_without_pass: '完成但未通过测试', no_test_group: '缺用例组' };
  const gapEntries = Object.entries(gaps).filter(([, n]) => n > 0);
  if (!gapEntries.length) L.push('- 无');
  else for (const [k, n] of gapEntries) L.push(`- ${gapLabels[k] || k}：${n}`);
  L.push('');
  L.push('## 最不稳定的测试脚本（近 20 条记录）', '');
  if (!flaky.length) L.push('- 无（没有既通过又失败的脚本）');
  else {
    L.push('| 脚本 | 通过 / 失败 | 状态翻转次数 | 最近状态 |', '| --- | --- | --- | --- |');
    for (const f of flaky) L.push(`| ${String(f.script_name || f.script_id).replace(/\|/g, '\|')} | ${f.passed} / ${f.failed} | ${f.transitions} | ${f.last_status} |`);
  }
  L.push('');
  const day = at.slice(0, 10);
  return { data: { filename: `进度报告-${entry.project.name}-${day}.md`, markdown: L.join('\n') } };
}
