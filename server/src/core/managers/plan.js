import { getProjectDb, pAll, pGet, pRun, now } from '../db.js';
import { validatePlan } from '../validation.js';
import { planTestStats, planRequirementMap, planTestCaseTotal, requirementClosure, REQ_DERIVED_LABELS } from '../closure.js';
import { loadPlanCases, replacePlanCases, deletePlanCases, countPlanCases, attachPlanCases, hydratePlanConfigs, stripConfigCases } from '../planCases.js';
import { recordChangeLog } from '../libraryWrite.js';
import { genId, parseJson, parsePaging, pageResult, resolveSort, jsonArrayExpr, configTestCaseCountExpr, pagedQueryAcross, applyQ, locError, locate, requireEntry, findByIdempotencyKey, planEntries } from '../shared.js';
import { applySummary, normalizePlan, slimPlan } from './common.js';

// ─── plan ───
const PLAN_SEARCH_COLS = ['id', 'title', 'category', 'config'];

// 计划闭环缺口下推到 SQL：依赖 requirement.plan_ids / plan.config / test_run 聚合，
// 用相关子查询表达，保证 gap 筛选后 LIMIT/OFFSET 与 COUNT 仍然正确。
const PLAN_GAP_SQL = {
  no_requirement: `NOT EXISTS (
    SELECT 1 FROM requirement r
    WHERE r.project_id = p.project_id AND r.kind = 'requirement'
      AND EXISTS (
        SELECT 1 FROM json_each(${jsonArrayExpr('r.plan_ids')}) j
        WHERE j.value = p.id
      )
  )`,
  no_test_case: `${configTestCaseCountExpr('p')} = 0`,
  no_test_record: `NOT EXISTS (SELECT 1 FROM test_run tr WHERE tr.project_id = p.project_id AND tr.plan_id = p.id)`,
  no_pass: `EXISTS (SELECT 1 FROM test_run tr WHERE tr.project_id = p.project_id AND tr.plan_id = p.id)
    AND NOT EXISTS (SELECT 1 FROM test_run tr2 WHERE tr2.project_id = p.project_id AND tr2.plan_id = p.id AND tr2.status = 'passed')`,
  last_run_failed: `p.status = 'done' AND (
    SELECT tr.status FROM test_run tr
    WHERE tr.project_id = p.project_id AND tr.plan_id = p.id
    ORDER BY tr.started_at DESC, tr.id DESC LIMIT 1
  ) = 'failed'`,
};

const PLAN_SORT = {
  created_at: { expr: "COALESCE(p.created_at, '')", get: (r) => r.created_at || '' },
  updated_at: { expr: "COALESCE(p.updated_at, p.created_at, '')", get: (r) => r.updated_at || r.created_at || '' },
  title: { expr: "COALESCE(p.title, '')", get: (r) => r.title || '' },
  category: { expr: "COALESCE(p.category, '')", get: (r) => r.category || '' },
  priority: { expr: "COALESCE(p.priority, '')", get: (r) => r.priority || '' },
  status: { expr: "COALESCE(p.status, '')", get: (r) => r.status || '' },
  id: { expr: "COALESCE(p.id, '')", get: (r) => r.id || '' },
};

export function listPlans({ projectId, q, category, status, priority, gap, summary, sortBy, sortOrder, page, limit } = {}) {
  const paging = parsePaging({ page, limit });
  const sort = resolveSort({ sortBy, sortOrder }, PLAN_SORT, 'created_at', 'desc');
  if (sort.errors) return { errors: sort.errors };
  const gapList = gap ? String(gap).split(',').map((s) => s.trim()).filter(Boolean) : [];
  const entries = planEntries(projectId);
  const whereFor = (entry) => {
    const where = ['p.project_id = ?'];
    const params = [entry.project.id];
    if (category) { where.push('p.category = ?'); params.push(category); }
    if (status) { where.push('p.status = ?'); params.push(status); }
    if (priority) { where.push('p.priority = ?'); params.push(priority); }
    applyQ(where, params, q, PLAN_SEARCH_COLS.map((c) => `p.${c}`));
    if (gapList.length) {
      const conds = gapList.map((g) => PLAN_GAP_SQL[g]).filter(Boolean);
      where.push(conds.length ? `(${conds.join(' OR ')})` : '1 = 0');
    }
    return { where: where.join(' AND '), params };
  };
  const { list: rawList, total, paging: pg } = pagedQueryAcross(entries, paging, {
    whereFor,
    countSql: 'SELECT COUNT(*) c FROM plan p',
    selectSql: 'SELECT p.* FROM plan p',
    orderBy: sort.orderBy,
    compare: sort.compare,
  });

  // 只对当前页计划补充转需求数 / 需求关联 / 测试统计，避免全表聚合
  const enriched = new Map();
  const byProject = new Map();
  for (const row of rawList) {
    if (!byProject.has(row.project_id)) byProject.set(row.project_id, []);
    byProject.get(row.project_id).push(row);
  }
  for (const [pid, rows] of byProject) {
    const entry = getProjectDb(pid);
    if (!entry) continue;
    const ids = rows.map((r) => r.id);
    const ph = ids.map(() => '?').join(',');
    const transferredCounts = {};
    for (const r of pAll(entry,
      `SELECT plan_id, COUNT(*) c FROM bug WHERE status = 'transferred' AND plan_id IS NOT NULL AND plan_id IN (${ph}) GROUP BY plan_id`,
      ids)) {
      transferredCounts[r.plan_id] = r.c;
    }
    const reqMap = planRequirementMap(entry, ids);
    const testStats = planTestStats(entry, ids);
    const caseCounts = countPlanCases(entry, ids);
    for (const row of rows) {
      enriched.set(`${pid}:${row.id}`, slimPlan(
        row,
        transferredCounts[row.id] || 0,
        reqMap[row.id] || [],
        testStats[row.id] || {},
        caseCounts[row.id] || 0,
      ));
    }
  }
  const list = rawList.map((row) => enriched.get(`${row.project_id}:${row.id}`) || slimPlan(row));
  return pageResult(applySummary(list, 'plan', summary), total, pg);
}

export function getPlanCategories({ projectId } = {}) {
  const set = new Set();
  for (const entry of planEntries(projectId)) {
    for (const r of pAll(entry, "SELECT DISTINCT category FROM plan WHERE category <> '' ORDER BY category")) set.add(r.category);
  }
  return [...set].sort();
}

// 按状态统计计划数量（支持 q/category/priority 过滤，不含 status，供状态 tab 标签计数）
export function getPlanStatusCounts({ projectId, q, category, priority } = {}) {
  const counts = {};
  let total = 0;
  for (const entry of planEntries(projectId)) {
    const where = ['project_id = ?'];
    const params = [entry.project.id];
    if (category) { where.push('category = ?'); params.push(category); }
    if (priority) { where.push('priority = ?'); params.push(priority); }
    applyQ(where, params, q, PLAN_SEARCH_COLS);
    for (const r of pAll(entry, `SELECT status, COUNT(*) c FROM plan WHERE ${where.join(' AND ')} GROUP BY status`, params)) {
      counts[r.status || ''] = (counts[r.status || ''] || 0) + r.c;
      total += r.c;
    }
  }
  return { total, counts };
}

export function getPlan(id, projectId) {
  const loc = locate('plan', id, projectId);
  if (loc.errors) return locError(loc);
  const { entry, row } = loc;
  const data = normalizePlan(row);
  attachPlanCases(data, loadPlanCases(entry, [id])[id] || []);
  const reqMap = planRequirementMap(entry);
  const testStats = planTestStats(entry);
  const planMap = {};
  for (const p of pAll(entry, 'SELECT id, title, status, priority, config FROM plan')) {
    planMap[p.id] = p;
  }
  hydratePlanConfigs(entry, planMap);
  const requirements = (reqMap[id] || []).map((rid) => {
    const r = pGet(entry, "SELECT * FROM requirement WHERE id = ? AND kind = 'requirement' ORDER BY rowid LIMIT 1", [rid]);
    if (!r) {
      return { id: rid, key: '', title: '', status: '', derived_status: 'unplanned', derived_label: REQ_DERIVED_LABELS.unplanned };
    }
    const closure = requirementClosure({
      ...r,
      acceptance_ids: parseJson(r.acceptance_ids, []),
      plan_ids: parseJson(r.plan_ids, []),
    }, planMap, testStats);
    return { id: r.id, key: r.key, title: r.title, status: r.status, impl_status: r.impl_status, ...closure };
  });
  const runs = pAll(entry,
    `SELECT id, kind, status, exit_code, duration_ms, started_at, finished_at, script_id, bug_id
     FROM test_run WHERE plan_id = ? ORDER BY started_at DESC LIMIT 20`, [id]);
  const testTotal = testStats[id]?.total || 0;
  const testPassed = testStats[id]?.passed || 0;
  const testCaseCount = planTestCaseTotal(data.config);
  const gaps = [];
  if (!requirements.length) gaps.push('no_requirement');
  if (!testCaseCount) gaps.push('no_test_case');
  if (!testTotal) gaps.push('no_test_record');
  if (testTotal && !testPassed) gaps.push('no_pass');
  if (data.status === 'done' && (testStats[id]?.last_status || '') === 'failed') gaps.push('last_run_failed');
  data.requirements = requirements;
  data.requirement_ids = requirements.map((r) => r.id);
  data.test_case_count = testCaseCount;
  data.test_run_total = testTotal;
  data.test_passed_total = testPassed;
  data.test_runs = runs;
  data.closure_gaps = gaps;
  return { data };
}

export function createPlan(body) {
  const errors = validatePlan(body);
  if (errors.length) return { errors };
  const { entry, errors: pErr } = requireEntry(body.project_id);
  if (pErr) return { errors: pErr };
  const requirementIds = [...new Set((Array.isArray(body.requirement_ids) ? body.requirement_ids : []).map(String).filter(Boolean))];
  if (!requirementIds.length) {
    return { errors: [{ field: 'requirement_ids', message: '新计划必须先关联需求：请先在「需求」页登记需求，再按需求制定计划' }] };
  }
  // 测试用例前置：与「必须关联需求」同级门槛（REQ-PLANTC-001）——创建计划时必须同时登记对应的测试用例，
  // 避免「空计划流转」导致验收口径与开发脱节；后续补用例走 updatePlan
  const testCases = Array.isArray(body.config?.test_cases) ? body.config.test_cases : [];
  if (!testCases.length) {
    return { errors: [{ field: 'config.test_cases', message: '新计划必须同时登记测试用例：config.test_cases 至少 1 条（如 [{ id: "TC1", title: "场景", detail: "步骤/预期" }]）' }] };
  }
  if (body.status === 'done') {
    return { errors: [{ field: 'status', message: '新计划不能直接标记完成：先补充测试用例并跑通测试记录' }] };
  }
  for (const rid of requirementIds) {
    const req = pGet(entry, "SELECT id FROM requirement WHERE id = ? AND kind = 'requirement' LIMIT 1", [rid]);
    if (!req) return { errors: [{ field: 'requirement_ids', message: `需求不存在：${rid}` }] };
  }
  const dup = findByIdempotencyKey(entry, 'plan', body.client_request_id);
  if (dup) return { data: normalizePlan(dup) };
  const id = genId('plan');
  // 验收用例落独立表 plan_test_case；config JSON 不再冗余存 test_cases
  const planConfig = stripConfigCases(parseJson(JSON.stringify(body.config || {}), {}));
  entry.db.exec('BEGIN');
  try {
    pRun(entry,
      `INSERT INTO plan (id, project_id, title, category, priority, status, stage_id, config, created_at, updated_at, client_request_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, entry.project.id, body.title, body.category || '', body.priority || '', body.status || 'planning',
        body.stage_id || null,
        JSON.stringify(planConfig), now(), now(), body.client_request_id || null]);
    replacePlanCases(entry, id, entry.project.id, testCases);
    entry.db.exec('COMMIT');
  } catch (err) {
    entry.db.exec('ROLLBACK');
    throw err;
  }
  const created = normalizePlan(pGet(entry, 'SELECT * FROM plan WHERE id = ?', [id]));
  attachPlanCases(created, testCases);
  return { data: { ...created, requirement_ids: requirementIds } };
}

export function updatePlan(id, body) {
  const errors = validatePlan(body, { partial: true });
  if (errors.length) return { errors };
  const loc = locate('plan', id, body.project_id);
  if (loc.errors) return locError(loc);
  const { entry, row: existing } = loc;
  const next = { ...existing };
  if (body.title !== undefined) next.title = body.title;
  if (body.status !== undefined) next.status = body.status;
  if (body.category !== undefined) next.category = body.category;
  if (body.priority !== undefined) next.priority = body.priority;
  if (body.stage_id !== undefined) next.stage_id = body.stage_id || null;
  // 验收用例独立表：body.config.test_cases 提供时整组替换（不写进 config JSON）
  const casesProvided = body.config !== undefined && body.config !== null && Object.prototype.hasOwnProperty.call(body.config, 'test_cases');
  if (body.config !== undefined) {
    // 浅合并，避免编辑弹窗只提交部分字段时丢掉 summary / checklist / linked_bugs
    const merged = { ...parseJson(existing.config, {}), ...body.config };
    next.config = JSON.stringify(stripConfigCases(merged));
  }
  // 计划完成门槛（硬约束）：需求已关联 + 测试用例非空 + 至少 1 条通过的测试记录
  if (body.status === 'done' && existing.status !== 'done') {
    const gate = [];
    const caseTotal = casesProvided
      ? (Array.isArray(body.config.test_cases) ? body.config.test_cases.length : 0)
      : (countPlanCases(entry, [id])[id] || 0);
    if (!caseTotal) {
      gate.push({ field: 'config.test_cases', message: '完成计划前必须补充至少 1 条测试用例（config.test_cases）' });
    }
    const reqMap = planRequirementMap(entry);
    if (!(reqMap[id] || []).length) {
      gate.push({ field: 'requirement_ids', message: '完成计划前必须先关联至少 1 条需求（需求台账 → 计划）' });
    }
    const passed = pGet(entry, "SELECT id FROM test_run WHERE plan_id = ? AND status = 'passed' LIMIT 1", [id]);
    if (!passed) {
      gate.push({ field: 'test_runs', message: '完成计划前必须录入至少 1 条通过的测试记录（跑测试/门禁，或人工验证）' });
    }
    if (gate.length) return { errors: gate };
  }
  next.updated_at = now();
  entry.db.exec('BEGIN');
  try {
    pRun(entry,
      'UPDATE plan SET title = ?, status = ?, category = ?, priority = ?, stage_id = ?, config = ?, updated_at = ? WHERE id = ?',
      [next.title, next.status, next.category, next.priority, next.stage_id, next.config, next.updated_at, id]);
    if (casesProvided) replacePlanCases(entry, id, entry.project.id, body.config.test_cases);
    entry.db.exec('COMMIT');
  } catch (err) {
    entry.db.exec('ROLLBACK');
    throw err;
  }
  // 状态流转留痕：谁把计划标成 done / 谁重开了它，可在计划详情「变更记录」追溯
  if (body.status !== undefined && body.status !== existing.status) {
    recordChangeLog(entry, {
      entity: 'plan', entityKey: id, entityId: id, action: 'status',
      changes: [{ field: 'status', old: existing.status, new: next.status }],
    });
  }
  const updated = normalizePlan(pGet(entry, 'SELECT * FROM plan WHERE id = ?', [id]));
  attachPlanCases(updated, loadPlanCases(entry, [id])[id] || []);
  return { data: updated };
}

export function deletePlan(id, projectId) {
  const loc = locate('plan', id, projectId);
  if (loc.errors) return locError(loc);
  const { entry } = loc;
  let transferred = [];
  entry.db.exec('BEGIN');
  try {
    // 仅因该计划转为 transferred 的 Bug：计划被删后回落到 open，避免留下 plan_id 为空的非法 transferred 状态
    transferred = pAll(entry, "SELECT id FROM bug WHERE plan_id = ? AND status = 'transferred'", [id]);
    if (transferred.length) {
      const ph = transferred.map(() => '?').join(',');
      pRun(entry,
        `UPDATE bug SET status = 'open', plan_id = NULL, updated_at = ? WHERE id IN (${ph})`,
        [now(), ...transferred.map((r) => r.id)]);
    }
    // 其它关联 Bug 与测试记录的计划引用置空，避免悬挂引用
    pRun(entry, 'UPDATE bug SET plan_id = NULL WHERE plan_id = ?', [id]);
    pRun(entry, 'UPDATE test_run SET plan_id = NULL WHERE plan_id = ?', [id]);
    pRun(entry, "DELETE FROM link WHERE source_type = 'plan' AND source_id = ?", [id]);
    deletePlanCases(entry, id);
    pRun(entry, "DELETE FROM change_log WHERE entity = 'plan' AND entity_key = ?", [id]);
    pRun(entry, 'DELETE FROM plan WHERE id = ?', [id]);
    entry.db.exec('COMMIT');
  } catch (err) {
    entry.db.exec('ROLLBACK');
    throw err;
  }
  return { data: { deleted: true, released_bugs: transferred.map((r) => r.id) } };
}
