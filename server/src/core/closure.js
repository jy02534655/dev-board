// closure.js — 需求 → 计划 → 测试记录 闭环计算与互链写回
// 口径：
// - 需求是上游：计划必须由需求派生（创建计划时强制关联需求）。
// - 计划完成必须有测试用例 + 至少 1 条通过的测试记录（脚本执行或人工验证）。
// - 需求的「实现状态」不再以人手写的 impl_status 为准，而是由关联计划状态与测试记录派生；
//   impl_status 仅作为人工口径备注展示。
import { pAll, pGet, getProjectDb } from './db.js';
import * as lw from './libraryWrite.js';

const parseJson = (text, fallback) => {
  try {
    const v = JSON.parse(text);
    return v === null || v === undefined ? fallback : v;
  } catch {
    return fallback;
  }
};

// 需求派生状态（稳定 key，前端/接口共用；中文标签只用于直接阅读）
export const REQ_DERIVED_LABELS = {
  unplanned: '未承接',
  planned: '已排期',
  in_progress: '进行中',
  partial: '部分完成',
  pending_test: '待测试',
  test_failed: '测试未通过',
  implemented: '已实现',
  archived: '已归档',
};

export const REQ_GAP_LABELS = {
  no_plan: '没有承接计划',
  no_test_case: '计划缺验收用例',
  no_test_record: '计划没有测试记录',
  no_pass: '测试记录未通过',
  no_acceptance: '没有验收编号',
  done_without_pass: '计划已完成但未通过测试',
  no_test_group: '未绑定用例组',
};

// 计划级测试记录统计：plan_id -> { total, passed, last_at, last_status }
// planIds 可选：列表分页后只统计当前页涉及的计划，避免每次请求全表聚合 test_run
const JSON_ARRAY_EXPR = (col) => `CASE WHEN json_valid(${col}) THEN CASE WHEN json_type(${col}) = 'array' THEN ${col} ELSE '[]' END ELSE '[]' END`;

export function planTestStats(entry, planIds = null) {
  const map = {};
  const scoped = Array.isArray(planIds);
  if (scoped && !planIds.length) return map;
  const ph = scoped ? planIds.map(() => '?').join(',') : '';
  const extra = scoped ? ` AND plan_id IN (${ph})` : '';
  const params = scoped ? planIds : [];
  for (const r of pAll(entry, `SELECT plan_id, COUNT(*) total,
      COALESCE(SUM(CASE WHEN status = 'passed' THEN 1 ELSE 0 END), 0) passed,
      MAX(started_at) last_at
    FROM test_run WHERE plan_id IS NOT NULL${extra} GROUP BY plan_id`, params)) {
    map[r.plan_id] = { total: r.total, passed: r.passed, last_at: r.last_at, last_status: '' };
  }
  // 每个计划取最近一条记录的状态（用窗口函数一次取回，避免按时间全表扫两遍）
  for (const r of pAll(entry, `SELECT plan_id, status FROM (
      SELECT plan_id, status,
        ROW_NUMBER() OVER (PARTITION BY plan_id ORDER BY started_at DESC, id DESC) AS rn
      FROM test_run WHERE plan_id IS NOT NULL${extra}
    ) WHERE rn = 1`, params)) {
    if (map[r.plan_id]) map[r.plan_id].last_status = r.status;
  }
  return map;
}

// 计划 -> 需求编号反查（来自 requirement.plan_ids，单一权威在需求台账）
// planIds 可选：只反查当前页计划关联的需求
export function planRequirementMap(entry, planIds = null) {
  const map = {};
  const scoped = Array.isArray(planIds);
  if (scoped && !planIds.length) return map;
  const rows = scoped
    ? pAll(entry, `SELECT DISTINCT r.id, r.plan_ids FROM requirement r
        WHERE r.kind = 'requirement' AND r.project_id = ?
          AND EXISTS (
            SELECT 1 FROM json_each(${JSON_ARRAY_EXPR('r.plan_ids')}) j
            WHERE j.value IN (${planIds.map(() => '?').join(',')})
          )`, [entry.project.id, ...planIds])
    : pAll(entry, "SELECT id, plan_ids FROM requirement WHERE kind = 'requirement'");
  for (const r of rows) {
    for (const pid of parseJson(r.plan_ids, [])) {
      if (!pid) continue;
      if (scoped && !planIds.includes(pid)) continue;
      if (!map[pid]) map[pid] = [];
      if (!map[pid].includes(r.id)) map[pid].push(r.id);
    }
  }
  return map;
}

export function planTestCaseTotal(config) {
  const c = config && typeof config === 'object' ? config : parseJson(config, {});
  return Array.isArray(c.test_cases) ? c.test_cases.length : 0;
}

// 由关联计划状态 + 测试记录派生需求状态
export function deriveRequirementStatus({ planIds = [], planStatuses = [], testTotal = 0, testPassed = 0, lastFailed = false }) {
  if (!planIds.length) return 'unplanned';
  if (!planStatuses.length) return 'unplanned';
  // 归档计划不参与状态判断：全部归档 = 需求归档
  const active = planStatuses.filter((s) => s !== 'archived');
  if (!active.length) return 'archived';
  if (active.some((s) => s === 'in_progress')) return 'in_progress';
  if (active.every((s) => s === 'planning')) return 'planned';
  if (active.every((s) => s === 'done')) {
    // 最近一次测试失败：即使以前通过过，也按「测试未通过」暴露回归
    if (lastFailed) return 'test_failed';
    if (testPassed > 0) return 'implemented';
    if (testTotal > 0) return 'test_failed';
    return 'pending_test';
  }
  // 有已完成、也有未完成（非进行中）的计划
  return 'partial';
}

// 单条需求的闭环信息（req 可为数据库行或已 normalize 的对象）
export function requirementClosure(req, planMap, testStats) {
  const planIds = Array.isArray(req.plan_ids) ? req.plan_ids : parseJson(req.plan_ids, []);
  const plans = planIds.map((id) => planMap[id]).filter(Boolean);
  // 台账里残留、但库里已不存在的计划编号（例如计划被删掉）
  const stalePlanIds = planIds.filter((id) => !planMap[id]);
  const planStatuses = plans.map((p) => p.status);
  const testTotal = plans.reduce((sum, p) => sum + (testStats[p.id]?.total || 0), 0);
  const testPassed = plans.reduce((sum, p) => sum + (testStats[p.id]?.passed || 0), 0);
  const lastFailed = plans.some((p) => (testStats[p.id]?.last_status || '') === 'failed');
  const testGroupIds = Array.isArray(req.test_group_ids) ? req.test_group_ids : parseJson(req.test_group_ids || '[]', []);
  const testCaseTotal = plans.reduce((sum, p) => sum + planTestCaseTotal(p.config), 0);
  const acceptanceIds = Array.isArray(req.acceptance_ids) ? req.acceptance_ids : parseJson(req.acceptance_ids, []);
  // 缺口一律按「实际存在的计划」判断，避免残留编号把缺口吃掉
  const linkCount = plans.length;
  const derived = req.archived
    ? 'archived'
    : deriveRequirementStatus({ planIds, planStatuses, testTotal, testPassed, lastFailed });

  const gaps = [];
  if (!linkCount) gaps.push('no_plan');
  // 需求侧 no_test_case 与计划侧同口径：按关联计划的 plan_test_case 验收用例计数判定
  if (linkCount && testCaseTotal === 0) gaps.push('no_test_case');
  if (linkCount && testTotal === 0) gaps.push('no_test_record');
  if (testTotal > 0 && testPassed === 0) gaps.push('no_pass');
  if (!acceptanceIds.length) gaps.push('no_acceptance');
  if (derived === 'pending_test' || derived === 'test_failed') gaps.push('done_without_pass');
  // 用例组绑定是独立维度，不再占用 no_test_case
  if (linkCount && testGroupIds.length === 0) gaps.push('no_test_group');

  let nextAction = '';
  if (derived === 'archived') nextAction = '';
  else if (gaps.includes('no_plan')) nextAction = '制定计划';
  else if (gaps.includes('no_test_case')) nextAction = '补计划验收用例';
  else if (derived === 'test_failed' || gaps.includes('no_pass')) nextAction = '复测并修复';
  else if (gaps.includes('no_test_record')) nextAction = '跑测试并录入记录';
  else if (gaps.includes('no_acceptance')) nextAction = '补验收编号';

  return {
    derived_status: derived,
    derived_label: REQ_DERIVED_LABELS[derived] || derived,
    plan_count: plans.length,
    stale_plan_ids: stalePlanIds,
    plan_done_count: plans.filter((p) => p.status === 'done').length,
    plan_status_counts: planStatuses.reduce((acc, s) => { acc[s] = (acc[s] || 0) + 1; return acc; }, {}),
    test_case_total: testCaseTotal,
    test_group_total: testGroupIds.length,
    test_group_ids: testGroupIds,
    test_run_total: testTotal,
    test_passed_total: testPassed,
    acceptance_total: acceptanceIds.length,
    gaps,
    gap_labels: gaps.map((g) => REQ_GAP_LABELS[g] || g),
    next_action: nextAction,
  };
}

const escapeRegExp = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hasRelatedToken = (text, token) => new RegExp(`(^|[\\s,，、;；])${escapeRegExp(token)}($|[\\s,，、;；])`).test(String(text || ''));

export function addRelatedToken(text, token) {
  const t = String(text || '').trim();
  if (!t) return token;
  if (hasRelatedToken(t, token)) return t;
  return `${t}，${token}`;
}

export function removeRelatedToken(text, token) {
  const t = String(text || '').trim();
  if (!t) return t;
  return t
    .replace(new RegExp(`(^|[\\s,，、;；])${escapeRegExp(token)}(?=$|[\\s,，、;；])`, 'g'), (m, pre) => pre)
    .replace(/^[，,、;；\s]+|[，,、；;\s]+$/g, '')
    .replace(/([，,、;；])\s*(?=[，,、;；])/g, '');
}

// 计划 ↔ 需求互链写回：以需求台账「关联 bug/计划」列为唯一权威，改完由 Python 同步回派生表
export async function linkPlanRequirements({ planId, requirementIds = [], projectId } = {}) {
  if (!planId) return { errors: [{ field: 'plan_id', message: 'plan_id 必填' }] };
  if (!projectId) return { errors: [{ field: 'project_id', message: 'project_id 必填' }] };
  const entry = getProjectDb(projectId);
  if (!entry) return { errors: [{ field: 'project_id', message: '项目不存在' }] };
  const plan = pGet(entry, 'SELECT id, title FROM plan WHERE id = ?', [planId]);
  if (!plan) return { errors: [{ field: 'plan_id', message: '计划不存在' }] };

  const wanted = [...new Set((requirementIds || []).map(String).filter(Boolean))];
  const rows = pAll(entry, "SELECT key, id, related, plan_ids FROM requirement WHERE kind = 'requirement'");
  const byId = new Map();
  for (const r of rows) if (!byId.has(r.id)) byId.set(r.id, r);
  for (const id of wanted) {
    if (!byId.has(id)) return { errors: [{ field: 'requirement_ids', message: `需求不存在：${id}` }] };
  }

  const current = new Set();
  for (const r of rows) if (parseJson(r.plan_ids, []).includes(planId)) current.add(r.id);

  const toAdd = wanted.filter((id) => !current.has(id));
  const toRemove = [...current].filter((id) => !wanted.includes(id));

  // 逐条回写可能中途失败：记录已写条目，失败时按相反顺序补偿回滚，避免需求台账部分生效
  const applied = [];
  const rollback = async () => {
    for (let i = applied.length - 1; i >= 0; i -= 1) {
      const a = applied[i];
      try { await lw.updateRequirement(a.key, { project_id: projectId, related: a.prev }); } catch { /* 尽力回滚 */ }
    }
  };
  for (const id of [...toAdd, ...toRemove]) {
    const row = byId.get(id);
    const related = toAdd.includes(id) ? addRelatedToken(row.related, planId) : removeRelatedToken(row.related, planId);
    const r = await lw.updateRequirement(row.key, { project_id: projectId, related });
    if (r.errors) {
      await rollback();
      return { errors: r.errors };
    }
    applied.push({ key: row.key, prev: row.related });
  }

  return {
    data: {
      plan_id: planId,
      requirement_ids: wanted,
      added: toAdd,
      removed: toRemove,
    },
  };
}

// 删除计划后清理需求台账里对它的引用，避免留下失效编号把闭环状态算错
export async function unlinkPlanFromRequirements({ planId, projectId } = {}) {
  if (!planId || !projectId) return { data: { removed: [] } };
  const entry = getProjectDb(projectId);
  if (!entry) return { data: { removed: [] } };
  const removed = [];
  for (const r of pAll(entry, "SELECT key, id, related, plan_ids FROM requirement WHERE kind = 'requirement'")) {
    if (!parseJson(r.plan_ids, []).includes(planId)) continue;
    const related = removeRelatedToken(r.related, planId);
    const res = await lw.updateRequirement(r.key, { project_id: projectId, related });
    if (res.errors) return { errors: res.errors, data: { removed } };
    removed.push(r.id);
  }
  return { data: { plan_id: planId, removed } };
}

// 清理需求台账「关联 bug/计划」列里指向已不存在计划/Bug 的编号（老数据运维动作）
// 只处理能识别为计划/Bug 编号的 token，其余内容原样保留
const PLAN_TOKEN_RE = /^plan_/;
const BUG_TOKEN_RE = /^BUG-/;
export async function cleanupStaleLinks({ projectId } = {}) {
  if (!projectId) return { errors: [{ field: 'project_id', message: 'project_id 必填' }] };
  const entry = getProjectDb(projectId);
  if (!entry) return { errors: [{ field: 'project_id', message: '项目不存在' }] };
  const planIds = new Set(pAll(entry, 'SELECT id FROM plan').map((r) => r.id));
  const bugIds = new Set(pAll(entry, 'SELECT id FROM bug').map((r) => r.id));
  const cleaned = [];
  for (const r of pAll(entry, "SELECT key, id, related FROM requirement WHERE kind = 'requirement'")) {
    const tokens = String(r.related || '').split(/[\s,，、;；]+/).filter(Boolean);
    const stale = tokens.filter((t) => (
      // 带 / 的是「一组编号」的简写（如 BUG-界面-001/003/019），无法安全逐条判定，整组保留
      !t.includes('/')
      && ((PLAN_TOKEN_RE.test(t) && !planIds.has(t))
        || (BUG_TOKEN_RE.test(t) && !bugIds.has(t)))
    ));
    if (!stale.length) continue;
    let related = r.related;
    for (const t of stale) related = removeRelatedToken(related, t);
    const res = await lw.updateRequirement(r.key, { project_id: projectId, related });
    if (res.errors) return { errors: res.errors, data: { cleaned } };
    cleaned.push({ id: r.id, removed: stale });
  }
  return { data: { cleaned, count: cleaned.length } };
}
