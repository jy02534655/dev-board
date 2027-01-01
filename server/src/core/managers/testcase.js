import { getProjectDb, listProjectDbs, pAll, pGet, pRun, now } from '../db.js';
import { validateTestGroup, validateTestCase, validateStage } from '../validation.js';
import { replacePlanCases } from '../planCases.js';
import { genId, parseJson, parsePaging, pageResult, compareCreatedDescIdAsc, compareStageSort, pagedQueryAcross, applyQ, locError, locate, requireEntry, findByIdempotencyKey, planEntries } from '../shared.js';

// ─── test_group（用例组） ───
const TG_SEARCH_COLS = ['id', 'name', 'description'];

function normalizeTestGroup(r) {
  return r ? { ...r } : r;
}
function normalizeStage(r) {
  return r ? { ...r } : r;
}
function normalizeTestCase(r) {
  return r ? { ...r } : r;
}

// 从所有计划的验收用例（plan_test_case）里移除指定用例编号（删除用例库条目时清理悬挂引用）
function removeTestCaseFromPlans(entry, caseId) {
  if (!caseId) return 0;
  const rows = pAll(entry, 'SELECT id, plan_id FROM plan_test_case WHERE case_id = ?', [String(caseId)]);
  if (!rows.length) return 0;
  pRun(entry, 'DELETE FROM plan_test_case WHERE case_id = ?', [String(caseId)]);
  for (const planId of new Set(rows.map((r) => r.plan_id))) {
    // 删除后按 seq 重新编号，保持 id = `${planId}#${seq+1}` 的约定
    const rest = pAll(entry, 'SELECT raw FROM plan_test_case WHERE plan_id = ? ORDER BY seq ASC, id ASC', [planId]);
    replacePlanCases(entry, planId, entry.project.id, rest.map((r) => parseJson(r.raw, null)));
  }
  return rows.length;
}

export function listTestGroups({ projectId, q, page, limit } = {}) {
  const paging = parsePaging({ page, limit });
  const entries = planEntries(projectId);
  const whereFor = (entry) => {
    const where = ['g.project_id = ?'];
    const params = [entry.project.id];
    applyQ(where, params, q, TG_SEARCH_COLS.map((c) => `g.${c}`));
    return { where: where.join(' AND '), params };
  };
  const { list: rawList, total, paging: pg } = pagedQueryAcross(entries, paging, {
    whereFor,
    countSql: 'SELECT COUNT(*) c FROM test_group g',
    selectSql: 'SELECT g.* FROM test_group g',
    orderBy: 'g.created_at DESC, g.id ASC',
    compare: compareCreatedDescIdAsc,
  });
  // 每组带用例数
  const byProject = new Map();
  for (const row of rawList) {
    if (!byProject.has(row.project_id)) byProject.set(row.project_id, []);
    byProject.get(row.project_id).push(row.id);
  }
  for (const [pid, ids] of byProject) {
    const entry = getProjectDb(pid);
    if (!entry) continue;
    const ph = ids.map(() => '?').join(',');
    for (const r of pAll(entry, `SELECT group_id, COUNT(*) c FROM test_case WHERE group_id IN (${ph}) GROUP BY group_id`, ids)) {
      const g = rawList.find((x) => x.id === r.group_id);
      if (g) g.case_count = r.c;
    }
  }
  for (const row of rawList) if (row.case_count === undefined) row.case_count = 0;
  return pageResult(rawList.map(normalizeTestGroup), total, pg);
}

export function getTestGroup(id, projectId) {
  const loc = locate('test_group', id, projectId);
  if (loc.errors) return locError(loc);
  const { entry, row } = loc;
  const cases = pAll(entry, 'SELECT * FROM test_case WHERE group_id = ? ORDER BY created_at ASC, id ASC', [id]);
  return { data: { ...normalizeTestGroup(row), cases: cases.map(normalizeTestCase) } };
}

export function createTestGroup(body) {
  const errors = validateTestGroup(body);
  if (errors.length) return { errors };
  const { entry, errors: pErr } = requireEntry(body.project_id);
  if (pErr) return { errors: pErr };
  const dup = findByIdempotencyKey(entry, 'test_group', body.client_request_id);
  if (dup) return { data: normalizeTestGroup(dup) };
  const id = genId('tg');
  pRun(entry,
    `INSERT INTO test_group (id, project_id, name, description, created_at, updated_at, client_request_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, entry.project.id, body.name, body.description || '', now(), now(), body.client_request_id || null]);
  return { data: normalizeTestGroup(pGet(entry, 'SELECT * FROM test_group WHERE id = ?', [id])) };
}

export function updateTestGroup(id, body) {
  const errors = validateTestGroup(body, { partial: true });
  if (errors.length) return { errors };
  const loc = locate('test_group', id, body.project_id);
  if (loc.errors) return locError(loc);
  const { entry, row: existing } = loc;
  const next = { ...existing };
  if (body.name !== undefined) next.name = body.name;
  if (body.description !== undefined) next.description = body.description;
  next.updated_at = now();
  pRun(entry, 'UPDATE test_group SET name = ?, description = ?, updated_at = ? WHERE id = ?',
    [next.name, next.description, next.updated_at, id]);
  return { data: normalizeTestGroup(pGet(entry, 'SELECT * FROM test_group WHERE id = ?', [id])) };
}

export function deleteTestGroup(id, projectId) {
  const loc = locate('test_group', id, projectId);
  if (loc.errors) return locError(loc);
  const { entry } = loc;
  const cases = pAll(entry, 'SELECT id FROM test_case WHERE group_id = ?', [id]);
  entry.db.exec('BEGIN');
  try {
    for (const c of cases) removeTestCaseFromPlans(entry, c.id);
    pRun(entry, 'DELETE FROM test_case WHERE group_id = ?', [id]);
    pRun(entry, 'DELETE FROM test_group WHERE id = ?', [id]);
    entry.db.exec('COMMIT');
  } catch (err) {
    entry.db.exec('ROLLBACK');
    throw err;
  }
  return { data: { deleted: true, removed_cases: cases.length } };
}

// ─── stage（项目阶段：手动维护，阶段内关联计划，报表按阶段算完成度） ───
const STAGE_SEARCH_COLS = ['name', 'description'];

function stageEntries(projectId) {
  if (projectId) {
    const entry = getProjectDb(projectId);
    return entry ? [entry] : [];
  }
  return listProjectDbs();
}

export function listStages({ projectId, q, page, limit } = {}) {
  const paging = parsePaging({ page, limit });
  const entries = stageEntries(projectId);
  const whereFor = (entry) => {
    const where = ['s.project_id = ?'];
    const params = [entry.project.id];
    applyQ(where, params, q, STAGE_SEARCH_COLS.map((c) => `s.${c}`));
    return { where: where.join(' AND '), params };
  };
  const { list: rawList, total, paging: pg } = pagedQueryAcross(entries, paging, {
    whereFor,
    countSql: 'SELECT COUNT(*) c FROM stage s',
    selectSql: 'SELECT s.* FROM stage s',
    orderBy: 's.sort ASC, s.created_at ASC, s.id ASC',
    compare: compareStageSort,
  });
  // 每个阶段带计划数 / 完成数，供阶段卡片直接展示
  const byProject = new Map();
  for (const row of rawList) {
    if (!byProject.has(row.project_id)) byProject.set(row.project_id, []);
    byProject.get(row.project_id).push(row.id);
  }
  for (const [pid, ids] of byProject) {
    const entry = getProjectDb(pid);
    if (!entry) continue;
    const ph = ids.map(() => '?').join(',');
    for (const r of pAll(entry,
      `SELECT stage_id,
        COUNT(*) AS plan_total,
        COALESCE(SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END), 0) AS plan_done
       FROM plan WHERE stage_id IN (${ph}) GROUP BY stage_id`, ids)) {
      const s = rawList.find((x) => x.id === r.stage_id);
      if (s) { s.plan_total = r.plan_total; s.plan_done = r.plan_done; }
    }
  }
  for (const row of rawList) {
    if (row.plan_total === undefined) { row.plan_total = 0; row.plan_done = 0; }
  }
  return pageResult(rawList.map(normalizeStage), total, pg);
}

export function getStage(id, projectId) {
  const loc = locate('stage', id, projectId);
  if (loc.errors) return locError(loc);
  const { entry, row } = loc;
  const data = normalizeStage(row);
  const plans = pAll(entry, 'SELECT id, title, status, priority, category, created_at FROM plan WHERE stage_id = ? ORDER BY created_at ASC, id ASC', [id]);
  data.plans = plans;
  return { data };
}

export function createStage(body) {
  const errors = validateStage(body);
  if (errors.length) return { errors };
  const { entry, errors: pErr } = requireEntry(body.project_id);
  if (pErr) return { errors: pErr };
  const dup = findByIdempotencyKey(entry, 'stage', body.client_request_id);
  if (dup) return { data: normalizeStage(dup) };
  const id = genId('stg');
  pRun(entry,
    `INSERT INTO stage (id, project_id, name, description, sort, created_at, updated_at, client_request_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, entry.project.id, body.name, body.description || '', Number(body.sort) || 0, now(), now(), body.client_request_id || null]);
  return { data: normalizeStage(pGet(entry, 'SELECT * FROM stage WHERE id = ?', [id])) };
}

export function updateStage(id, body) {
  const errors = validateStage(body, { partial: true });
  if (errors.length) return { errors };
  const loc = locate('stage', id, body.project_id);
  if (loc.errors) return locError(loc);
  const { entry, row: existing } = loc;
  const next = { ...existing };
  if (body.name !== undefined) next.name = body.name;
  if (body.description !== undefined) next.description = body.description;
  if (body.sort !== undefined) next.sort = Number(body.sort) || 0;
  next.updated_at = now();
  pRun(entry, 'UPDATE stage SET name = ?, description = ?, sort = ?, updated_at = ? WHERE id = ?',
    [next.name, next.description, next.sort, next.updated_at, id]);
  return { data: normalizeStage(pGet(entry, 'SELECT * FROM stage WHERE id = ?', [id])) };
}

export function deleteStage(id, projectId) {
  const loc = locate('stage', id, projectId);
  if (loc.errors) return locError(loc);
  const { entry } = loc;
  // 解除该阶段下计划的 stage_id 引用，避免悬挂引用
  entry.db.exec('BEGIN');
  try {
    pRun(entry, 'UPDATE plan SET stage_id = NULL WHERE stage_id = ?', [id]);
    pRun(entry, 'DELETE FROM stage WHERE id = ?', [id]);
    entry.db.exec('COMMIT');
  } catch (err) {
    entry.db.exec('ROLLBACK');
    throw err;
  }
  return { data: { deleted: true } };
}

// ─── test_case（用例，挂在组下） ───
export function listTestCases({ projectId, groupId, q, page, limit } = {}) {
  const paging = parsePaging({ page, limit });
  const entries = planEntries(projectId);
  const whereFor = (entry) => {
    const where = ['c.project_id = ?'];
    const params = [entry.project.id];
    if (groupId) { where.push('c.group_id = ?'); params.push(groupId); }
    applyQ(where, params, q, ['id', 'title', 'detail', 'module'].map((c2) => `c.${c2}`));
    return { where: where.join(' AND '), params };
  };
  const { list: rawList, total, paging: pg } = pagedQueryAcross(entries, paging, {
    whereFor,
    countSql: 'SELECT COUNT(*) c FROM test_case c',
    selectSql: 'SELECT c.* FROM test_case c',
    orderBy: 'c.created_at DESC, c.id ASC',
    compare: compareCreatedDescIdAsc,
  });
  return pageResult(rawList.map(normalizeTestCase), total, pg);
}

export function getTestCase(id, projectId) {
  const loc = locate('test_case', id, projectId);
  if (loc.errors) return locError(loc);
  return { data: normalizeTestCase(loc.row) };
}

export function createTestCase(body) {
  const errors = validateTestCase(body);
  if (errors.length) return { errors };
  const { entry, errors: pErr } = requireEntry(body.project_id);
  if (pErr) return { errors: pErr };
  if (body.group_id) {
    const g = pGet(entry, 'SELECT id FROM test_group WHERE id = ?', [body.group_id]);
    if (!g) return { errors: [{ field: 'group_id', message: '用例组不存在' }] };
  }
  const dup = findByIdempotencyKey(entry, 'test_case', body.client_request_id);
  if (dup) return { data: normalizeTestCase(dup) };
  const id = genId('tc');
  pRun(entry,
    `INSERT INTO test_case (id, project_id, group_id, title, detail, module, created_at, updated_at, client_request_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, entry.project.id, body.group_id || null, body.title, body.detail || '', body.module || '', now(), now(), body.client_request_id || null]);
  return { data: normalizeTestCase(pGet(entry, 'SELECT * FROM test_case WHERE id = ?', [id])) };
}

export function updateTestCase(id, body) {
  const errors = validateTestCase(body, { partial: true });
  if (errors.length) return { errors };
  const loc = locate('test_case', id, body.project_id);
  if (loc.errors) return locError(loc);
  const { entry, row: existing } = loc;
  const next = { ...existing };
  if (body.group_id !== undefined) next.group_id = body.group_id || null;
  if (body.title !== undefined) next.title = body.title;
  if (body.detail !== undefined) next.detail = body.detail;
  if (body.module !== undefined) next.module = body.module;
  if (next.group_id) {
    const g = pGet(entry, 'SELECT id FROM test_group WHERE id = ?', [next.group_id]);
    if (!g) return { errors: [{ field: 'group_id', message: '用例组不存在' }] };
  }
  next.updated_at = now();
  pRun(entry, 'UPDATE test_case SET group_id = ?, title = ?, detail = ?, module = ?, updated_at = ? WHERE id = ?',
    [next.group_id, next.title, next.detail, next.module, next.updated_at, id]);
  return { data: normalizeTestCase(pGet(entry, 'SELECT * FROM test_case WHERE id = ?', [id])) };
}

export function deleteTestCase(id, projectId) {
  const loc = locate('test_case', id, projectId);
  if (loc.errors) return locError(loc);
  const { entry } = loc;
  const removed = removeTestCaseFromPlans(entry, id);
  entry.db.exec('BEGIN');
  try {
    pRun(entry, 'DELETE FROM test_case WHERE id = ?', [id]);
    entry.db.exec('COMMIT');
  } catch (err) {
    entry.db.exec('ROLLBACK');
    throw err;
  }
  return { data: { deleted: true, removed_refs: removed } };
}
