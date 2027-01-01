import path from 'node:path';
import { getProjectDb, pAll, pGet, pRun, now } from '../db.js';
import { validateRequirementTestGroups } from '../validation.js';
import { planTestStats, planTestCaseTotal, requirementClosure } from '../closure.js';
import { hydratePlanConfigs } from '../planCases.js';
import { recordChangeLog } from '../libraryWrite.js';
import { parseJson, parsePaging, pageResult, compareRowIdAsc, resolveSort, jsonArrayExpr, cfgObj, pagedQueryAcross, pagedPartsAcross, applyQ, ambiguousMatchError, locError, locate, requireEntry, libEntries, planEntries } from '../shared.js';
import { requirementClosureCte, REQ_GAP_SQL } from '../requirementStats.js';
import { applySummary } from './common.js';

// ─── 资料库：doc / acceptance / requirement（由 tools/sync_legend_library.py 同步，只读） ───
function getByKey(table, key, projectId) {
  const matches = [];
  for (const entry of libEntries(projectId)) {
    const row = pGet(entry, `SELECT * FROM ${table} WHERE key = ?`, [key]);
    if (row) matches.push({ entry, row });
  }
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) return ambiguousMatchError(key, matches);
  return { errors: [{ field: 'key', message: '记录不存在' }], notFound: true };
}

const normalizeAcceptance = (r) => (r ? { ...r, plan_ids: parseJson(r.plan_ids, []), bug_ids: parseJson(r.bug_ids, []) } : r);
const normalizeRequirement = (r) => (r ? {
  ...r,
  acceptance_ids: parseJson(r.acceptance_ids, []),
  plan_ids: parseJson(r.plan_ids, []),
  bug_ids: parseJson(r.bug_ids, []),
  test_group_ids: parseJson(r.test_group_ids, []),
  extra: parseJson(r.extra, {}),
  archived: !!r.archived,
  verified_at: r.verified_at || null,
  ai_opinion: r.ai_opinion || '',
} : r);

const DOC_SORT = {
  updated_at: { expr: "COALESCE(updated_at, mtime, created_at, '')", get: (r) => r.updated_at || r.mtime || r.created_at || '' },
  created_at: { expr: "COALESCE(created_at, '')", get: (r) => r.created_at || '' },
  title: { expr: "COALESCE(title, '')", get: (r) => r.title || '' },
  category: { expr: "COALESCE(category, '')", get: (r) => r.category || '' },
  path: { expr: "COALESCE(path, '')", get: (r) => r.path || '' },
  size: { expr: 'COALESCE(size, 0)', get: (r) => Number(r.size || 0), type: 'number' },
  id: { expr: "COALESCE(id, '')", get: (r) => r.id || '' },
};
export function listDocs({ projectId, q, category, sortBy, sortOrder, page, limit } = {}) {
  const paging = parsePaging({ page, limit });
  const sort = resolveSort({ sortBy, sortOrder }, DOC_SORT, 'updated_at', 'desc', { sql: 'rowid ASC', cmp: compareRowIdAsc });
  if (sort.errors) return { errors: sort.errors };
  const entries = libEntries(projectId);
  const whereFor = (entry) => {
    const where = ['project_id = ?'];
    const params = [entry.project.id];
    applyQ(where, params, q, ['title', 'path', 'category', 'content']);
    if (category) { where.push('category = ?'); params.push(category); }
    return { where: where.join(' AND '), params };
  };
  const { list, total, paging: pg } = pagedQueryAcross(entries, paging, {
    whereFor,
    countSql: 'SELECT COUNT(*) c FROM doc',
    selectSql: 'SELECT id, project_id, category, title, path, size, mtime, created_at, updated_at, rowid AS _rowid FROM doc',
    orderBy: sort.orderBy,
    compare: sort.compare,
  });
  return pageResult(list.map(({ _rowid, ...rest }) => rest), total, pg);
}

export function getDoc(id, projectId) {
  const loc = locate('doc', id, projectId);
  if (loc.errors) return locError(loc);
  return { data: loc.row };
}

export function getDocCategories(projectId) {
  const out = new Map();
  for (const entry of libEntries(projectId)) {
    for (const r of pAll(entry, 'SELECT category, COUNT(*) c FROM doc GROUP BY category')) {
      out.set(r.category, (out.get(r.category) || 0) + r.c);
    }
  }
  return { data: [...out.entries()].map(([category, count]) => ({ category, count })) };
}

// ─── 分类管理 ───
// 分类是 free text 散落在 plan.category / bug.type / doc.category 三列（无独立字典表）；
// 管理模块提供「列出 / 重命名 / 删除」三个批量操作，改名后下拉与标签因 DISTINCT 动态取数自动生效。
// requirement.category 由需求台账章节标题派生重建，不纳入改名，避免与 Markdown 源冲突。
const CATEGORY_SPECS = [
  { entity: 'plan', table: 'plan', column: 'category' },
  { entity: 'bug', table: 'bug', column: 'type' },
  { entity: 'doc', table: 'doc', column: 'category' },
];

// 列出当前项目三组分类（计划 / Bug / 文档）+ 各自引用计数
export function getCategoryGroups({ projectId } = {}) {
  const counts = new Map(); // key: `${entity}::${name}` -> count
  for (const entry of planEntries(projectId)) {
    for (const spec of CATEGORY_SPECS) {
      const rows = pAll(entry,
        `SELECT ${spec.column} AS name, COUNT(*) c FROM ${spec.table} WHERE ${spec.column} <> '' GROUP BY ${spec.column}`);
      for (const r of rows) {
        const key = `${spec.entity}::${r.name}`;
        counts.set(key, (counts.get(key) || 0) + r.c);
      }
    }
  }
  return CATEGORY_SPECS.map((spec) => ({
    entity: spec.entity,
    column: spec.column,
    items: [...counts.entries()]
      .filter(([k]) => k.startsWith(`${spec.entity}::`))
      .map(([k, count]) => ({ name: k.slice(spec.entity.length + 2), count }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  }));
}

// 重命名分类：把该分类下所有实体的分类字段批量改为新名（新名已存在则等价于合并）
export function renameCategory({ projectId, entity, oldName, newName } = {}) {
  const spec = CATEGORY_SPECS.find((s) => s.entity === entity);
  if (!spec) return { errors: [{ field: 'entity', message: 'entity 必须是 plan / bug / doc' }] };
  if (!oldName || !newName) return { errors: [{ field: 'name', message: '旧名与新名必填' }] };
  if (oldName === newName) return { errors: [{ field: 'name', message: '新旧名称相同' }] };
  const entry = getProjectDb(projectId);
  if (!entry) return { errors: [{ field: 'project_id', message: '项目不存在' }] };
  const updated = pRun(entry,
    `UPDATE ${spec.table} SET ${spec.column} = ? WHERE ${spec.column} = ?`, [newName, oldName]).changes;
  recordChangeLog(entry, {
    entity: 'category', entityKey: entity, entityId: oldName,
    action: 'rename', changes: [{ field: 'name', old: oldName, new: newName }],
  });
  return { data: { entity, old_name: oldName, new_name: newName, updated } };
}

// 删除分类：把该分类下所有实体的分类字段清空（不删实体本身）
export function deleteCategory({ projectId, entity, name } = {}) {
  const spec = CATEGORY_SPECS.find((s) => s.entity === entity);
  if (!spec) return { errors: [{ field: 'entity', message: 'entity 必须是 plan / bug / doc' }] };
  if (!name) return { errors: [{ field: 'name', message: '分类名称必填' }] };
  const entry = getProjectDb(projectId);
  if (!entry) return { errors: [{ field: 'project_id', message: '项目不存在' }] };
  const cleared = pRun(entry,
    `UPDATE ${spec.table} SET ${spec.column} = '' WHERE ${spec.column} = ?`, [name]).changes;
  recordChangeLog(entry, {
    entity: 'category', entityKey: entity, entityId: name,
    action: 'delete', changes: [{ field: 'name', old: name, new: '' }],
  });
  return { data: { entity, name, cleared } };
}

// 验收覆盖：验收 → 需求（台账「验收编号」列）→ 计划 → 测试记录 派生
// covered 已实现 / failed 关联需求测试未通过 / in_progress 需求未实现 / unlinked 没有被任何需求引用
// 覆盖判定与 coverage 筛选下推 SQL，分页只查当前页验收条目。
const ACC_SORT = {
  updated_at: { expr: "COALESCE(updated_at, created_at, '')", get: (r) => r.updated_at || r.created_at || '' },
  created_at: { expr: "COALESCE(created_at, '')", get: (r) => r.created_at || '' },
  id: { expr: "COALESCE(id, '')", get: (r) => r.id || '' },
  series: { expr: "COALESCE(series, '')", get: (r) => r.series || '' },
  section: { expr: "COALESCE(section, '')", get: (r) => r.section || '' },
  status: { expr: "COALESCE(status, '')", get: (r) => r.status || '' },
  test_status: { expr: "COALESCE(test_status, '')", get: (r) => r.test_status || '' },
  coverage: { expr: "COALESCE(_coverage, '')", get: (r) => r._coverage || r.coverage || '' },
};
export function listAcceptance({ projectId, q, series, coverage, sortBy, sortOrder, page, limit } = {}) {
  const paging = parsePaging({ page, limit });
  const sort = resolveSort({ sortBy, sortOrder }, ACC_SORT, 'updated_at', 'desc', { sql: '_rowid ASC', cmp: compareRowIdAsc });
  if (sort.errors) return { errors: sort.errors };
  const entries = libEntries(projectId);
  const coverageCounts = {};
  const coverageList = coverage ? String(coverage).split(',').map((s) => s.trim()).filter(Boolean) : [];
  const parts = [];
  for (const entry of entries) {
    const cte = requirementClosureCte(entry);
    const where = ['a.project_id = ?'];
    const params = [entry.project.id];
    applyQ(where, params, q, ['id', 'series', 'section', 'must', 'forbid', 'method', 'status', 'test_file'].map((c) => `a.${c}`));
    if (series) { where.push('a.series = ?'); params.push(series); }
    const baseSql = `${cte.sql},
acc_ref AS (
  SELECT je.value AS acc_key, rc._derived_status AS derived_status
  FROM req_closed rc, json_each(${jsonArrayExpr('rc.acceptance_ids')}) je
  WHERE rc.kind = 'requirement' AND rc.project_id = ?
),
acc_cov AS (
  SELECT acc_key,
    COUNT(*) AS ref_count,
    MAX(CASE WHEN derived_status = 'implemented' THEN 1 ELSE 0 END) AS has_impl,
    MIN(CASE WHEN derived_status = 'test_failed' THEN 1 ELSE 0 END) AS all_failed
  FROM acc_ref GROUP BY acc_key
),
acc_rows AS (
  SELECT a.*, a.rowid AS _rowid,
    CASE
      WHEN COALESCE(cc.ref_count, 0) = 0 THEN 'unlinked'
      WHEN cc.has_impl = 1 THEN 'covered'
      WHEN cc.all_failed = 1 THEN 'failed'
      ELSE 'in_progress'
    END AS _coverage
  FROM acceptance a
  LEFT JOIN acc_cov cc ON cc.acc_key = a.key
  WHERE ${where.join(' AND ')}
)`;
    const baseParams = [...cte.params, entry.project.id, ...params];
    const covCounts = {};
    for (const r of pAll(entry, `${baseSql} SELECT _coverage AS cov, COUNT(*) c FROM acc_rows GROUP BY _coverage`, baseParams)) {
      covCounts[r.cov] = r.c;
      coverageCounts[r.cov] = (coverageCounts[r.cov] || 0) + r.c;
    }
    let covWhere = '';
    let covParams = [];
    if (coverage) {
      if (coverageList.length) {
        covWhere = `_coverage IN (${coverageList.map(() => '?').join(',')})`;
        covParams = coverageList;
      } else {
        covWhere = '1 = 0';
      }
    }
    const covSql = covWhere ? ` WHERE ${covWhere}` : '';
    const count = coverage && !coverageList.length
      ? 0
      : (pGet(entry, `${baseSql} SELECT COUNT(*) c FROM acc_rows${covSql}`, [...baseParams, ...covParams]).c || 0);
    parts.push({ entry, baseSql, baseParams, whereSql: covWhere, whereParams: covParams, count });
  }
  const { list: rawList, total } = pagedPartsAcross(parts, paging, {
    orderBy: sort.orderBy,
    compare: sort.compare,
    selectSql: 'SELECT * FROM acc_rows',
  });
  const pg = paging;

  // 当前页验收条目的关联需求编号（只反查当前页 key，避免全量需求加载）
  const keysByProject = new Map();
  for (const row of rawList) {
    if (!keysByProject.has(row.project_id)) keysByProject.set(row.project_id, new Set());
    keysByProject.get(row.project_id).add(row.key);
  }
  const refsByKey = new Map();
  for (const [pid, keySet] of keysByProject) {
    const entry = getProjectDb(pid);
    if (!entry) continue;
    const keys = [...keySet];
    const rows = pAll(entry,
      `SELECT DISTINCT r.id, r.acceptance_ids FROM requirement r
       WHERE r.kind = 'requirement' AND r.project_id = ?
         AND EXISTS (
           SELECT 1 FROM json_each(${jsonArrayExpr('r.acceptance_ids')}) j
           WHERE j.value IN (${keys.map(() => '?').join(',')})
         )
       ORDER BY r.rowid`, [pid, ...keys]);
    for (const r of rows) {
      for (const akey of parseJson(r.acceptance_ids, [])) {
        if (!keySet.has(akey)) continue;
        const k = `${pid}:${akey}`;
        if (!refsByKey.has(k)) refsByKey.set(k, []);
        if (!refsByKey.get(k).includes(r.id)) refsByKey.get(k).push(r.id);
      }
    }
  }
  const list = rawList.map((raw) => {
    const { _rowid, _coverage, ...rest } = raw;
    const a = normalizeAcceptance(rest);
    return { ...a, requirement_ids: refsByKey.get(`${raw.project_id}:${raw.key}`) || [], coverage: _coverage };
  });
  return { ...pageResult(list, total, pg), coverage_counts: coverageCounts };
}

// 验收编号缺口：需求台账写了编号，但验收清单里没有对应条目（含区间展开、斜杠写法逐个判定）
const ACC_TOKEN_RE = /[A-Za-z]+\d+(?:\.\d+)?(?:[–\-~—](?:[A-Za-z]*\d+(?:\.\d+)?|[A-Za-z]+))?(?:\.\d+)?/g;
const ACC_RANGE_RE = /^([A-Za-z]+)(\d+)(?:\.\d+)?[–\-~—](?:([A-Za-z]+))?(\d+)(?:\.\d+)?$/;
export function expandAcceptanceTokens(text, limit = 300) {
  const out = [];
  for (const m of String(text || '').matchAll(ACC_TOKEN_RE)) {
    const tok = m[0];
    const rm = ACC_RANGE_RE.exec(tok);
    if (rm) {
      const p1 = rm[1]; const n1 = parseInt(rm[2], 10);
      const p2 = rm[3]; const n2 = parseInt(rm[4], 10);
      if (p2 && p1 !== p2) continue;
      if (p1 && n2 - n1 > 0 && n2 - n1 <= 60) {
        for (let n = n1; n <= n2; n++) out.push(`${p1}${n}`);
      } else {
        out.push(tok);
      }
    } else {
      out.push(tok);
    }
    if (out.length >= limit) break;
  }
  return [...new Set(out)];
}

export function getAcceptanceGaps({ projectId } = {}) {
  const items = [];
  const bySeries = {};
  let unresolvedTotal = 0;
  let emptyCount = 0;
  for (const entry of libEntries(projectId)) {
    const accIds = new Set(pAll(entry, 'SELECT id FROM acceptance').map((r) => r.id));
    for (const r of pAll(entry, "SELECT id, title, acceptance_raw, acceptance_ids FROM requirement WHERE kind = 'requirement' ORDER BY rowid")) {
      const raw = String(r.acceptance_raw || '').trim();
      const linked = parseJson(r.acceptance_ids, []);
      if (!raw && !linked.length) {
        emptyCount++;
        items.push({ id: r.id, title: r.title, acceptance_raw: '', missing: [], missing_count: 0, reason: 'empty' });
        continue;
      }
      const missing = expandAcceptanceTokens(raw).filter((t) => !accIds.has(t));
      if (!missing.length) continue;
      unresolvedTotal += missing.length;
      for (const t of missing) {
        const series = (t.match(/^[A-Za-z]+/) || [''])[0];
        bySeries[series] = (bySeries[series] || 0) + 1;
      }
      items.push({
        id: r.id, title: r.title, acceptance_raw: raw,
        missing, missing_count: missing.length, reason: 'unregistered',
      });
    }
  }
  return {
    data: {
      total_requirements: items.length,
      unregistered_requirements: items.filter((x) => x.reason === 'unregistered').length,
      empty_requirements: emptyCount,
      unresolved_total: unresolvedTotal,
      by_series: bySeries,
      items,
    },
  };
}

export function getAcceptance(key, projectId) {
  const loc = getByKey('acceptance', key, projectId);
  if (loc.errors) return locError(loc);
  const data = normalizeAcceptance(loc.row);
  // 反向关联：被哪些需求引用（requirement.acceptance_ids 含本验收 key）
  try {
    const rows = pAll(loc.entry,
      `SELECT id, title, status FROM requirement
       WHERE project_id = ? AND kind = 'requirement'
         AND EXISTS (SELECT 1 FROM json_each(${jsonArrayExpr('acceptance_ids')}) j WHERE j.value = ?)
       ORDER BY rowid`,
      [loc.entry.project.id, key]);
    data.ref_requirements = rows.map((r) => ({ id: r.id, title: r.title, status: r.status }));
  } catch { data.ref_requirements = []; }
  return { data };
}

export function getAcceptanceSeries(projectId) {
  const out = new Map();
  for (const entry of libEntries(projectId)) {
    for (const r of pAll(entry, 'SELECT series, COUNT(*) c FROM acceptance GROUP BY series ORDER BY series')) {
      out.set(r.series, (out.get(r.series) || 0) + r.c);
    }
  }
  return { data: [...out.entries()].map(([series, count]) => ({ series, count })) };
}

const CLOSURE_RANK = { unplanned: 0, test_failed: 1, pending_test: 2, in_progress: 3, partial: 4, planned: 5, implemented: 6, archived: 7 };
const CLOSURE_SORT_SQL = `CASE _derived_status
  WHEN 'unplanned' THEN 0 WHEN 'test_failed' THEN 1 WHEN 'pending_test' THEN 2
  WHEN 'in_progress' THEN 3 WHEN 'partial' THEN 4 WHEN 'planned' THEN 5
  WHEN 'implemented' THEN 6 WHEN 'archived' THEN 7 ELSE 99 END ASC, id ASC, _rowid ASC`;
const REQ_SORT = {
  updated_at: { expr: "COALESCE(updated_at, created_at, '')", get: (r) => r.updated_at || r.created_at || '' },
  created_at: { expr: "COALESCE(created_at, '')", get: (r) => r.created_at || '' },
  id: { expr: "COALESCE(id, '')", get: (r) => r.id || '' },
  title: { expr: "COALESCE(title, '')", get: (r) => r.title || '' },
  kind: { expr: "COALESCE(kind, '')", get: (r) => r.kind || '' },
  status: { expr: "COALESCE(status, '')", get: (r) => r.status || '' },
  category: { expr: "COALESCE(category, '')", get: (r) => r.category || '' },
  derived_status: {
    expr: `CASE _derived_status
      WHEN 'unplanned' THEN 0 WHEN 'test_failed' THEN 1 WHEN 'pending_test' THEN 2
      WHEN 'in_progress' THEN 3 WHEN 'partial' THEN 4 WHEN 'planned' THEN 5
      WHEN 'implemented' THEN 6 WHEN 'archived' THEN 7 ELSE 99 END`,
    get: (r) => CLOSURE_RANK[r._derived_status] ?? 99,
    type: 'number',
  },
};
const compareClosureRows = (a, b) => (
  (CLOSURE_RANK[a._derived_status] ?? 99) - (CLOSURE_RANK[b._derived_status] ?? 99)
  || String(a.id || '').localeCompare(String(b.id || ''))
  || (Number(a._rowid || 0) - Number(b._rowid || 0))
  || String(a.project_id || '').localeCompare(String(b.project_id || ''))
);
const stripInternalFields = (row) => {
  const out = {};
  for (const [k, v] of Object.entries(row)) if (!k.startsWith('_')) out[k] = v;
  return out;
};

// 分页后的需求行只补充当前页涉及的闭环信息（计划状态 + 当前页计划的测试统计）
function enrichRequirementRows(rawList) {
  if (!rawList.length) return [];
  const byProject = new Map();
  for (const raw of rawList) {
    if (!byProject.has(raw.project_id)) byProject.set(raw.project_id, []);
    byProject.get(raw.project_id).push(raw);
  }
  const enriched = new Map();
  for (const [pid, rows] of byProject) {
    const entry = getProjectDb(pid);
    const normalized = rows.map((raw) => normalizeRequirement(stripInternalFields(raw)));
    if (!entry) {
      for (const r of normalized) enriched.set(`${pid}:${r.key}`, { ...r, ...requirementClosure(r, {}, {}) });
      continue;
    }
    const planIds = [...new Set(normalized.flatMap((r) => (r.plan_ids || []).map(String)))].filter(Boolean);
    const planMap = {};
    if (planIds.length) {
      const rowsPlan = pAll(entry,
        `SELECT id, title, status, priority, config FROM plan
         WHERE project_id = ? AND id IN (${planIds.map(() => '?').join(',')})`,
        [pid, ...planIds]);
      for (const p of rowsPlan) planMap[p.id] = p;
    }
    hydratePlanConfigs(entry, planMap, planIds);
    const testStats = planTestStats(entry, planIds);
    for (const r of normalized) {
      enriched.set(`${pid}:${r.key}`, { ...r, ...requirementClosure(r, planMap, testStats) });
    }
  }
  return rawList.map((raw) => enriched.get(`${raw.project_id}:${raw.key}`)).filter(Boolean);
}

export function listRequirements({ projectId, q, kind, status, gap, derived, sort, sortBy, sortOrder, summary, page, limit } = {}) {
  const paging = parsePaging({ page, limit });
  const entries = libEntries(projectId);
  const gapList = gap ? String(gap).split(',').map((s) => s.trim()).filter(Boolean) : [];
  const sortClosure = sort === 'closure';
  const sortCfg = sortClosure
    ? { orderBy: CLOSURE_SORT_SQL, compare: compareClosureRows }
    : resolveSort({ sortBy, sortOrder }, REQ_SORT, 'updated_at', 'desc', { sql: '_rowid ASC', cmp: compareRowIdAsc });
  if (sortCfg.errors) return { errors: sortCfg.errors };
  const parts = entries.map((entry) => {
    const cte = requirementClosureCte(entry);
    const where = [];
    const params = [];
    applyQ(where, params, q, ['id', 'title', 'status', 'basis', 'impl_status', 'acceptance_raw', 'related', 'category']);
    if (kind) { where.push('kind = ?'); params.push(kind); }
    if (status) { where.push('status = ?'); params.push(status); }
    if (derived) { where.push('_derived_status = ?'); params.push(derived); }
    if (gapList.length) {
      const conds = gapList.map((g) => REQ_GAP_SQL[g]).filter(Boolean);
      where.push(conds.length ? `(${conds.join(' OR ')})` : '1 = 0');
    }
    const whereCond = where.join(' AND ');
    const whereSql = whereCond ? ` WHERE ${whereCond}` : '';
    const count = pGet(entry, `${cte.sql} SELECT COUNT(*) c FROM req_closed${whereSql}`, [...cte.params, ...params]).c || 0;
    return { entry, baseSql: cte.sql, baseParams: cte.params, whereSql: whereCond, whereParams: params, count };
  });

  const { list: rawList, total } = pagedPartsAcross(parts, paging, {
    orderBy: sortCfg.orderBy,
    compare: sortCfg.compare,
    selectSql: 'SELECT * FROM req_closed',
  });
  return pageResult(applySummary(enrichRequirementRows(rawList), 'requirement', summary), total, paging);
}

export function getRequirement(key, projectId) {
  const loc = getByKey('requirement', key, projectId);
  if (loc.errors) return locError(loc);
  const req = normalizeRequirement(loc.row);
  const entry = loc.entry;
  const planMap = {};
  for (const p of pAll(entry, 'SELECT id, title, status, priority, config FROM plan')) planMap[p.id] = p;
  hydratePlanConfigs(entry, planMap);
  const testStats = planTestStats(entry);
  const closure = requirementClosure(req, planMap, testStats);
  const plans = (req.plan_ids || []).map((pid) => {
    const p = planMap[pid];
    if (!p) return { id: pid, title: '', status: '', test_case_count: 0, test_run_total: 0, test_passed_total: 0 };
    const stat = testStats[pid] || {};
    return {
      id: p.id,
      title: p.title,
      status: p.status,
      priority: p.priority,
      test_case_count: planTestCaseTotal(p.config),
      test_run_total: stat.total || 0,
      test_passed_total: stat.passed || 0,
    };
  });
  const bugs = (req.bug_ids || []).map((bid) => {
    const b = pGet(entry, 'SELECT id, title, status, severity FROM bug WHERE id = ? LIMIT 1', [bid]);
    return b || { id: bid, title: '', status: '', severity: '' };
  });
  const acceptances = (req.acceptance_ids || []).map((akey) => {
    const a = pGet(entry, 'SELECT key, id, section, must, status FROM acceptance WHERE key = ? LIMIT 1', [akey]);
    return a || { key: akey, id: akey, section: '', must: '', status: '' };
  });
  // 计划验收用例 / 用例库用例组 / 测试记录：三类分别聚合，供需求详情与闭环明细弹窗直接展示
  const reqPlanIds = (req.plan_ids || []).filter((pid) => planMap[pid]);
  // 计划验收用例（plan.config.test_cases，含所属计划）——与用例库 test_groups 不是同一概念，两个都要给
  const testCases = [];
  const testCaseNotes = [];
  for (const pid of reqPlanIds) {
    const p = planMap[pid];
    const cfg = cfgObj(p.config);
    const list = Array.isArray(cfg.test_cases) ? cfg.test_cases : [];
    list.forEach((tc, i) => testCases.push({ plan_id: pid, plan_title: p.title || '', index: i, case: tc }));
    if (cfg.test_cases_note) testCaseNotes.push(String(cfg.test_cases_note));
  }
  const testGroupIds = req.test_group_ids || [];
  const testGroups = testGroupIds.map((gid) => {
    const g = pGet(entry, 'SELECT id, name, description FROM test_group WHERE id = ? LIMIT 1', [gid]);
    if (!g) return { id: gid, name: '', description: '', case_count: 0, cases: [] };
    const cases = pAll(entry, 'SELECT id, title, detail FROM test_case WHERE group_id = ? ORDER BY created_at ASC, id ASC', [gid]);
    return { ...g, case_count: cases.length, cases };
  });
  const testRuns = reqPlanIds.length
    ? pAll(entry,
      `SELECT id, plan_id, bug_id, kind, status, exit_code, duration_ms, started_at, finished_at
       FROM test_run WHERE plan_id IN (${reqPlanIds.map(() => '?').join(',')})
       ORDER BY started_at DESC LIMIT 100`, reqPlanIds)
      .map((r) => ({ ...r, plan_title: planMap[r.plan_id]?.title || '' }))
    : [];
  return {
    data: {
      ...req, ...closure, plans, bugs, acceptances,
      test_cases: testCases,
      test_cases_note: testCaseNotes.join('\n'),
      test_groups: testGroups,
      test_runs: testRuns,
    },
  };
}

// 变更留痕查询：requirement / acceptance 的字段级变更历史（派生表重建后唯一追溯途径）
export function getChangeLogs({ projectId, entity, entityKey } = {}) {
  if (!projectId || !entity || !entityKey) return { errors: [{ field: 'params', message: 'project_id / entity / entity_key 必填' }] };
  const entry = getProjectDb(projectId);
  if (!entry) return { errors: [{ field: 'project_id', message: '项目不存在' }] };
  const rows = pAll(entry,
    `SELECT id, entity, entity_key, entity_id, action, changes, operator, created_at
     FROM change_log WHERE project_id = ? AND entity = ? AND entity_key = ?
     ORDER BY created_at DESC, rowid DESC LIMIT 100`,
    [projectId, entity, entityKey]);
  return { data: rows.map((r) => ({ ...r, changes: parseJson(r.changes, []) })) };
}

// 需求 ↔ 用例组绑定：组 ID 必须存在且属于同一项目；去重保序（仅库内派生字段，不回写 Markdown）
function resolveRequirementTestGroupIds(entry, ids) {
  const pid = entry.project.id;
  const unique = [];
  for (const raw of ids) {
    const id = String(raw).trim();
    if (id && !unique.includes(id)) unique.push(id);
  }
  if (!unique.length) return { data: [] };
  const ph = unique.map(() => '?').join(',');
  const found = new Set(pAll(entry,
    `SELECT id FROM test_group WHERE project_id = ? AND id IN (${ph})`,
    [pid, ...unique]).map((r) => r.id));
  const invalid = unique.filter((id) => !found.has(id));
  if (invalid.length) {
    return { errors: [{ field: 'test_group_ids', message: `测试用例组不存在或不属于当前项目：${invalid.join('、')}` }] };
  }
  return { data: unique };
}

// 绑定前预校验（供组合写入在改动其它字段前先拦截非法组 ID）
export function checkRequirementTestGroupIds(projectId, ids) {
  const { entry, errors } = requireEntry(projectId);
  if (errors) return { errors };
  return resolveRequirementTestGroupIds(entry, Array.isArray(ids) ? ids : []);
}

// 合规写入点：PUT /api/requirements/:key/test-groups { project_id, test_group_ids }
export function setRequirementTestGroups(key, body) {
  body = body || {};
  const errors = validateRequirementTestGroups(body);
  if (errors.length) return { errors };
  const loc = getByKey('requirement', key, body.project_id);
  if (loc.errors) return locError(loc);
  const { entry, row } = loc;
  const resolved = resolveRequirementTestGroupIds(entry, body.test_group_ids);
  if (resolved.errors) return resolved;
  const newIds = resolved.data;
  const oldParsed = parseJson(row.test_group_ids, []);
  const oldRaw = JSON.stringify(Array.isArray(oldParsed) ? oldParsed : []);
  const newRaw = JSON.stringify(newIds);
  if (oldRaw !== newRaw) {
    pRun(entry, 'UPDATE requirement SET test_group_ids = ?, updated_at = ? WHERE key = ?', [newRaw, now(), key]);
    recordChangeLog(entry, {
      entity: 'requirement',
      entityKey: key,
      entityId: row.id,
      action: 'update',
      changes: [{ field: 'test_group_ids', old: oldRaw, new: newRaw }],
    });
  }
  return { data: normalizeRequirement(pGet(entry, 'SELECT * FROM requirement WHERE key = ?', [key])) };
}

// 需求归档 / 取消归档 / 人工核验 / 删除（常规运维操作）
export function setRequirementArchived(key, archived, projectId) {
  const loc = getByKey('requirement', key, projectId);
  if (loc.errors) return locError(loc);
  pRun(loc.entry, 'UPDATE requirement SET archived = ?, updated_at = ? WHERE key = ?', [archived ? 1 : 0, now(), key]);
  recordChangeLog(loc.entry, {
    entity: 'requirement', entityKey: key, entityId: loc.row.id,
    action: archived ? 'archive' : 'unarchive',
    changes: [{ field: 'archived', old: String(!archived), new: String(archived) }],
  });
  return { data: normalizeRequirement(pGet(loc.entry, 'SELECT * FROM requirement WHERE key = ?', [key])) };
}
// 批量归档 / 取消归档（逐条写库；不触发 Markdown 回写，归档是库内状态）
export function batchArchiveRequirements({ projectId, keys = [], archived = true } = {}) {
  const updated = [];
  const failed = [];
  for (const key of [...new Set((keys || []).map(String).filter(Boolean))]) {
    const r = setRequirementArchived(key, archived, projectId);
    if (r.errors) failed.push({ key, message: r.errors[0]?.message || '操作失败' });
    else updated.push(key);
  }
  return { data: { archived: !!archived, updated, failed } };
}

export function verifyRequirement(key, projectId) {
  const loc = getByKey('requirement', key, projectId);
  if (loc.errors) return locError(loc);
  pRun(loc.entry, 'UPDATE requirement SET verified_at = ?, updated_at = ? WHERE key = ?', [now(), now(), key]);
  recordChangeLog(loc.entry, {
    entity: 'requirement', entityKey: key, entityId: loc.row.id,
    action: 'verify', changes: [],
  });
  return { data: normalizeRequirement(pGet(loc.entry, 'SELECT * FROM requirement WHERE key = ?', [key])) };
}
// AI 意见落库（详情页可回显）
export function setRequirementAiOpinion(key, opinion, projectId) {
  const loc = getByKey('requirement', key, projectId);
  if (loc.errors) return locError(loc);
  pRun(loc.entry, 'UPDATE requirement SET ai_opinion = ?, updated_at = ? WHERE key = ?', [String(opinion || ''), now(), key]);
  recordChangeLog(loc.entry, {
    entity: 'requirement', entityKey: key, entityId: loc.row.id,
    action: 'ai_opinion', changes: [],
  });
  return { data: normalizeRequirement(pGet(loc.entry, 'SELECT * FROM requirement WHERE key = ?', [key])) };
}
export function deleteRequirement(key, projectId) {
  const loc = getByKey('requirement', key, projectId);
  if (loc.errors) return locError(loc);
  // 已承接计划 / 关联 Bug 的需求不能直接删除：删掉会让计划、测试记录与 Bug 失去上游关联，只能归档
  const row = normalizeRequirement(loc.row);
  const planIds = row.plan_ids || [];
  const bugIds = row.bug_ids || [];
  if (planIds.length || bugIds.length) {
    const refs = [];
    if (planIds.length) refs.push(`计划 ${planIds.join('、')}`);
    if (bugIds.length) refs.push(`Bug ${bugIds.join('、')}`);
    return {
      errors: [{
        field: 'requirement',
        message: `该需求已关联${refs.join('；')}，直接删除会断开关联；请改用「归档」保留闭环记录`,
      }],
    };
  }
  pRun(loc.entry, 'DELETE FROM requirement WHERE key = ?', [key]);
  return { data: { deleted: true } };
}
