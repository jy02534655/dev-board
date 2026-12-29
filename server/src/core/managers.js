// managers.js — 业务层：CRUD + 幂等（client_request_id）+ 模糊查询/分类/状态筛选
// 存储：注册库（project 表）+ 每项目独立本地库 <project>/.dev-board/dev-board.db
// 写操作全部经过 validation；REST 与 MCP 共用本层
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import crypto from 'node:crypto';
import {
  regAll, regGet, regRun, getProjectDb, listProjectDbs, closeProjectDbs,
  pAll, pGet, pRun, projectDataDir, now,
} from './db.js';
import {
  validateProject, validatePlan, validateBug, validateScript, validateLink,
  validateScriptRunOptions, validateManualVerification,
  validateTestGroup, validateTestCase, validateStage,
  ATTACHMENT_OWNER_TYPES, isValidCronExpr,
} from './validation.js';
import {
  planTestStats, planRequirementMap, planTestCaseTotal,
  requirementClosure, REQ_DERIVED_LABELS,
} from './closure.js';
import { initProjectConstraints } from './constraints.js';
import {
  loadPlanCases, replacePlanCases, deletePlanCases, countPlanCases, attachPlanCases, hydratePlanConfigs, stripConfigCases,
} from './planCases.js';
import { recordChangeLog } from './libraryWrite.js';

// ─── 通用辅助 ───
function genId(prefix) {
  // 强唯一 id：UUID 杜绝多人协作/合并时的撞号（时间戳+随机位理论可能撞）
  return `${prefix}_${crypto.randomUUID()}`;
}

function parseJson(text, fallback) {
  try {
    const v = JSON.parse(text);
    return v === null || v === undefined ? fallback : v;
  } catch {
    return fallback;
  }
}

// 分页：未传 page/limit 时返回全部（AI/MCP 场景不静默截断）；传了则下推到 SQL LIMIT/OFFSET
function hasPagingValue(v) {
  return v !== undefined && v !== null && v !== '';
}
function parsePaging({ page, limit } = {}) {
  if (!hasPagingValue(page) && !hasPagingValue(limit)) {
    return { paginated: false, page: 1, limit: null, offset: 0 };
  }
  const p = Math.max(1, parseInt(page, 10) || 1);
  const l = Math.max(1, parseInt(limit, 10) || 10);
  return { paginated: true, page: p, limit: l, offset: (p - 1) * l };
}

// 统一分页元数据：保留 list/total 兼容旧调用方，额外返回 page/page_size/total_pages/has_more
function pageResult(list, total, paging) {
  const t = Number(total || 0);
  if (!paging.paginated) {
    return {
      list, total: t, page: 1, page_size: t, total_pages: t > 0 ? 1 : 0,
      has_more: false, paginated: false,
    };
  }
  const totalPages = Math.ceil(t / paging.limit);
  return {
    list, total: t, page: paging.page, page_size: paging.limit,
    total_pages: totalPages, has_more: paging.page < totalPages, paginated: true,
  };
}

const compareCreatedDescIdAsc = (a, b) => (
  String(b.created_at || '').localeCompare(String(a.created_at || ''))
  || String(a.id || '').localeCompare(String(b.id || ''))
);
const compareStartedDescIdAsc = (a, b) => (
  String(b.started_at || '').localeCompare(String(a.started_at || ''))
  || String(a.id || '').localeCompare(String(b.id || ''))
);
const compareIdAsc = (a, b) => {
  const ia = String(a.id || a.key || '');
  const ib = String(b.id || b.key || '');
  return ia === ib ? 0 : (ia < ib ? -1 : 1);
};
const compareStageSort = (a, b) => (
  (Number(a.sort || 0) - Number(b.sort || 0))
  || String(a.created_at || '').localeCompare(String(b.created_at || ''))
  || String(a.id || '').localeCompare(String(b.id || ''))
);
// 跨库合并时 rowid 各自从 1 开始，同 rowid 再按项目 id / 主键兜底，保证顺序稳定
const compareRowIdAsc = (a, b) => (
  (Number(a._rowid || 0) - Number(b._rowid || 0))
  || (String(a.project_id || '') < String(b.project_id || '') ? -1 : String(a.project_id || '') > String(b.project_id || '') ? 1 : 0)
  || compareIdAsc(a, b)
);

// ─── 列表排序（sort_by / sort_order）───
// 每个列表声明可用字段：expr(SQL 表达式，NULL 用 COALESCE 兜底) / get(行取值) / type(string|number)。
// 同一份 spec 同时产出 SQL ORDER BY 与跨库合并 compare，保证单库/多库顺序一致。
function compareSortValues(a, b, type) {
  if (type === 'number') {
    const na = Number(a ?? 0);
    const nb = Number(b ?? 0);
    return na === nb ? 0 : (na < nb ? -1 : 1);
  }
  const sa = String(a ?? '');
  const sb = String(b ?? '');
  return sa === sb ? 0 : (sa < sb ? -1 : 1);
}
function resolveSort({ sortBy, sortOrder } = {}, spec, defaultField, defaultOrder = 'desc', tie = { sql: 'id ASC', cmp: compareIdAsc }) {
  const key = hasPagingValue(sortBy) ? String(sortBy).trim() : defaultField;
  const def = Object.prototype.hasOwnProperty.call(spec, key) ? spec[key] : null;
  if (!def) {
    return { errors: [{ field: 'sort_by', message: `不支持的排序字段「${key}」，可选：${Object.keys(spec).join(' / ')}` }] };
  }
  const rawOrder = hasPagingValue(sortOrder) ? String(sortOrder).trim().toLowerCase() : '';
  if (rawOrder && rawOrder !== 'asc' && rawOrder !== 'desc') {
    return { errors: [{ field: 'sort_order', message: 'sort_order 只能是 asc 或 desc' }] };
  }
  const order = rawOrder || (hasPagingValue(sortBy) ? 'desc' : defaultOrder);
  const dir = order === 'asc' ? 'ASC' : 'DESC';
  const tieSql = def.tie || tie.sql;
  const tieCmp = def.tieCmp || tie.cmp;
  const type = def.type || 'string';
  return {
    key,
    order,
    orderBy: `${def.expr} ${dir}, ${tieSql}`,
    compare: (a, b) => {
      const c = compareSortValues(def.get(a), def.get(b), type);
      if (c !== 0) return order === 'asc' ? c : -c;
      return tieCmp(a, b);
    },
  };
}

// JSON 文本列的安全表达式：坏 JSON / 非数组按 [] 处理，避免 json_each/json_type 抛错
const jsonArrayExpr = (col) => `CASE WHEN json_valid(${col}) THEN CASE WHEN json_type(${col}) = 'array' THEN ${col} ELSE '[]' END ELSE '[]' END`;
const jsonArrayLenExpr = (col) => `CASE WHEN json_valid(${col}) THEN CASE WHEN json_type(${col}) = 'array' THEN json_array_length(${col}) ELSE 0 END ELSE 0 END`;
// 计划验收用例计数：独立表 plan_test_case（不再从 plan.config JSON 列里数）
const configTestCaseCountExpr = (alias) => `(SELECT COUNT(*) FROM plan_test_case ptc WHERE ptc.plan_id = ${alias}.id)`;
// 配置对象取值：已 hydrate 的 plan.config 是对象，老数据/外部调用可能是 JSON 文本
const cfgObj = (c) => (c && typeof c === 'object' ? c : parseJson(c, {}));

// 多个项目库（不传 project_id）时的统一 SQL 分页：
// 单库直接 LIMIT/OFFSET；多库各取前 offset+limit 行按同一排序合并后切片（有界读取，不全表加载）
function pagedQueryAcross(entries, paging, { whereFor, countSql, selectSql, orderBy, compare }) {
  const all = [];
  let total = 0;
  const single = entries.length === 1;
  for (const entry of entries) {
    const { where, params } = whereFor(entry);
    const wherePart = where ? ` WHERE ${where}` : '';
    total += (pGet(entry, `${countSql}${wherePart}`, params).c || 0);
    if (paging.paginated) {
      if (single) {
        all.push(...pAll(entry, `${selectSql}${wherePart} ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
          [...params, paging.limit, paging.offset]));
      } else {
        all.push(...pAll(entry, `${selectSql}${wherePart} ORDER BY ${orderBy} LIMIT ?`,
          [...params, paging.offset + paging.limit]));
      }
    } else {
      all.push(...pAll(entry, `${selectSql}${wherePart} ORDER BY ${orderBy}`, params));
    }
  }
  if (!single) {
    all.sort(compare);
    if (paging.paginated) {
      return { list: all.slice(paging.offset, paging.offset + paging.limit), total, paging };
    }
  }
  return { list: all, total, paging };
}

// 多项目库 CTE 查询的分页排序：单库下推 LIMIT/OFFSET；多库各取前 offset+limit 行按同一 compare 合并后切片
// parts: [{ entry, baseSql, baseParams, whereSql?, whereParams?, count }]，selectSql 形如 'SELECT * FROM acc_rows'
function pagedPartsAcross(parts, paging, { orderBy, compare, selectSql }) {
  const all = [];
  let total = 0;
  const single = parts.length === 1;
  const need = paging.offset + paging.limit;
  for (const part of parts) {
    total += part.count;
    const wherePart = part.whereSql ? ` WHERE ${part.whereSql}` : '';
    const params = [...part.baseParams, ...(part.whereParams || [])];
    const sqlBase = `${part.baseSql} ${selectSql}${wherePart} ORDER BY ${orderBy}`;
    if (paging.paginated && single) {
      all.push(...pAll(part.entry, `${sqlBase} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]));
    } else if (paging.paginated) {
      all.push(...pAll(part.entry, `${sqlBase} LIMIT ?`, [...params, need]));
    } else {
      all.push(...pAll(part.entry, sqlBase, params));
    }
  }
  if (!single) {
    all.sort(compare);
    if (paging.paginated) return { list: all.slice(paging.offset, paging.offset + paging.limit), total };
  }
  return { list: all, total };
}

function escapeLike(term) {
  return String(term).replace(/[\\%_]/g, (m) => `\\${m}`);
}

// 多关键词 AND 模糊匹配：每个词命中任一列即可
function applyQ(where, params, q, columns) {
  if (!q || !String(q).trim()) return;
  const terms = String(q).trim().split(/\s+/).filter(Boolean).slice(0, 8);
  for (const term of terms) {
    const pat = `%${escapeLike(term)}%`;
    const clause = columns.map((c) => `${c} LIKE ? ESCAPE '\\'`).join(' OR ');
    where.push(`(${clause})`);
    for (let i = 0; i < columns.length; i++) params.push(pat);
  }
}

function sortRows(rows) {
  return rows.sort(compareCreatedDescIdAsc);
}

const normalizePlan = (r) => (r ? { ...r, config: parseJson(r.config, {}) } : r);

// 列表用的精简计划：config 只保留卡片展示需要的字段 + 各类计数（完整内容用 GET /plans/:id 取）
// requirementIds / testStat 用于在计划侧展示需求来源与闭环缺口（需求台账为唯一权威，反向查询得到）
function slimPlan(row, transferredBugCount = 0, requirementIds = [], testStat = {}, caseCount = null) {
  const p = normalizePlan(row);
  const c = (p.config && typeof p.config === 'object') ? p.config : {};
  const testRunTotal = testStat.total || 0;
  const testPassedTotal = testStat.passed || 0;
  const testCaseCount = caseCount === null || caseCount === undefined
    ? (Array.isArray(c.test_cases) ? c.test_cases.length : 0) : caseCount;
  const gaps = [];
  if (!requirementIds.length) gaps.push('no_requirement');
  if (!testCaseCount) gaps.push('no_test_case');
  if (!testRunTotal) gaps.push('no_test_record');
  if (testRunTotal && !testPassedTotal) gaps.push('no_pass');
  // 已完成但最新一次测试是失败：说明改动后又坏了，需要重开或补记录
  if (p.status === 'done' && testStat.last_status === 'failed') gaps.push('last_run_failed');
  return {
    ...p,
    config: {
      summary: c.summary || '',
      acceptance: c.acceptance || '',
      linked_bugs: Array.isArray(c.linked_bugs) ? c.linked_bugs : [],
      fields: Array.isArray(c.fields) ? c.fields : [],
    },
    checklist_count: Array.isArray(c.checklist) ? c.checklist.length : 0,
    test_case_count: testCaseCount,
    config_count: Array.isArray(c.configs?.tables) ? c.configs.tables.length : 0,
    doc_count: (c.docs && typeof c.docs === 'object' && !Array.isArray(c.docs)) ? Object.keys(c.docs).length : 0,
    transferred_bug_count: transferredBugCount,
    requirement_ids: requirementIds,
    requirement_count: requirementIds.length,
    test_run_total: testRunTotal,
    test_passed_total: testPassedTotal,
    last_test_status: testStat.last_status || '',
    last_test_at: testStat.last_at || '',
    closure_gaps: gaps,
  };
}
const normalizeBug = (r) => (r ? {
  ...r,
  related_bugs: parseJson(r.related_bugs, []),
  fix_info: parseJson(r.fix_info, {}),
  focus: !!r.focus,
  archived: !!r.archived,
  verified_at: r.verified_at || null,
  ai_opinion: r.ai_opinion || '',
} : r);
const normalizeScript = (r) => (r ? { ...r, params: parseJson(r.params, {}), secret_params: parseJson(r.secret_params, []), schedule: r.schedule || '', retry_policy: parseJson(r.retry_policy, {}), notify: parseJson(r.notify, {}), params_schema: parseJson(r.params_schema, []), profiles: parseJson(r.profiles, []), tags: parseJson(r.tags, []) } : r);
// 执行记录：解析 summary JSON 供详情/对比接口直接使用
const normalizeRun = (r) => (r ? { ...r, summary: parseJson(r.summary, {}), script_snapshot: parseJson(r.script_snapshot, {}), env_fingerprint: parseJson(r.env_fingerprint, {}), params_json: parseJson(r.params_json, {}) } : r);

// 在指定项目库或全部项目库中定位一条记录；省略 projectId 时若命中多个项目必须报歧义，避免读错数据
function ambiguousMatchError(id, matches) {
  const names = matches.map((m) => m.entry.project.name || m.entry.project.id).join('、');
  return {
    errors: [{ field: 'project_id', message: `记录 ${id} 在多个项目中存在（${names}），请指定 project_id` }],
    ambiguous: true,
  };
}
const locError = (loc) => ({ errors: loc.errors, ...(loc.ambiguous ? { ambiguous: true } : {}) });

// 实体不存在时的行动导向提示：告诉调用方去哪拿合法 ID（AI/Agent 据此可自行纠正）
const ENTITY_LIST_HINTS = {
  plan: '可用 list_plans 获取合法计划编号',
  bug: '可用 list_bugs 获取合法 Bug 编号',
  script: '可用 list_scripts 获取合法脚本编号',
  test_run: '可用 list_test_runs 获取合法执行记录编号',
  link: '可用 list_links 获取合法关联编号',
  doc: '可用 list_docs 获取合法文档编号',
  acceptance: '可用 list_acceptance 获取合法验收编号',
  requirement: '可用 list_requirements 获取合法需求编号',
  test_group: '可用 list_test_groups 获取合法用例组编号',
  test_case: '可用 list_test_cases 获取合法用例编号',
};
function notFoundError(table, id) {
  const hint = ENTITY_LIST_HINTS[table] ? `（${ENTITY_LIST_HINTS[table]}）` : '';
  return { errors: [{ field: 'id', message: `记录 ${id} 不存在${hint}` }], notFound: true };
}

function locate(table, id, projectId) {
  if (projectId) {
    const entry = getProjectDb(projectId);
    if (!entry) return { errors: [{ field: 'project_id', message: '项目不存在' }] };
    const row = pGet(entry, `SELECT * FROM ${table} WHERE id = ?`, [id]);
    if (!row) return notFoundError(table, id);
    return { entry, row };
  }
  const matches = [];
  for (const entry of listProjectDbs()) {
    const row = pGet(entry, `SELECT * FROM ${table} WHERE id = ?`, [id]);
    if (row) matches.push({ entry, row });
  }
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) return ambiguousMatchError(id, matches);
  return notFoundError(table, id);
}

function requireEntry(projectId) {
  const entry = getProjectDb(projectId);
  if (!entry) return { errors: [{ field: 'project_id', message: '项目不存在' }] };
  return { entry };
}

function findByIdempotencyKey(entry, table, key) {
  if (!key) return null;
  return pGet(entry, `SELECT * FROM ${table} WHERE client_request_id = ?`, [key]);
}

function dirExists(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}

// ─── project（注册库） ───
function withCounts(project) {
  let planCount = 0, bugCount = 0, scriptCount = 0;
  const planStatusCounts = {}, bugStatusCounts = {};
  try {
    const entry = getProjectDb(project.id);
    if (entry) {
      planCount = pGet(entry, 'SELECT COUNT(*) c FROM plan').c;
      bugCount = pGet(entry, 'SELECT COUNT(*) c FROM bug').c;
      scriptCount = pGet(entry, 'SELECT COUNT(*) c FROM script').c;
      for (const r of pAll(entry, 'SELECT status, COUNT(*) c FROM plan GROUP BY status')) planStatusCounts[r.status] = r.c;
      for (const r of pAll(entry, 'SELECT status, COUNT(*) c FROM bug GROUP BY status')) bugStatusCounts[r.status] = r.c;
    }
  } catch { /* 项目目录不可用时不阻塞列表 */ }
  return { ...project, planCount, bugCount, scriptCount, planStatusCounts, bugStatusCounts };
}

const PROJECT_SORT = {
  created_at: { expr: "COALESCE(created_at, '')", get: (r) => r.created_at || '' },
  name: { expr: "COALESCE(name, '')", get: (r) => r.name || '' },
  id: { expr: "COALESCE(id, '')", get: (r) => r.id || '' },
};
export function listProjects({ sortBy, sortOrder, page, limit } = {}) {
  const paging = parsePaging({ page, limit });
  const sort = resolveSort({ sortBy, sortOrder }, PROJECT_SORT, 'created_at', 'desc');
  if (sort.errors) return { errors: sort.errors };
  const total = regGet('SELECT COUNT(*) c FROM project').c || 0;
  const sql = `SELECT * FROM project ORDER BY ${sort.orderBy}`
    + (paging.paginated ? ' LIMIT ? OFFSET ?' : '');
  const rows = regAll(sql, paging.paginated ? [paging.limit, paging.offset] : []).map(withCounts);
  return pageResult(rows, total, paging);
}
export function getProject(id) {
  const p = regGet('SELECT * FROM project WHERE id = ?', [id]);
  if (!p) return { errors: [{ field: 'id', message: '项目不存在' }] };
  return { data: withCounts(p) };
}
export function createProject(body) {
  const errors = validateProject(body);
  if (errors.length) return { errors };
  const projectPath = path.resolve(body.path);
  if (!dirExists(projectPath)) return { errors: [{ field: 'path', message: '项目目录不存在或不是目录' }] };
  const existing = regGet('SELECT * FROM project WHERE client_request_id = ?', [body.client_request_id || null]);
  if (body.client_request_id && existing) {
    const constraints = initProjectConstraints(existing.path);
    return { data: withCounts(existing), constraints };
  }
  const dup = regGet('SELECT * FROM project WHERE path = ?', [projectPath]);
  if (dup) return { errors: [{ field: 'path', message: `该目录已登记为项目「${dup.name}」` }] };
  const id = genId('proj');
  regRun(
    'INSERT INTO project (id, name, path, created_at, client_request_id) VALUES (?, ?, ?, ?, ?)',
    [id, body.name, projectPath, now(), body.client_request_id || null],
  );
  const project = regGet('SELECT * FROM project WHERE id = ?', [id]);
  getProjectDb(id); // 立即在项目目录下创建 .dev-board/
  // 自动写入通用硬约束到项目 AGENTS.md + 创建需求台账/验收清单骨架
  const constraintResult = initProjectConstraints(projectPath);
  return { data: withCounts(project), constraints: constraintResult };
}
export function updateProject(id, body) {
  const errors = validateProject(body, { partial: true });
  if (errors.length) return { errors };
  const existing = regGet('SELECT * FROM project WHERE id = ?', [id]);
  if (!existing) return { errors: [{ field: 'id', message: '项目不存在' }] };
  let nextPath = existing.path;
  if (body.path !== undefined) {
    nextPath = path.resolve(body.path);
    if (!dirExists(nextPath)) return { errors: [{ field: 'path', message: '项目目录不存在或不是目录' }] };
    const dup = regGet('SELECT * FROM project WHERE path = ? AND id <> ?', [nextPath, id]);
    if (dup) return { errors: [{ field: 'path', message: `该目录已登记为项目「${dup.name}」` }] };
  }
  const nextName = body.name !== undefined ? body.name : existing.name;
  regRun('UPDATE project SET name = ?, path = ? WHERE id = ?', [nextName, nextPath, id]);
  closeProjectDbs(id);
  runSlots.delete(id);
  // 路径变更后，把最新通用约束同步到新目录的 AGENTS.md
  const constraints = nextPath !== existing.path ? initProjectConstraints(nextPath) : undefined;
  return { data: withCounts(regGet('SELECT * FROM project WHERE id = ?', [id])), ...(constraints ? { constraints } : {}) };
}
export function deleteProject(id) {
  const existing = regGet('SELECT * FROM project WHERE id = ?', [id]);
  if (!existing) return { errors: [{ field: 'id', message: '项目不存在' }] };
  clearRunLockTimer(id);
  try { fs.rmSync(path.join(projectDataDir(existing.path), 'runs.lock'), { force: true }); } catch { /* ignore */ }
  regRun('DELETE FROM project WHERE id = ?', [id]);
  closeProjectDbs(id);
  runSlots.delete(id);
  // 本地数据目录 <project>/.dev-board 保留，避免误删项目现场数据
  return { data: { deleted: true, dataDir: projectDataDir(existing.path) } };
}

// ─── plan ───
const PLAN_SEARCH_COLS = ['id', 'title', 'category', 'config'];

function planEntries(projectId) {
  if (projectId) {
    const entry = getProjectDb(projectId);
    return entry ? [entry] : [];
  }
  return listProjectDbs();
}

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
  const plans = pAll(entry, 'SELECT id, title, status, priority FROM plan WHERE stage_id = ? ORDER BY created_at ASC, id ASC', [id]);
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

// ─── 项目进度报表：按阶段汇总计划完成度 + 总体（传统项目管理口径） ───
// 里程碑/阶段门：阶段作为里程碑，状态 未启动/进行中/已完成
// 加权完成度：按计划优先级权重（P0=3,P1=2,P2=1,P3=0.5）算，比简单 done/total 更真实
// 时间线：阶段创建时间 + 阶段内计划时间跨度，供前端甘特式展示
const PRIORITY_WEIGHT = { P0: 3, P1: 2, P2: 1, P3: 0.5 };
function planWeight(p) {
  return PRIORITY_WEIGHT[p.priority] ?? 1;
}
function milestoneStatus(stat) {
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
  const gapLabels = { no_plan: '未承接（没有计划）', no_test_case: '缺用例组', no_test_record: '缺测试记录', no_pass: '测试未通过', no_acceptance: '缺验收编号', done_without_pass: '完成但未通过测试' };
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

// ─── bug ───
const BUG_SEARCH_COLS = ['id', 'title', 'description', 'actual', 'expected', 'code_location', 'source', 'steps', 'type', 'raw_md'];

// 缩略图只认位图，不含 svg（svg 内联存在脚本执行风险，见安全评估 2.2）
const IMAGE_FILE_RE = /\.(png|jpe?g|gif|webp|bmp)$/i;
// 图片引用：既支持 ![](x.png)，也支持把截图当普通链接写的 [说明](x.png)
const MD_LINK_RE = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

// 卡片媒体摘要：已上传附件 + 正文 Markdown 引用的图片（相对 docs/bugs/<类型>/ 解析）
// 列表接口直接带上，避免卡片逐条再请求；缩略图走 /api/attachments/:id/file 与 /api/files/raw
function attachBugMedia(list) {
  if (!Array.isArray(list) || !list.length) return;
  const byProject = new Map();
  for (const row of list) {
    if (!byProject.has(row.project_id)) byProject.set(row.project_id, []);
    byProject.get(row.project_id).push(row);
  }
  for (const [pid, rows] of byProject) {
    const entry = getProjectDb(pid);
    if (!entry) continue;
    const ids = rows.map((r) => r.id);
    const ph = ids.map(() => '?').join(',');
    const atts = pAll(entry,
      `SELECT id, owner_id, filename, size FROM attachment WHERE owner_type = 'bug' AND owner_id IN (${ph}) ORDER BY created_at ASC`, ids);
    const byOwner = new Map();
    for (const a of atts) {
      if (!byOwner.has(a.owner_id)) byOwner.set(a.owner_id, []);
      byOwner.get(a.owner_id).push({
        id: a.id, name: a.filename, size: a.size, is_image: IMAGE_FILE_RE.test(a.filename),
        url: `/api/attachments/${a.id}/file`, download_url: `/api/attachments/${a.id}/download`,
      });
    }
    const root = path.resolve(entry.project.path);
    for (const row of rows) {
      const attachments = byOwner.get(row.id) || [];
      const images = [];
      const text = [row.steps, row.description, row.actual, row.expected, row.raw_md].filter(Boolean).join('\n');
      for (const m of text.matchAll(MD_LINK_RE)) {
        const ref = m[1].trim();
        if (!IMAGE_FILE_RE.test(ref)) continue;
        if (/^https?:/i.test(ref) || images.some((x) => x.ref === ref)) continue;
        const cands = [path.resolve(root, 'docs', 'bugs', row.type || '', ref), path.resolve(root, ref)];
        const abs = cands.find((p) => p.startsWith(root + path.sep) && IMAGE_FILE_RE.test(p) && fs.existsSync(p));
        if (!abs) continue;
        const rel = path.relative(root, abs).split(path.sep).join('/');
        images.push({
          ref, name: path.basename(abs), is_image: true,
          url: `/api/files/raw?project_id=${encodeURIComponent(pid)}&path=${encodeURIComponent(rel)}`,
        });
      }
      row.attachments = attachments;
      row.attachment_count = attachments.length;
      row.images = images;
    }
  }
}

const BUG_SEVERITY_RANK = { critical: 0, high: 1, normal: 2, low: 3 };
const BUG_SORT = {
  created_at: { expr: "COALESCE(b.created_at, '')", get: (r) => r.created_at || '' },
  updated_at: { expr: "COALESCE(b.updated_at, b.created_at, '')", get: (r) => r.updated_at || r.created_at || '' },
  title: { expr: "COALESCE(b.title, '')", get: (r) => r.title || '' },
  type: { expr: "COALESCE(b.type, '')", get: (r) => r.type || '' },
  status: { expr: "COALESCE(b.status, '')", get: (r) => r.status || '' },
  severity: {
    expr: "CASE b.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 WHEN 'low' THEN 3 ELSE 9 END",
    get: (r) => BUG_SEVERITY_RANK[r.severity] ?? 9,
    type: 'number',
  },
  focus: { expr: 'COALESCE(b.focus, 0)', get: (r) => Number(r.focus || 0), type: 'number' },
  id: { expr: "COALESCE(b.id, '')", get: (r) => r.id || '' },
};
export function listBugs({ projectId, planId, q, category, status, severity, focus, archived, summary, sortBy, sortOrder, page, limit } = {}) {
  const paging = parsePaging({ page, limit });
  const sort = resolveSort({ sortBy, sortOrder }, BUG_SORT, 'created_at', 'desc');
  if (sort.errors) return { errors: sort.errors };
  const entries = planEntries(projectId);
  const whereFor = (entry) => {
    const where = ['b.project_id = ?'];
    const params = [entry.project.id];
    if (planId) { where.push('b.plan_id = ?'); params.push(planId); }
    if (category) { where.push('b.type = ?'); params.push(category); }
    if (status) { where.push('b.status = ?'); params.push(status); }
    if (severity) { where.push('b.severity = ?'); params.push(severity); }
    if (focus !== undefined && focus !== null && focus !== '') {
      const f = focus === true || focus === 1 || focus === '1' || focus === 'true';
      where.push('b.focus = ?'); params.push(f ? 1 : 0);
    }
    if (archived === 'all' || archived === 'any') {
      // 显式要求展示全部（含归档）；默认只返回未归档 Bug
    } else if (archived === undefined || archived === null || archived === '') {
      where.push('b.archived = ?');
      params.push(0);
    } else {
      const a = archived === true || archived === 1 || archived === '1' || archived === 'true';
      where.push('b.archived = ?');
      params.push(a ? 1 : 0);
    }
    applyQ(where, params, q, BUG_SEARCH_COLS.map((c) => `b.${c}`));
    return { where: where.join(' AND '), params };
  };
  const { list: rawList, total, paging: pg } = pagedQueryAcross(entries, paging, {
    whereFor,
    countSql: 'SELECT COUNT(*) c FROM bug b',
    selectSql: 'SELECT b.* FROM bug b',
    orderBy: sort.orderBy,
    compare: sort.compare,
  });
  const list = rawList.map(normalizeBug);
  attachBugMedia(list);
  // 卡片直接带出关联计划（编号 + 标题 + 状态），避免只显示计划编号看不出是什么
  const planCache = new Map();
  for (const row of list) {
    if (!row.plan_id) continue;
    const cacheKey = `${row.project_id}:${row.plan_id}`;
    if (!planCache.has(cacheKey)) {
      const entry = getProjectDb(row.project_id);
      const plan = entry ? pGet(entry, 'SELECT id, title, status FROM plan WHERE id = ?', [row.plan_id]) : null;
      planCache.set(cacheKey, plan ? { id: plan.id, title: plan.title, status: plan.status } : null);
    }
    const plan = planCache.get(cacheKey);
    if (plan) row.linked_plan = plan;
  }
  return pageResult(applySummary(list, 'bug', summary), total, pg);
}

export function getBugCategories({ projectId } = {}) {
  const set = new Set();
  for (const entry of planEntries(projectId)) {
    for (const r of pAll(entry, "SELECT DISTINCT type FROM bug WHERE type <> '' ORDER BY type")) set.add(r.type);
  }
  return [...set];
}

// 按状态统计 Bug 数量（支持 q/category/severity/focus 过滤，不含 status，供状态 tab 标签计数）
export function getBugStatusCounts({ projectId, planId, q, category, severity, focus } = {}) {
  const counts = {};
  let total = 0;
  let archived = 0;
  for (const entry of planEntries(projectId)) {
    const where = ['project_id = ?'];
    const params = [entry.project.id];
    if (planId) { where.push('plan_id = ?'); params.push(planId); }
    if (category) { where.push('type = ?'); params.push(category); }
    if (severity) { where.push('severity = ?'); params.push(severity); }
    if (focus !== undefined && focus !== null && focus !== '') {
      const f = focus === true || focus === 1 || focus === '1' || focus === 'true';
      where.push('focus = ?'); params.push(f ? 1 : 0);
    }
    applyQ(where, params, q, BUG_SEARCH_COLS);
    // 已归档单独计数：状态 tab 只统计未归档 Bug，归档 tab 单独展示，避免归档后仍混在正常列表
    archived += Number(pGet(entry, `SELECT COUNT(*) c FROM bug WHERE ${where.join(' AND ')} AND archived = 1`, params)?.c || 0);
    for (const r of pAll(entry, `SELECT status, COUNT(*) c FROM bug WHERE ${where.join(' AND ')} AND archived = 0 GROUP BY status`, params)) {
      counts[r.status || ''] = (counts[r.status || ''] || 0) + r.c;
      total += r.c;
    }
  }
  return { total, counts, archived };
}

export function getBug(id, projectId) {
  const loc = locate('bug', id, projectId);
  if (loc.errors) return locError(loc);
  const data = normalizeBug(loc.row);
  // 转需求的 Bug 带上关联计划的状态/标题，供前端展示「需求是否完成」
  if (data.plan_id) {
    const plan = pGet(loc.entry, 'SELECT id, title, status FROM plan WHERE id = ?', [data.plan_id]);
    if (plan) data.linked_plan = { id: plan.id, title: plan.title, status: plan.status };
  }
  return { data };
}

export function createBug(body) {
  const errors = validateBug(body);
  if (errors.length) return { errors };
  const { entry, errors: pErr } = requireEntry(body.project_id);
  if (pErr) return { errors: pErr };
  if (body.plan_id) {
    const plan = pGet(entry, 'SELECT id FROM plan WHERE id = ?', [body.plan_id]);
    if (!plan) return { errors: [{ field: 'plan_id', message: '关联计划不存在' }] };
  }
  const dup = findByIdempotencyKey(entry, 'bug', body.client_request_id);
  if (dup) return { data: normalizeBug(dup) };
  const id = genId('bug');
  const initStatus = body.status || 'open';
  const initAiFixedAt = initStatus === 'fixed' ? now() : null;
  pRun(entry,
    `INSERT INTO bug (id, project_id, plan_id, title, type, description, steps, actual, expected, code_location, source,
       related_bugs, fix_info, env, severity, status, focus, focus_reason, raw_md, ai_fixed_at, created_at, updated_at, client_request_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, entry.project.id, body.plan_id || null, body.title, body.type || '', body.description || '',
      body.steps || '', body.actual || '', body.expected || '', body.code_location || '', body.source || '',
      JSON.stringify(body.related_bugs || []), JSON.stringify(body.fix_info || {}), body.env || '',
      body.severity || 'normal', initStatus, body.focus ? 1 : 0, body.focus_reason || '',
      body.raw_md || '', initAiFixedAt, now(), now(), body.client_request_id || null]);
  return { data: normalizeBug(pGet(entry, 'SELECT * FROM bug WHERE id = ?', [id])) };
}

export function updateBug(id, body) {
  const errors = validateBug(body, { partial: true });
  if (errors.length) return { errors };
  const loc = locate('bug', id, body.project_id);
  if (loc.errors) return locError(loc);
  const { entry, row: existing } = loc;
  const next = { ...existing };
  const assign = ['title', 'type', 'description', 'steps', 'actual', 'expected', 'code_location', 'source', 'env', 'severity', 'status', 'focus_reason', 'raw_md'];
  for (const k of assign) if (body[k] !== undefined) next[k] = body[k];
  if (body.plan_id !== undefined) next.plan_id = body.plan_id || null;
  if (body.focus !== undefined) next.focus = body.focus ? 1 : 0;
  if (body.related_bugs !== undefined) next.related_bugs = JSON.stringify(body.related_bugs);
  if (body.fix_info !== undefined) next.fix_info = JSON.stringify(body.fix_info);
  if (next.plan_id) {
    const plan = pGet(entry, 'SELECT id FROM plan WHERE id = ?', [next.plan_id]);
    if (!plan) return { errors: [{ field: 'plan_id', message: '关联计划不存在' }] };
  }
  // 仅在本次请求试图进入/维持无效 transferred（显式改成 transferred，或把 transferred Bug 的 plan_id 清空）时拒绝；
  // 已有 transferred 但 plan_id 为空的存量异常记录允许其它字段部分更新，避免被“冻结”。
  const entersTransferred = body.status === 'transferred' && existing.status !== 'transferred';
  const clearsPlanForTransferred = body.plan_id !== undefined && !next.plan_id
    && (body.status === 'transferred' || (body.status === undefined && existing.status === 'transferred'));
  if ((entersTransferred || clearsPlanForTransferred) && !next.plan_id) {
    return { errors: [{ field: 'plan_id', message: 'status 为 transferred 时 plan_id 必填' }] };
  }
  next.updated_at = now();
  // 状态进入 fixed 时自动记录 ai_fixed_at（仅首次，避免重复覆盖）
  if (body.status === 'fixed' && existing.status !== 'fixed' && !existing.ai_fixed_at) {
    next.ai_fixed_at = now();
  }
  pRun(entry,
    `UPDATE bug SET plan_id = ?, title = ?, type = ?, description = ?, steps = ?, actual = ?, expected = ?,
       code_location = ?, source = ?, related_bugs = ?, fix_info = ?, env = ?, severity = ?, status = ?,
       focus = ?, focus_reason = ?, raw_md = ?, ai_fixed_at = ?, updated_at = ? WHERE id = ?`,
    [next.plan_id, next.title, next.type, next.description, next.steps, next.actual, next.expected,
      next.code_location, next.source, next.related_bugs, next.fix_info, next.env, next.severity, next.status,
      next.focus, next.focus_reason, next.raw_md || '', next.ai_fixed_at || null, next.updated_at, id]);
  // 状态流转留痕（open → fixed → verified/closed / transferred 等）
  if (body.status !== undefined && body.status !== existing.status) {
    recordChangeLog(entry, {
      entity: 'bug', entityKey: id, entityId: id, action: 'status',
      changes: [{ field: 'status', old: existing.status, new: next.status }],
    });
  }
  return { data: normalizeBug(pGet(entry, 'SELECT * FROM bug WHERE id = ?', [id])) };
}

export function deleteBug(id, projectId) {
  const loc = locate('bug', id, projectId);
  if (loc.errors) return locError(loc);
  const { entry } = loc;
  const atts = pAll(entry, "SELECT * FROM attachment WHERE owner_type = 'bug' AND owner_id = ?", [id]);
  entry.db.exec('BEGIN');
  try {
    pRun(entry, "DELETE FROM link WHERE source_type = 'bug' AND source_id = ?", [id]);
    pRun(entry, 'DELETE FROM test_run WHERE bug_id = ?', [id]);
    pRun(entry, "DELETE FROM attachment WHERE owner_type = 'bug' AND owner_id = ?", [id]);
    pRun(entry, "DELETE FROM change_log WHERE entity = 'bug' AND entity_key = ?", [id]);
    pRun(entry, 'DELETE FROM bug WHERE id = ?', [id]);
    entry.db.exec('COMMIT');
  } catch (err) {
    entry.db.exec('ROLLBACK');
    throw err;
  }
  for (const a of atts) safeUnlink(a.path);
  return { data: { deleted: true } };
}

// Bug 归档 / 取消归档 / 人工核验
export function setBugArchived(id, archived, projectId) {
  const loc = locate('bug', id, projectId);
  if (loc.errors) return locError(loc);
  pRun(loc.entry, 'UPDATE bug SET archived = ?, updated_at = ? WHERE id = ?', [archived ? 1 : 0, now(), id]);
  recordChangeLog(loc.entry, {
    entity: 'bug', entityKey: id, entityId: id,
    action: archived ? 'archive' : 'unarchive',
    changes: [{ field: 'archived', old: String(!archived), new: String(archived) }],
  });
  return { data: normalizeBug(pGet(loc.entry, 'SELECT * FROM bug WHERE id = ?', [id])) };
}
export function verifyBug(id, projectId) {
  const loc = locate('bug', id, projectId);
  if (loc.errors) return locError(loc);
  pRun(loc.entry, 'UPDATE bug SET verified_at = ?, updated_at = ? WHERE id = ?', [now(), now(), id]);
  recordChangeLog(loc.entry, { entity: 'bug', entityKey: id, entityId: id, action: 'verify', changes: [] });
  return { data: normalizeBug(pGet(loc.entry, 'SELECT * FROM bug WHERE id = ?', [id])) };
}
// AI 意见落库（详情页可回显）
export function setBugAiOpinion(id, opinion, projectId) {
  const loc = locate('bug', id, projectId);
  if (loc.errors) return locError(loc);
  pRun(loc.entry, 'UPDATE bug SET ai_opinion = ?, updated_at = ? WHERE id = ?', [String(opinion || ''), now(), id]);
  recordChangeLog(loc.entry, { entity: 'bug', entityKey: id, entityId: id, action: 'ai_opinion', changes: [] });
  return { data: normalizeBug(pGet(loc.entry, 'SELECT * FROM bug WHERE id = ?', [id])) };
}

// ─── script ───
// 脚本卡片「最近一次执行」：一次窗口函数查询拿当前页脚本各自的最新 run（仅取展示需要的列）
function latestRunsForScripts(entry, scriptIds) {
  const ids = [...new Set(scriptIds.filter(Boolean))];
  if (!ids.length) return new Map();
  const placeholders = ids.map(() => '?').join(',');
  const rows = pAll(entry,
    `SELECT id, script_id, status, duration_ms, started_at, finished_at
       FROM (
         SELECT tr.id, tr.script_id, tr.status, tr.duration_ms, tr.started_at, tr.finished_at,
                ROW_NUMBER() OVER (PARTITION BY tr.script_id ORDER BY tr.started_at DESC, tr.id DESC) AS rn
         FROM test_run tr WHERE tr.script_id IN (${placeholders})
       ) WHERE rn = 1`,
    ids);
  const map = new Map();
  for (const r of rows) map.set(r.script_id, { id: r.id, status: r.status, duration_ms: r.duration_ms, started_at: r.started_at, finished_at: r.finished_at });
  return map;
}

const SCRIPT_SORT = {
  created_at: { expr: "COALESCE(s.created_at, '')", get: (r) => r.created_at || '' },
  updated_at: { expr: "COALESCE(s.updated_at, s.created_at, '')", get: (r) => r.updated_at || r.created_at || '' },
  name: { expr: "COALESCE(s.name, '')", get: (r) => r.name || '' },
  type: { expr: "COALESCE(s.type, '')", get: (r) => r.type || '' },
  id: { expr: "COALESCE(s.id, '')", get: (r) => r.id || '' },
};
export function listScripts({ projectId, q, type, regex, includeLatestRun = false, summary, sortBy, sortOrder, page, limit } = {}) {
  const paging = parsePaging({ page, limit });
  const sort = resolveSort({ sortBy, sortOrder }, SCRIPT_SORT, 'created_at', 'desc');
  if (sort.errors) return { errors: sort.errors };
  const entries = planEntries(projectId);
  const makeWhere = (entry, alias = 's') => {
    const where = [`${alias}.project_id = ?`];
    const params = [entry.project.id];
    applyQ(where, params, q, ['name', 'command', 'type', 'description'].map((c) => `${alias}.${c}`));
    if (type) { where.push(`(${alias}.type = ? OR ${alias}.tags LIKE ?)`); params.push(type, `"%"${type}"%"`); }
    return { where: where.join(' AND '), params };
  };
  // 意图正则收窄：正则语义无法直接下推 SQLite，先用 SQL 做 q/type 预筛，再在内存做正则匹配并分页
  if (regex) {
    let re;
    try { re = new RegExp(regex, 'i'); } catch { return pageResult([], 0, paging); }
    const rows = [];
    for (const entry of entries) {
      const w = makeWhere(entry);
      rows.push(...pAll(entry,
        `SELECT s.* FROM script s WHERE ${w.where} ORDER BY ${sort.orderBy}`, w.params)
        .map(normalizeScript));
    }
    rows.sort(sort.compare);
    const filtered = rows.filter((s) => re.test(s.name || '') || re.test(s.command || '') || re.test(s.description || '') || re.test(s.type || ''));
    const list = paging.paginated ? filtered.slice(paging.offset, paging.offset + paging.limit) : filtered;
    return pageResult(list, filtered.length, paging);
  }
  const { list: rawList, total, paging: pg } = pagedQueryAcross(entries, paging, {
    whereFor: (entry) => makeWhere(entry),
    countSql: 'SELECT COUNT(*) c FROM script s',
    selectSql: 'SELECT s.* FROM script s',
    orderBy: sort.orderBy,
    compare: sort.compare,
  });
  const list = rawList.map(normalizeScript);
  if (includeLatestRun) {
    // 按项目聚合当前页脚本的最近一次执行（只查涉及的项目库）
    const byProject = new Map();
    for (const s of list) {
      if (!byProject.has(s.project_id)) byProject.set(s.project_id, []);
      byProject.get(s.project_id).push(s.id);
    }
    for (const [pid, ids] of byProject) {
      const entry = getProjectDb(pid);
      if (!entry) continue;
      const latest = latestRunsForScripts(entry, ids);
      for (const s of list) if (s.project_id === pid) s.latest_run = latest.get(s.id) || null;
    }
  }
  return pageResult(applySummary(list, 'script', summary), total, pg);
}
export function getScript(id, projectId) {
  const loc = locate('script', id, projectId);
  if (loc.errors) return locError(loc);
  return { data: normalizeScript(loc.row) };
}
export function createScript(body) {
  const errors = validateScript(body);
  if (errors.length) return { errors };
  const { entry, errors: pErr } = requireEntry(body.project_id);
  if (pErr) return { errors: pErr };
  const dup = findByIdempotencyKey(entry, 'script', body.client_request_id);
  if (dup) return { data: normalizeScript(dup) };
  const id = genId('script');
  pRun(entry,
    `INSERT INTO script (id, project_id, name, type, command, description, params, timeout, gate, secret_params, schedule, retry_policy, notify, params_schema, profiles, tags, created_at, updated_at, client_request_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, entry.project.id, body.name, body.type, body.command, body.description || '', JSON.stringify(body.params || {}),
      body.timeout || 300, body.gate || 'none', JSON.stringify(body.secret_params || []),
      body.schedule ? (typeof body.schedule === 'string' ? body.schedule : JSON.stringify(body.schedule)) : '', JSON.stringify(body.retry_policy || {}), JSON.stringify(body.notify || {}),
      JSON.stringify(body.params_schema || []), JSON.stringify(body.profiles || []), JSON.stringify(body.tags || []), now(), now(), body.client_request_id || null]);
  return { data: normalizeScript(pGet(entry, 'SELECT * FROM script WHERE id = ?', [id])) };
}
export function updateScript(id, body) {
  const errors = validateScript(body, { partial: true });
  if (errors.length) return { errors };
  const loc = locate('script', id, body.project_id);
  if (loc.errors) return locError(loc);
  const { entry, row: existing } = loc;
  const next = { ...existing };
  for (const k of ['name', 'type', 'command', 'timeout', 'description', 'gate']) if (body[k] !== undefined) next[k] = body[k];
  if (body.params !== undefined) next.params = JSON.stringify(body.params);
  if (body.secret_params !== undefined) next.secret_params = JSON.stringify(body.secret_params);
  if (body.tags !== undefined) next.tags = JSON.stringify(body.tags);
  if (body.schedule !== undefined) next.schedule = body.schedule ? (typeof body.schedule === 'string' ? body.schedule : JSON.stringify(body.schedule)) : '';
  if (body.retry_policy !== undefined) next.retry_policy = JSON.stringify(body.retry_policy);
  if (body.notify !== undefined) next.notify = JSON.stringify(body.notify);
  if (body.params_schema !== undefined) next.params_schema = JSON.stringify(body.params_schema);
  if (body.profiles !== undefined) next.profiles = JSON.stringify(body.profiles);
  next.updated_at = now();
  pRun(entry,
    'UPDATE script SET name = ?, type = ?, command = ?, description = ?, params = ?, timeout = ?, gate = ?, secret_params = ?, schedule = ?, retry_policy = ?, notify = ?, params_schema = ?, profiles = ?, tags = ?, updated_at = ? WHERE id = ?',
    [next.name, next.type, next.command, next.description || '', next.params, next.timeout, next.gate || 'none', next.secret_params || '[]',
      next.schedule || '', next.retry_policy || '{}', next.notify || '{}', next.params_schema || '[]', next.profiles || '[]', next.tags || '[]', next.updated_at, id]);
  return { data: normalizeScript(pGet(entry, 'SELECT * FROM script WHERE id = ?', [id])) };
}
export function deleteScript(id, projectId) {
  const loc = locate('script', id, projectId);
  if (loc.errors) return locError(loc);
  const { entry } = loc;
  entry.db.exec('BEGIN');
  try {
    pRun(entry, 'DELETE FROM link WHERE script_id = ?', [id]);
    pRun(entry, 'DELETE FROM test_run WHERE script_id = ?', [id]);
    pRun(entry, 'DELETE FROM script WHERE id = ?', [id]);
    entry.db.exec('COMMIT');
  } catch (err) {
    entry.db.exec('ROLLBACK');
    throw err;
  }
  return { data: { deleted: true } };
}

// ─── link（脚本 ↔ Bug/计划 多对多） ───
function enrichLink(entry, link) {
  const script = pGet(entry, 'SELECT name FROM script WHERE id = ?', [link.script_id]);
  let sourceTitle = '';
  if (link.source_type === 'bug') {
    const b = pGet(entry, 'SELECT title FROM bug WHERE id = ?', [link.source_id]);
    sourceTitle = b?.title || '';
  } else if (link.source_type === 'plan') {
    const p = pGet(entry, 'SELECT title FROM plan WHERE id = ?', [link.source_id]);
    sourceTitle = p?.title || '';
  }
  return { ...link, script_name: script?.name || '', source_title: sourceTitle };
}

export function listLinks({ projectId, scriptId, sourceType, sourceId, page, limit } = {}) {
  const paging = parsePaging({ page, limit });
  const entries = planEntries(projectId);
  const whereFor = (entry) => {
    const where = ['l.project_id = ?'];
    const params = [entry.project.id];
    if (scriptId) { where.push('l.script_id = ?'); params.push(scriptId); }
    if (sourceType) { where.push('l.source_type = ?'); params.push(sourceType); }
    if (sourceId) { where.push('l.source_id = ?'); params.push(sourceId); }
    return { where: where.join(' AND '), params };
  };
  const { list: rawList, total, paging: pg } = pagedQueryAcross(entries, paging, {
    whereFor,
    countSql: 'SELECT COUNT(*) c FROM link l',
    selectSql: 'SELECT l.* FROM link l',
    orderBy: 'l.created_at DESC, l.id ASC',
    compare: compareCreatedDescIdAsc,
  });
  const list = rawList.map((l) => {
    const entry = getProjectDb(l.project_id);
    return entry ? enrichLink(entry, l) : l;
  });
  return pageResult(list, total, pg);
}
export function createLink(body) {
  const errors = validateLink(body);
  if (errors.length) return { errors };
  const { entry, errors: pErr } = requireEntry(body.project_id);
  if (pErr) return { errors: pErr };
  const script = pGet(entry, 'SELECT id FROM script WHERE id = ?', [body.script_id]);
  if (!script) return { errors: [{ field: 'script_id', message: '脚本不存在' }] };
  const table = body.source_type === 'bug' ? 'bug' : 'plan';
  const source = pGet(entry, `SELECT id FROM ${table} WHERE id = ?`, [body.source_id]);
  if (!source) return { errors: [{ field: 'source_id', message: `${body.source_type === 'bug' ? 'Bug' : '计划'}不存在` }] };
  const dup = findByIdempotencyKey(entry, 'link', body.client_request_id);
  if (dup) return { data: enrichLink(entry, dup) };
  const existing = pGet(entry, 'SELECT * FROM link WHERE source_type = ? AND source_id = ? AND script_id = ?',
    [body.source_type, body.source_id, body.script_id]);
  if (existing) return { data: enrichLink(entry, existing) };
  const id = genId('link');
  pRun(entry,
    'INSERT INTO link (id, project_id, source_type, source_id, script_id, relation_type, created_at, client_request_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [id, entry.project.id, body.source_type, body.source_id, body.script_id, body.relation_type || 'regression', now(), body.client_request_id || null]);
  return { data: enrichLink(entry, pGet(entry, 'SELECT * FROM link WHERE id = ?', [id])) };
}
export function deleteLink(id, projectId) {
  const loc = locate('link', id, projectId);
  if (loc.errors) return locError(loc);
  pRun(loc.entry, 'DELETE FROM link WHERE id = ?', [id]);
  return { data: { deleted: true } };
}

// ─── test_run ───
// includeOutput=false（默认）时列表不下发 output（最长 200KB/条），详情/stream 才取正文
const TEST_RUN_SORT = {
  started_at: { expr: "COALESCE(tr.started_at, '')", get: (r) => r.started_at || '' },
  finished_at: { expr: "COALESCE(tr.finished_at, '')", get: (r) => r.finished_at || '' },
  duration_ms: { expr: 'COALESCE(tr.duration_ms, 0)', get: (r) => Number(r.duration_ms || 0), type: 'number' },
  status: { expr: "COALESCE(tr.status, '')", get: (r) => r.status || '' },
  kind: { expr: "COALESCE(tr.kind, '')", get: (r) => r.kind || '' },
  id: { expr: "COALESCE(tr.id, '')", get: (r) => r.id || '' },
};
// ─── 测试记录保留策略（清理旧记录）+ 不稳定用例（flaky）统计 ───
// 保留口径：每个脚本最近 keepPerScript 条；keepDays 天内的记录全留；运行中/排队中的永不删；
//          每个计划保留最近 1 条 passed（闭环门槛依赖「至少有 1 条 passed」，删了就判不通过）。
const TESTRUN_KEEP_PER_SCRIPT = () => Math.max(1, parseInt(process.env.DEVBOARD_TESTRUN_KEEP, 10) || 50);
const TESTRUN_KEEP_DAYS = () => Math.max(1, parseInt(process.env.DEVBOARD_TESTRUN_KEEP_DAYS, 10) || 90);

export function pruneTestRuns({ projectId, keepPerScript, keepDays, dryRun = false } = {}) {
  const keepN = Math.max(1, parseInt(keepPerScript ?? TESTRUN_KEEP_PER_SCRIPT(), 10) || TESTRUN_KEEP_PER_SCRIPT());
  const keepD = Math.max(1, parseInt(keepDays ?? TESTRUN_KEEP_DAYS(), 10) || TESTRUN_KEEP_DAYS());
  const entries = projectId ? [getProjectDb(projectId)].filter(Boolean) : listProjectDbs();
  const cutoff = new Date(Date.now() - keepD * 86400000).toISOString();
  const summary = { projects: entries.length, scanned: 0, deleted: 0, kept: 0, keep_per_script: keepN, keep_days: keepD, dry_run: !!dryRun };
  for (const entry of entries) {
    const rows = pAll(entry, "SELECT id, script_id, plan_id, status, started_at FROM test_run ORDER BY COALESCE(started_at, '') DESC, id DESC");
    summary.scanned += rows.length;
    const keep = new Set();
    const perScript = new Map();
    const passedPlan = new Set();
    for (const r of rows) {
      if (['running', 'queued', 'retrying'].includes(r.status)) { keep.add(r.id); continue; }
      if (r.plan_id && r.status === 'passed' && !passedPlan.has(r.plan_id)) { passedPlan.add(r.plan_id); keep.add(r.id); continue; }
      if (r.started_at && r.started_at >= cutoff) { keep.add(r.id); continue; }
      const key = r.script_id || '';
      const n = (perScript.get(key) || 0) + 1;
      perScript.set(key, n);
      if (n <= keepN) keep.add(r.id);
    }
    const stale = rows.filter((r) => !keep.has(r.id)).map((r) => r.id);
    if (!dryRun) {
      for (const id of stale) pRun(entry, 'DELETE FROM test_run WHERE id = ?', [id]);
    }
    summary.deleted += stale.length;
    summary.kept += rows.length - stale.length;
  }
  return { data: summary };
}

// 不稳定（flaky）统计：按脚本取最近 limit 条记录，数 passed/failed 之间的状态翻转次数
export function getFlakyStats({ projectId, limit = 20 } = {}) {
  const n = Math.max(2, Math.min(200, parseInt(limit, 10) || 20));
  const entries = planEntries(projectId);
  const out = [];
  for (const entry of entries) {
    const scripts = new Map();
    for (const sc of pAll(entry, 'SELECT id, name FROM script')) scripts.set(sc.id, sc.name || '');
    const runs = pAll(entry,
      `SELECT id, script_id, status, started_at FROM test_run
       WHERE script_id IS NOT NULL AND status IN ('passed', 'failed')
       ORDER BY COALESCE(started_at, '') DESC, id DESC`);
    const byScript = new Map();
    for (const r of runs) {
      if (!byScript.has(r.script_id)) byScript.set(r.script_id, []);
      const list = byScript.get(r.script_id);
      if (list.length < n) list.push(r);
    }
    for (const [sid, list] of byScript) {
      if (list.length < 2) continue;
      let transitions = 0;
      for (let i = 1; i < list.length; i += 1) if (list[i].status !== list[i - 1].status) transitions += 1;
      const passed = list.filter((r) => r.status === 'passed').length;
      const failed = list.length - passed;
      if (!passed || !failed) continue; // 全过或全挂 = 稳定（不是 flaky）
      out.push({
        project_id: entry.project.id,
        script_id: sid,
        script_name: scripts.get(sid) || '',
        recent: list.length,
        passed,
        failed,
        transitions,
        flaky: transitions >= 2, // 至少「挂了又好、好了又挂」一次往返才算 flaky
        last_status: list[0].status,
        last_at: list[0].started_at || '',
      });
    }
  }
  out.sort((a, b) => (b.transitions - a.transitions) || String(a.script_name).localeCompare(String(b.script_name)));
  return { data: { limit: n, list: out } };
}

export function listTestRuns({ projectId, scriptId, bugId, planId, kind, status, sessionId, includeOutput = false, sortBy, sortOrder, page, limit } = {}) {
  const paging = parsePaging({ page, limit });
  const sort = resolveSort({ sortBy, sortOrder }, TEST_RUN_SORT, 'started_at', 'desc', { sql: 'tr.id ASC' });
  if (sort.errors) return { errors: sort.errors };
  const entries = planEntries(projectId);
  const whereFor = (entry) => {
    const where = ['tr.project_id = ?'];
    const params = [entry.project.id];
    if (scriptId) { where.push('tr.script_id = ?'); params.push(scriptId); }
    if (bugId) { where.push('tr.bug_id = ?'); params.push(bugId); }
    if (planId) { where.push('tr.plan_id = ?'); params.push(planId); }
    if (kind) { where.push('tr.kind = ?'); params.push(kind); }
    if (status) { where.push('tr.status = ?'); params.push(status); }
    if (sessionId) { where.push('tr.session_id = ?'); params.push(sessionId); }
    return { where: where.join(' AND '), params };
  };
  const selectCols = includeOutput
    ? 'tr.*'
    : 'tr.id, tr.project_id, tr.script_id, tr.bug_id, tr.plan_id, tr.kind, tr.status, tr.exit_code, tr.duration_ms, tr.trigger_source, tr.attempt, tr.summary, tr.session_id, tr.started_at, tr.finished_at';
  const { list, total, paging: pg } = pagedQueryAcross(entries, paging, {
    whereFor,
    countSql: 'SELECT COUNT(*) c FROM test_run tr',
    selectSql: `SELECT ${selectCols}, s.name AS script_name, b.title AS bug_title, p.title AS plan_title, p.status AS plan_status
       FROM test_run tr
       LEFT JOIN script s ON s.id = tr.script_id
       LEFT JOIN bug b ON b.id = tr.bug_id
       LEFT JOIN plan p ON p.id = tr.plan_id`,
    orderBy: sort.orderBy,
    compare: sort.compare,
  });
  // 关联需求由计划反查（需求台账 plan_ids 为唯一权威）；只查当前页涉及的计划
  const plansByProject = new Map();
  for (const row of list) {
    if (!row.plan_id) continue;
    if (!plansByProject.has(row.project_id)) plansByProject.set(row.project_id, new Set());
    plansByProject.get(row.project_id).add(row.plan_id);
  }
  const reqMapCache = new Map();
  for (const [pid, planSet] of plansByProject) {
    const entry = getProjectDb(pid);
    reqMapCache.set(pid, entry ? planRequirementMap(entry, [...planSet]) : {});
  }
  for (const row of list) {
    if (!row.plan_id) continue;
    row.requirement_ids = (reqMapCache.get(row.project_id) || {})[row.plan_id] || [];
  }
  return pageResult(list, total, pg);
}
// ─── 列表摘要模式（summary=1）：只保留核心字段，减少 AI 运行期 token；默认行为不变 ───
const SUMMARY_FIELDS = {
  requirement: ['id', 'key', 'title', 'status', 'category', 'derived_status', 'plan_count', 'impl_status', 'archived'],
  plan: ['id', 'title', 'category', 'status', 'priority', 'requirement_ids', 'test_case_count', 'test_run_total', 'closure_gaps'],
  bug: ['id', 'title', 'type', 'severity', 'status', 'plan_id', 'archived'],
  script: ['id', 'name', 'type', 'command', 'timeout', 'gate', 'tags'],
};
function applySummary(list, kind, summary) {
  if (!summary || !Array.isArray(list)) return list;
  const keys = SUMMARY_FIELDS[kind];
  if (!keys) return list;
  return list.map((row) => {
    const out = {};
    for (const k of keys) if (row[k] !== undefined) out[k] = row[k];
    return out;
  });
}

export function getTestRun(id, projectId, includeOutput = false) {
  const loc = locate('test_run', id, projectId);
  if (loc.errors) return locError(loc);
  const row = loc.row;
  // 摘要模式（默认）：不下发全量 output（最长 200KB/条），AI 运行期拿摘要+日志路径；include_output=1 取全文
  if (!includeOutput && row && Object.prototype.hasOwnProperty.call(row, 'output')) {
    const { output, ...rest } = row;
    return { data: rest };
  }
  return { data: row };
}
function createTestRun(entry, { scriptId = null, bugId = null, planId = null, kind = 'script', status = 'running', scriptSnapshot = null, triggerSource = 'manual', triggerActor = '', attempt = 1, maxAttempts = 1, paramsJson = '{}', envFingerprint = null, sessionId = '', clientRequestId = null }) {
  const id = genId('run');
  pRun(entry,
    'INSERT INTO test_run (id, project_id, script_id, bug_id, plan_id, kind, status, script_snapshot, trigger_source, trigger_actor, attempt, max_attempts, params_json, env_fingerprint, session_id, started_at, client_request_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, entry.project.id, scriptId, bugId, planId, kind, status, scriptSnapshot ? JSON.stringify(scriptSnapshot) : '{}',
      triggerSource, triggerActor, attempt, maxAttempts, paramsJson,
      envFingerprint ? JSON.stringify(envFingerprint) : '{}', String(sessionId || ''), now(), clientRequestId || null]);
  cleanupOldLogs(entry.logsDir);
  return pGet(entry, 'SELECT * FROM test_run WHERE id = ?', [id]);
}
function finishTestRun(entry, id, { status, exitCode, output, durationMs = null, summary = null, logPath = null }) {
  pRun(entry, 'UPDATE test_run SET status = ?, exit_code = ?, output = ?, finished_at = ?, duration_ms = ?, summary = ?, log_path = ? WHERE id = ?',
    [status, exitCode, output, now(), durationMs, summary ? JSON.stringify(summary) : '', logPath || '', id]);
}

// 人工验证：不跑脚本，直接记录 passed/failed 到 test_run（kind='manual'）并推进 Bug 状态
export function createManualVerification(body) {
  const errors = validateManualVerification(body || {});
  if (errors.length) return { errors };
  const loc = locate('bug', body.bug_id, body.project_id);
  if (loc.errors) return locError(loc);
  const { entry, row: bug } = loc;

  const nextStatus = body.target_status || (body.result === 'passed' ? 'closed' : 'open');
  const planId = body.plan_id !== undefined ? (body.plan_id || null) : (bug.plan_id || null);
  if (planId) {
    const plan = pGet(entry, 'SELECT id FROM plan WHERE id = ?', [planId]);
    if (!plan) return { errors: [{ field: 'plan_id', message: '关联计划不存在' }] };
  }
  if (nextStatus === 'transferred' && !planId) {
    return { errors: [{ field: 'plan_id', message: 'target_status 为 transferred 时关联计划必填' }] };
  }

  const dup = findByIdempotencyKey(entry, 'test_run', body.client_request_id);
  if (dup) {
    return { data: { run: dup, bug: normalizeBug(pGet(entry, 'SELECT * FROM bug WHERE id = ?', [bug.id])) } };
  }

  const ts = now();
  const resultLabel = body.result === 'passed' ? '验证通过' : '验证未通过';
  const header = `[人工验证] ${resultLabel}（${bug.status} → ${nextStatus}）`;
  const note = String(body.note || '').trim();
  const output = note ? `${header}\n${note}` : header;
  const id = genId('run');

  entry.db.exec('BEGIN');
  try {
    pRun(entry,
      `INSERT INTO test_run (id, project_id, script_id, bug_id, plan_id, kind, status, exit_code, output, started_at, finished_at, client_request_id)
       VALUES (?, ?, NULL, ?, ?, 'manual', ?, NULL, ?, ?, ?, ?)`,
      [id, entry.project.id, bug.id, planId, body.result, output, ts, ts, body.client_request_id || null]);
    pRun(entry, 'UPDATE bug SET status = ?, updated_at = ? WHERE id = ?', [nextStatus, ts, bug.id]);
    entry.db.exec('COMMIT');
  } catch (err) {
    entry.db.exec('ROLLBACK');
    throw err;
  }
  return {
    data: {
      run: pGet(entry, 'SELECT * FROM test_run WHERE id = ?', [id]),
      bug: normalizeBug(pGet(entry, 'SELECT * FROM bug WHERE id = ?', [bug.id])),
    },
  };
}

// 计划级人工验证：不跑脚本，直接记录 passed/failed 到 test_run（kind='manual'，plan_id 必填）。
// 用于没有脚本可跑的计划（如文档/配置类）；不自动改计划状态，由调用方在门槛校验后显式标记完成。
export function createPlanVerification(body = {}) {
  const planId = body.plan_id;
  if (!planId) return { errors: [{ field: 'plan_id', message: 'plan_id 必填' }] };
  const result = body.result === 'passed' ? 'passed' : body.result === 'failed' ? 'failed' : '';
  if (!result) return { errors: [{ field: 'result', message: "result 只能是 'passed' 或 'failed'" }] };
  const loc = locate('plan', planId, body.project_id);
  if (loc.errors) return locError(loc);
  const { entry } = loc;
  const ts = now();
  const id = genId('run');
  const note = String(body.note || '').trim();
  const header = `[计划验证] ${result === 'passed' ? '通过' : '未通过'}（${planId}）`;
  const output = note ? `${header}\n${note}` : header;
  pRun(entry,
    `INSERT INTO test_run (id, project_id, script_id, bug_id, plan_id, kind, status, exit_code, output, started_at, finished_at, trigger_source, trigger_actor)
     VALUES (?, ?, NULL, NULL, ?, 'manual', ?, NULL, ?, ?, ?, 'manual', ?)`,
    [id, entry.project.id, planId, result, output, ts, ts, String(body.actor || '')]);
  const run = pGet(entry, 'SELECT * FROM test_run WHERE id = ?', [id]);
  const plan = getPlan(planId, entry.project.id);
  return { data: { run, plan: plan.data } };
}

// 一键清空测试记录：project 维度全删；存在 running/queued/retrying 记录时拒绝（避免运行中记录被删后状态不一致）
export function clearTestRuns(projectId) {
  const entries = planEntries(projectId);
  if (!entries.length) return { errors: [{ field: 'project_id', message: '项目不存在' }] };
  const entry = entries[0];
  const active = pGet(entry,
    "SELECT COUNT(*) c FROM test_run WHERE project_id = ? AND status IN ('running', 'queued', 'retrying')",
    [entry.project.id]);
  if (active.c > 0) {
    return { errors: [{ field: 'project_id', message: '存在运行中的测试记录，请等待完成后再清空' }] };
  }
  const count = pGet(entry, 'SELECT COUNT(*) c FROM test_run WHERE project_id = ?', [entry.project.id]);
  pRun(entry, 'DELETE FROM test_run WHERE project_id = ?', [entry.project.id]);
  return { data: { deleted: count.c } };
}

// ─── 脚本执行（spawn subprocess：无 shell 注入、超时杀进程树、字节截断） ───
const MAX_OUTPUT_BYTES = 200 * 1024;
const MAX_LOG_BYTES = 5 * 1024 * 1024;

// 把命令字符串切成 argv（支持单/双引号包裹），避免整串交给 shell
function tokenizeCommand(cmd) {
  const tokens = [];
  let cur = '';
  let quote = null;
  let has = false;
  for (const ch of String(cmd || '').trim()) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      has = true;
    } else if (/\s/.test(ch)) {
      if (cur || has) { tokens.push(cur); cur = ''; has = false; }
    } else {
      cur += ch;
    }
  }
  if (cur || has) tokens.push(cur);
  return tokens;
}

function isCmdFile(cmd) {
  return /\.(cmd|bat)$/i.test(String(cmd || '').trim());
}

// Windows .cmd/.bat 必须经 cmd.exe /d /c 执行，cmd 会二次解析元字符；
// 命中即拒绝，避免 command 或参数值注入额外命令（P0-1）
const CMD_META_RE = /[&|<>^%!()]/;
function findCmdMeta(text) {
  const m = CMD_META_RE.exec(String(text ?? ''));
  return m ? m[0] : null;
}

// 确认门控与敏感参数遮蔽：仅影响日志/历史展示，子进程仍收到真实参数值
const SECRET_NAME_RE = /token|secret|password|passwd|api[_-]?key|pwd/i;
function resolveSecretKeys(params, declared = []) {
  const set = new Set(Array.isArray(declared) ? declared : []);
  for (const k of Object.keys(params)) if (SECRET_NAME_RE.test(k)) set.add(k);
  return set;
}
function maskParamArgs(params, secretKeys) {
  return Object.entries(params).map(([k, v]) => `${k}=${secretKeys.has(k) ? '***' : v}`);
}
function maskSecretsInText(text, secretValues) {
  let out = String(text ?? '');
  // 长值优先替换，避免短值是长值子串时留下残余；不再跳过短密钥
  const vals = [...new Set((secretValues || []).map((v) => String(v ?? '')).filter(Boolean))]
    .sort((a, b) => b.length - a.length);
  for (const s of vals) out = out.split(s).join('***');
  return out;
}
// 入库/输出用的脚本快照：敏感参数值一律替换为 ***（执行仍用原始 params）
function redactSnapshot(snapshot, secretKeys) {
  if (!snapshot) return snapshot;
  const copy = JSON.parse(JSON.stringify(snapshot));
  if (copy.params) {
    for (const k of secretKeys || []) if (Object.prototype.hasOwnProperty.call(copy.params, k)) copy.params[k] = '***';
  }
  return copy;
}
function redactParams(params, secretKeys) {
  const out = {};
  for (const [k, v] of Object.entries(params || {})) out[k] = secretKeys?.has(k) ? '***' : v;
  return out;
}

// ─── 执行闭环增强：env 指纹 / 摘要 / 日志文件 / 版本 hash ───
// 环境指纹：node/npm/python/git_head/git_dirty/lock_hash/os，git 不可用时不阻塞
function collectEnvFingerprint(entry) {
  const fp = { os: `${process.platform}-${process.arch}` };
  try { fp.node = process.version; } catch { /* ignore */ }
  try {
    const npm = spawnSync('npm', ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    if (npm.status === 0) fp.npm = String(npm.stdout || '').trim();
  } catch { /* ignore */ }
  try {
    const py = spawnSync('python', ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    if (py.status === 0) fp.python = String(py.stdout || py.stderr || '').trim();
  } catch { /* ignore */ }
  try {
    const git = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: entry.project.path, encoding: 'utf8', windowsHide: true, timeout: 5000 });
    if (git.status === 0) {
      fp.git_head = String(git.stdout || '').trim();
      const dirty = spawnSync('git', ['status', '--porcelain'], { cwd: entry.project.path, encoding: 'utf8', windowsHide: true, timeout: 5000 });
      fp.git_dirty = dirty.status === 0 && String(dirty.stdout || '').trim().length > 0;
    }
  } catch { /* git 不可用时不阻塞 */ }
  return fp;
}

// 脚本版本 hash：name|type|command|params|timeout|gate，用于快照漂移检测与重放确认
function scriptVersionHash(script) {
  const payload = JSON.stringify({
    name: script.name, type: script.type, command: script.command,
    params: parseJson(script.params, {}), timeout: script.timeout, gate: script.gate || 'none',
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

// 结构化摘要（人与 AI 共用）：终态统一生成一次，存 test_run.summary
function buildSummary(run, entry) {
  const output = String(run.output || '');
  const stdoutLines = output.split('\n').filter((l) => l.trim() && !l.startsWith('[script-snapshot]')).length;
  const script = run.script_id ? pGet(entry, 'SELECT id, name FROM script WHERE id = ?', [run.script_id]) : null;
  const plan = run.plan_id ? pGet(entry, 'SELECT id, title FROM plan WHERE id = ?', [run.plan_id]) : null;
  const statusLabel = { passed: '成功', failed: '失败', error: '错误', skipped: '已跳过' }[run.status] || run.status;
  const oneLiner = `脚本「${script?.name || run.script_id || '未知'}」${run.plan_id && plan ? `（计划「${plan.title}」）` : ''}执行${statusLabel}，耗时 ${((run.duration_ms || 0) / 1000).toFixed(1)}s，退出码 ${run.exit_code ?? 'null'}，stdout ${stdoutLines} 行`;
  return {
    run_id: run.id,
    script: script ? { id: script.id, name: script.name } : { id: run.script_id || null, name: '' },
    project: { id: entry.project.id, name: entry.project.name },
    status: run.status,
    exit_code: run.exit_code ?? null,
    duration_ms: run.duration_ms ?? null,
    started_at: run.started_at,
    finished_at: run.finished_at,
    attempt: run.attempt ?? 1,
    max_attempts: run.max_attempts ?? 1,
    trigger_source: run.trigger_source || 'manual',
    stdout_lines: stdoutLines,
    output_bytes: Buffer.byteLength(output, 'utf8'),
    truncated: output.includes('[输出已截断'),
    log_url: run.log_path ? `/api/test-runs/${run.id}/log` : '',
    one_liner: oneLiner,
  };
}

// 日志文件：.dev-board/logs/<runId>.log，spawn 时追加；启动清理 30 天前/最近 200 个
function runLogPath(entry, runId) {
  return path.join(entry.logsDir || path.join(entry.dir, 'logs'), `${runId}.log`);
}
function cleanupOldLogs(logsDir) {
  try {
    const files = fs.readdirSync(logsDir).filter((f) => f.endsWith('.log')).map((f) => {
      const p = path.join(logsDir, f);
      try { return { p, mtime: fs.statSync(p).mtimeMs }; } catch { return null; }
    }).filter(Boolean);
    files.sort((a, b) => b.mtime - a.mtime);
    const cutoff = Date.now() - 30 * 24 * 3600 * 1000;
    for (const f of files) {
      if (f.mtime < cutoff) { try { fs.unlinkSync(f.p); } catch { /* ignore */ } }
    }
    for (const f of files.slice(200)) { try { fs.unlinkSync(f.p); } catch { /* ignore */ } }
  } catch { /* ignore */ }
}

// Profile 解析（P3）：按名称或 id 匹配脚本 profiles，is_default 兜底；只读不跨项目
function resolveProfile(script, profileRef) {
  if (!profileRef) return null;
  const profiles = parseJson(script.profiles, []);
  const hit = profiles.find((p) => p.id === profileRef || p.name === profileRef) || profiles.find((p) => p.is_default);
  return hit || null;
}

// 失败通知（P1）：通用 JSON Webhook，只允许 http/https，不发参数值与环境变量值；全程异步不阻塞终态
const notifyFailureCount = { count: 0 };
function sendRunNotify(entry, script, runRow, summary, output) {
  const cfg = parseJson(script.notify, {});
  if (!cfg || cfg.enabled !== true) return;
  const on = cfg.on || 'failure';
  if (on === 'failure' && runRow.status === 'passed') return;
  if (on === 'change') {
    // 状态与上次不同才发：取同脚本上一条终态
    const prev = pAll(entry, "SELECT status FROM test_run WHERE script_id = ? AND status IN ('passed','failed','error') AND id <> ? ORDER BY started_at DESC LIMIT 1", [script.id, runRow.id]);
    if (prev.length && prev[0].status === runRow.status) return;
  }
  const url = String(cfg.url || '');
  if (!/^https?:\/\//i.test(url)) return; // 只允许 http/https
  const tail = String(output || '').slice(-4096);
  const payload = {
    event: 'run.finished',
    project: { id: entry.project.id, name: entry.project.name },
    script: { id: script.id, name: script.name },
    run: {
      id: runRow.id, status: runRow.status, exit_code: runRow.exit_code ?? null,
      duration_ms: runRow.duration_ms ?? null, attempt: runRow.attempt ?? 1,
      trigger_source: runRow.trigger_source || 'manual',
    },
    summary: summary?.one_liner || '',
    tail,
    links: { detail: `/test-runs?run=${runRow.id}` },
  };
  const send = (attempt) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.min(30000, Math.max(1000, Number(cfg.timeout_ms) || 5000)));
    fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(cfg.headers || {}) },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    }).then((res) => {
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    }).catch((err) => {
      clearTimeout(timer);
      if (attempt < 2) { setTimeout(() => send(attempt + 1), [1000, 3000][attempt]); return; }
      notifyFailureCount.count += 1;
      appendNotifyLog(entry, `通知发送失败（${attempt + 1} 次）：${err.message}`);
    });
  };
  send(0);
}
function appendNotifyLog(entry, line) {
  try {
    const p = path.join(entry.logsDir || path.join(entry.dir, 'logs'), 'notify.log');
    fs.appendFileSync(p, `[${now()}] ${line}\n`);
  } catch { /* ignore */ }
}
export function getNotifyFailureCount() { return notifyFailureCount.count; }

function killTree(child) {
  try {
    if (process.platform === 'win32' && child.pid) {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    } else {
      child.kill('SIGKILL');
    }
  } catch { /* 进程可能已退出 */ }
}

function writebackBugStatus(entry, scriptId, status, extraBugId = null) {
  // 回写关联 Bug（含本次显式指定的 bugId）：pass → open 变 in_progress（人工验证前不自动 closed）
  if (status !== 'passed') return;
  const links = pAll(entry, "SELECT source_id FROM link WHERE script_id = ? AND source_type = 'bug'", [scriptId]);
  const bugIds = new Set(links.map((l) => l.source_id));
  if (extraBugId) bugIds.add(extraBugId);
  for (const bugId of bugIds) {
    const bug = pGet(entry, 'SELECT id, status FROM bug WHERE id = ?', [bugId]);
    if (bug && bug.status === 'open') {
      pRun(entry, 'UPDATE bug SET status = ?, updated_at = ? WHERE id = ?', ['in_progress', now(), bug.id]);
    }
  }
}

// ─── 运行互斥与排队（硬约束：门禁互斥、调试排队） ───
// 1) 同一脚本已在 running/queued：默认跳过（mode='skip'），mode='wait' 才排队等待；
// 2) 同项目串行：默认同时只跑 1 个脚本（DEVBOARD_RUN_CONCURRENCY 可调，不建议 >1），其余 FIFO 排队，
//    避免多会话同时起 Godot/E2E/构建把机器卡死。
const RUN_CONCURRENCY = Math.max(1, parseInt(process.env.DEVBOARD_RUN_CONCURRENCY, 10) || 1);
const RUN_QUEUE_TIMEOUT_SEC = Math.max(30, parseInt(process.env.DEVBOARD_RUN_QUEUE_TIMEOUT, 10) || 1800);
const runSlots = new Map(); // projectId -> { active: number, queue: job[] }

function runSlot(projectId) {
  let slot = runSlots.get(projectId);
  if (!slot) { slot = { active: 0, queue: [] }; runSlots.set(projectId, slot); }
  return slot;
}

// 运行锁（跨实例保护）：项目有在执行/排队的运行时，写入 <project>/.dev-board/runs.lock（PID + 心跳）。
// 其他实例启动时的 reconcileRunningRuns 看到存活 PID 且心跳新鲜就跳过该项目，
// 避免把别的实例的在途运行误标为「服务重启中断」。
const runLockHeartbeats = new Map(); // projectId -> timer
const RUN_LOCK_HEARTBEAT_MS = 30_000;
const RUN_LOCK_STALE_MS = 10 * 60_000;
const runLockPathOf = (entry) => path.join(entry.dir, 'runs.lock');
function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}
function acquireRunLock(entry) {
  try {
    fs.mkdirSync(entry.dir, { recursive: true });
    fs.writeFileSync(runLockPathOf(entry), JSON.stringify({ pid: process.pid, at: new Date().toISOString() }), 'utf-8');
  } catch { /* 锁写失败不阻塞执行 */ }
  if (!runLockHeartbeats.has(entry.project.id)) {
    const timer = setInterval(() => acquireRunLock(entry), RUN_LOCK_HEARTBEAT_MS);
    if (timer.unref) timer.unref();
    runLockHeartbeats.set(entry.project.id, timer);
  }
}
function clearRunLockTimer(projectId) {
  const timer = runLockHeartbeats.get(projectId);
  if (timer) { clearInterval(timer); runLockHeartbeats.delete(projectId); }
}
function releaseRunLock(entry) {
  clearRunLockTimer(entry.project.id);
  try { fs.rmSync(runLockPathOf(entry), { force: true }); } catch { /* ignore */ }
}
function runLockHeldByLiveInstance(entry) {
  try {
    const raw = JSON.parse(fs.readFileSync(runLockPathOf(entry), 'utf-8'));
    return !!raw?.pid && raw.pid !== process.pid && pidAlive(raw.pid)
      && (Date.now() - new Date(raw.at).getTime()) < RUN_LOCK_STALE_MS;
  } catch { return false; }
}

function busyRuns(entry, scriptId = null) {
  // retrying 也属于持有串行锁的活跃执行，必须纳入同脚本去重与互斥判断
  const where = ['project_id = ?', "status IN ('running', 'queued', 'retrying')"];
  const params = [entry.project.id];
  if (scriptId) { where.push('script_id = ?'); params.push(scriptId); }
  return pAll(entry, `SELECT id, script_id, status FROM test_run WHERE ${where.join(' AND ')} ORDER BY started_at`, params);
}

function skipRun(entry, { scriptId, bugId, planId, cmdHeader, reason, scriptSnapshot = null, sessionId = '' }) {
  const run = createTestRun(entry, { scriptId, bugId, planId, kind: 'script', status: 'skipped', scriptSnapshot, sessionId });
  try {
    const snap = scriptSnapshot ? `[script-snapshot] ${JSON.stringify(scriptSnapshot)}\n` : '';
    const output = `${snap}${cmdHeader}\n[已跳过] ${reason}`;
    const summary = buildSummary({ ...run, output }, entry);
    pRun(entry, 'UPDATE test_run SET exit_code = NULL, output = ?, finished_at = ?, summary = ? WHERE id = ?',
      [output, now(), JSON.stringify(summary), run.id]);
  } catch (err) {
    console.error('[runScript] 跳过记录落库失败:', err.message);
  }
  return pGet(entry, 'SELECT * FROM test_run WHERE id = ?', [run.id]);
}

function closeRunQuiet(entry, runId, payload) {
  try { finishTestRun(entry, runId, payload); } catch (err) { console.error('[runScript] 落库失败:', err.message); }
}

function pumpQueue(projectId) {
  const slot = runSlots.get(projectId);
  if (!slot) return;
  while (slot.active < RUN_CONCURRENCY && slot.queue.length) {
    const job = slot.queue.shift();
    if (job.timer) { clearTimeout(job.timer); job.timer = null; }
    startJob(job);
  }
}

function enqueueJob(job) {
  const slot = runSlot(job.projectId);
  job.queuedAt = Date.now();
  job.timer = setTimeout(() => {
    const idx = slot.queue.indexOf(job);
    if (idx === -1) return;
    slot.queue.splice(idx, 1);
    closeRunQuiet(job.entry, job.runId, {
      status: 'skipped',
      exitCode: null,
      output: `${job.cmdHeader}\n[已跳过] 排队超过 ${RUN_QUEUE_TIMEOUT_SEC}s 仍未轮到（前面的任务仍在运行），本次放弃`,
    });
  }, RUN_QUEUE_TIMEOUT_SEC * 1000);
  if (job.timer.unref) job.timer.unref();
  slot.queue.push(job);
}

function startJob(job, { retained = false } = {}) {
  const { entry, project, script, tokens, paramArgs, scriptId, bugId, cmdHeader, runId, projectId } = job;
  const slot = runSlot(projectId);
  // retained=true：重试等待期间已保留占位，不重复加锁
  if (!retained) slot.active += 1;
  if (job.queuedAt) {
    const waited = Math.max(1, Math.round((Date.now() - job.queuedAt) / 1000));
    job.note = `${job.note || ''}[排队 ${waited}s 后开始执行]\n`;
  }
  const startedAtMs = Date.now();
  try {
    pRun(entry, 'UPDATE test_run SET status = ?, started_at = ? WHERE id = ?', ['running', now(), runId]);
  } catch (err) {
    console.error('[runScript] 排队转运行落库失败:', err.message);
  }

  // 日志文件：完整输出落 .dev-board/logs/<runId>.log，DB 只存摘要+尾部
  const logPath = runLogPath(entry, runId);
  job.logPath = logPath;
  let logStream = null;
  let logClosed = false;
  let logPending = '';
  let logBytes = 0;
  const logDecoder = new StringDecoder('utf8');
  const secretValuesForLog = job.secretValues || [];
  const writeLog = (text, force = false) => {
    if (!logStream || logClosed || !text) return;
    logPending += text;
    let out = '';
    if (force) {
      out = logPending;
      logPending = '';
    } else {
      const idx = logPending.lastIndexOf('\n');
      if (idx === -1) {
        if (logPending.length < 65536) return;
        out = logPending;
        logPending = '';
      } else {
        out = logPending.slice(0, idx + 1);
        logPending = logPending.slice(idx + 1);
      }
    }
    if (!out) return;
    const masked = maskSecretsInText(out, secretValuesForLog);
    const buf = Buffer.from(masked, 'utf8');
    if (logBytes >= MAX_LOG_BYTES) return;
    if (logBytes + buf.length > MAX_LOG_BYTES) {
      const remain = MAX_LOG_BYTES - logBytes;
      try { logStream.write(buf.subarray(0, remain)); logStream.write('\n...[日志超过 5MB 已截断]\n'); } catch { /* ignore */ }
      logBytes = MAX_LOG_BYTES;
      return;
    }
    logBytes += buf.length;
    try { logStream.write(buf); } catch { /* ignore */ }
  };
  const closeLog = () => {
    if (logClosed) return;
    writeLog(logDecoder.end(), true);
    logClosed = true;
    if (logStream) { try { logStream.end(); } catch { /* ignore */ } }
  };
  try {
    logStream = fs.createWriteStream(logPath, { flags: 'a' });
    try { logBytes = fs.statSync(logPath).size; } catch { logBytes = 0; }
    writeLog(`${cmdHeader}\n${job.note || ''}`);
  } catch (err) {
    console.error('[runScript] 日志文件打开失败:', err.message);
  }

  let child;
  try {
    if (isCmdFile(tokens[0])) {
      child = spawn('cmd.exe', ['/d', '/c', ...tokens, ...paramArgs], { cwd: project.path, windowsHide: true, shell: false });
    } else {
      child = spawn(tokens[0], [...tokens.slice(1), ...paramArgs], { cwd: project.path, windowsHide: true, shell: false });
    }
  } catch (err) {
    closeRunQuiet(entry, runId, { status: 'error', exitCode: null, output: `${cmdHeader}\n启动失败：${err.message}`, durationMs: Date.now() - startedAtMs, logPath });
    closeLog();
    slot.active = Math.max(0, slot.active - 1);
    if (slot.active === 0 && slot.queue.length === 0) releaseRunLock(entry);
    pumpQueue(projectId);
    return;
  }

  // 按字节截断，保留前 200KB（DB 侧）；日志文件不截断
  const chunks = [];
  let bytes = 0;
  let truncated = false;
  const append = (buf) => {
    if (logStream && !logClosed) writeLog(logDecoder.write(buf));
    if (bytes >= MAX_OUTPUT_BYTES) { truncated = true; return; }
    const remain = MAX_OUTPUT_BYTES - bytes;
    if (buf.length > remain) {
      chunks.push(buf.subarray(0, remain));
      bytes = MAX_OUTPUT_BYTES;
      truncated = true;
    } else {
      chunks.push(buf);
      bytes += buf.length;
    }
  };
  child.stdout?.on('data', append);
  child.stderr?.on('data', append);

  let killed = false;
  const timer = setTimeout(() => {
    killed = true;
    killTree(child);
  }, (script.timeout || 300) * 1000);

  let settled = false;
  const settle = (status, exitCode, note = '') => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    const durationMs = Date.now() - startedAtMs;
    const snap = job.redactedSnapshot ? `[script-snapshot] ${JSON.stringify(job.redactedSnapshot)}\n` : '';
    let output = `${snap}${cmdHeader}\n${job.note || ''}${Buffer.concat(chunks).toString('utf8')}`;
    if (note) output += (output ? '\n' : '') + note;
    if (job.secretValues?.length) output = maskSecretsInText(output, job.secretValues);
    if (truncated) output += '\n...[输出已截断，仅保留前 200KB]';
    closeLog();

    // 重试策略（P4）：failed 且退出码在白名单内且未达上限 → 转 retrying 持锁等待重试
    const retryPolicy = parseJson(script.retry_policy, {});
    const maxAttempts = Math.min(5, Math.max(1, Number(retryPolicy.max_attempts) || 1));
    const retryOn = Array.isArray(retryPolicy.retry_on) ? retryPolicy.retry_on.map(Number) : [];
    const attempt = Number(job.attempt || 1);
    if (status === 'failed' && exitCode !== null && retryOn.includes(exitCode) && attempt < maxAttempts) {
      const backoffMs = Math.min(600000, Math.max(0, Number(retryPolicy.backoff_ms) || 0));
      const nextAttempt = attempt + 1;
      console.log(`[runScript] ${job.scriptId} 第 ${attempt} 次失败（exit ${exitCode}），${backoffMs}ms 后第 ${nextAttempt}/${maxAttempts} 次重试`);
      pRun(entry, 'UPDATE test_run SET status = ?, attempt = ?, max_attempts = ? WHERE id = ?', ['retrying', nextAttempt, maxAttempts, runId]);
      // 重试等待期间保留 slot.active 占位（不释放、不 pumpQueue），新任务只能排队/跳过
      setTimeout(() => {
        if (!runSlots.has(projectId)) return; // 期间服务已重启/清理
        const retryJob = { ...job, attempt: nextAttempt, note: `[第 ${nextAttempt}/${maxAttempts} 次尝试]\n` };
        startJob(retryJob, { retained: true });
      }, backoffMs);
      return;
    }

    // 终态：写 summary + 通知（P1）
    const runRow = pGet(entry, 'SELECT * FROM test_run WHERE id = ?', [runId]);
    const summary = buildSummary({ ...runRow, status, exit_code: exitCode, duration_ms: durationMs, output }, entry);
    closeRunQuiet(entry, runId, { status, exitCode, output, durationMs, summary, logPath });
    if (status === 'passed') {
      try { writebackBugStatus(entry, scriptId, status, bugId); } catch (err) { console.error('[runScript] 回写 Bug 失败:', err.message); }
    }
    // 通知必须基于落库后的终态记录（runRow 是更新前的 running/retrying 快照）
    const finalRow = pGet(entry, 'SELECT * FROM test_run WHERE id = ?', [runId]) || { ...runRow, status, exit_code: exitCode, duration_ms: durationMs };
    sendRunNotify(entry, script, finalRow, summary, output);
    slot.active = Math.max(0, slot.active - 1);
    if (slot.active === 0 && slot.queue.length === 0) releaseRunLock(entry);
    pumpQueue(projectId);
  };

  child.on('error', (err) => {
    settle('error', null, `启动失败：${err.message}`);
  });
  child.on('close', (code) => {
    if (killed) return settle('error', null, `执行超时（>${script.timeout || 300}s），已强制终止进程树`);
    settle(code === 0 ? 'passed' : 'failed', code);
  });
}

// options: { params?, bug_id?, plan_id?, mode?, confirm?, confirm_note?, trigger_source?, trigger_actor?, profile? }
// params 与脚本静态 params 浅合并（值为 null 时删除该静态参数）；bug_id / plan_id 省略时回退到脚本已有关联
// mode 只决定冲突处理：skip（默认）遇到同脚本在跑就跳过，wait 排队等待
export function runScript(scriptId, options = {}) {
  const optErrors = validateScriptRunOptions(options || {});
  if (optErrors.length) return { errors: optErrors };
  const loc = locate('script', scriptId);
  if (loc.errors) return locError(loc);
  const { entry, row: script } = loc;
  const project = entry.project;

  // 幂等键（入站触发 / 重试）：命中已有记录直接返回，不重复起进程
  if (options.idempotency_key) {
    const dup = findByIdempotencyKey(entry, 'test_run', options.idempotency_key);
    if (dup) return { data: dup };
  }

  if (!dirExists(project.path)) {
    return { errors: [{ field: 'project_id', message: `项目目录不存在：${project.path}` }] };
  }
  const tokens = tokenizeCommand(script.command);
  if (!tokens.length) return { errors: [{ field: 'command', message: '脚本命令为空' }] };

  // 参数合并（P3）：profile.params < 运行时 params（值为 null 删除该参数）
  let params = { ...parseJson(script.params, {}) };
  const profile = resolveProfile(script, options.profile);
  if (profile?.params) {
    for (const [k, v] of Object.entries(profile.params)) {
      if (v === null) delete params[k];
      else params[k] = v;
    }
  }
  for (const [k, v] of Object.entries(options.params || {})) {
    if (v === null) delete params[k];
    else params[k] = v;
  }
  const paramArgs = Object.entries(params).map(([k, v]) => `${k}=${v}`);
  // 仅 .cmd/.bat 分支走 cmd.exe 二次解析；对其命令 token 与参数值做元字符拒绝
  if (isCmdFile(tokens[0])) {
    const badToken = tokens.map((t) => findCmdMeta(t)).find(Boolean);
    const badArg = paramArgs.map((a) => findCmdMeta(a)).find(Boolean);
    if (badToken || badArg) {
      return { errors: [{ field: 'command', message: `Windows 批处理脚本（.cmd/.bat）的命令与参数不允许包含 cmd 元字符 & | < > ^ % ! ( )（命中：${badToken || badArg}）` }] };
    }
  }

  // 确认门控：gate=confirm 的脚本，REST 与 MCP 双通道均需显式 confirm=true + 复核理由
  const gate = script.gate || 'none';
  if (gate === 'confirm' && options.confirm !== true) {
    return { errors: [{ field: 'confirm', message: '该脚本已启用执行前确认门控（gate=confirm），必须显式传 confirm=true 才可执行' }] };
  }
  const confirmNote = typeof options.confirm_note === 'string' ? options.confirm_note.trim() : '';
  if (gate === 'confirm' && !confirmNote) {
    return { errors: [{ field: 'confirm_note', message: '该脚本需填写人工复核说明 confirm_note（为何执行）' }] };
  }
  // 门控策略：高风险脚本不接受无人值守的 webhook / 定时调度自动确认，只能人工发起
  const triggerSourceIn = options.trigger_source || 'manual';
  if (gate === 'confirm' && ['webhook', 'schedule'].includes(triggerSourceIn)) {
    return { errors: [{ field: 'gate', message: '该脚本已启用执行前确认门控（gate=confirm），不支持 webhook / 定时调度自动触发，请人工执行' }] };
  }

  // 敏感参数遮蔽：命令行预览/输出/历史用 ***，子进程仍拿真实 paramArgs
  const secretKeys = resolveSecretKeys(params, parseJson(script.secret_params, []));
  const secretValues = [...secretKeys].map((k) => params[k]).filter((v) => v !== undefined && v !== null && String(v).length > 0);
  const displayArgs = maskParamArgs(params, secretKeys);
  const cmdHeader = `$ ${[...tokens, ...displayArgs].join(' ')}`;
  // 脚本定义快照：记录本次执行所基于的脚本版本（含版本 hash），便于追溯与精确重放
  const scriptSnapshot = {
    id: script.id, name: script.name, type: script.type, command: script.command,
    params, timeout: script.timeout, gate: script.gate || 'none',
    secret_params: parseJson(script.secret_params, []),
    script_version_hash: scriptVersionHash(script),
    snapshot_at: now(),
  };
  // 入库/输出/日志一律使用脱敏快照；原始 params 只存在于本次执行内存
  const storedSnapshot = redactSnapshot(scriptSnapshot, secretKeys);
  const envFingerprint = collectEnvFingerprint(entry);

  // 关联 Bug：显式传 bug_id（含 null）优先；省略则取首个已关联 Bug
  let bugId = null;
  if (options.bug_id !== undefined) {
    bugId = options.bug_id || null;
    if (bugId && !pGet(entry, 'SELECT id FROM bug WHERE id = ?', [bugId])) {
      return { errors: [{ field: 'bug_id', message: `关联 Bug 不存在（可用 list_bugs 获取合法 Bug 编号）` }] };
    }
  } else {
    const link = pGet(entry, "SELECT source_id FROM link WHERE script_id = ? AND source_type = 'bug' ORDER BY created_at LIMIT 1", [scriptId]);
    bugId = link?.source_id || null;
  }

  // 关联计划：显式传 plan_id（含 null）优先；省略则取 Bug 所属计划或首个已关联计划
  let planId = null;
  if (options.plan_id !== undefined) {
    planId = options.plan_id || null;
    if (planId && !pGet(entry, 'SELECT id FROM plan WHERE id = ?', [planId])) {
      return { errors: [{ field: 'plan_id', message: `关联计划不存在（可用 list_plans 获取合法计划编号）` }] };
    }
  } else {
    const bugRow = bugId ? pGet(entry, 'SELECT plan_id FROM bug WHERE id = ?', [bugId]) : null;
    const planLink = pGet(entry, "SELECT source_id FROM link WHERE script_id = ? AND source_type = 'plan' ORDER BY created_at LIMIT 1", [scriptId]);
    planId = bugRow?.plan_id || planLink?.source_id || null;
  }

  // 硬约束 1：门禁互斥 —— 同一脚本已在 running/queued 时默认跳过，避免重复起引擎/进程
  const mode = options.mode === 'wait' ? 'wait' : 'skip';
  const sameScript = busyRuns(entry, scriptId);
  if (sameScript.length && mode !== 'wait') {
    const busy = sameScript[0];
    return {
      data: skipRun(entry, {
        scriptId, bugId, planId, cmdHeader, scriptSnapshot: storedSnapshot, sessionId: options.session_id || '',
        reason: `同一脚本已有${busy.status === 'queued' ? '排队' : '运行'}中的执行（${busy.id}），按门禁互斥约束本次跳过；如需排队等待请传 mode="wait"`,
      }),
    };
  }

  // 硬约束 2：调试排队 —— 同项目串行，忙时进 FIFO 队列并返回 status=queued
  const slot = runSlot(project.id);
  const queued = slot.active >= RUN_CONCURRENCY || slot.queue.length > 0;
  const triggerSource = options.trigger_source || 'manual';
  const retryPolicy = parseJson(script.retry_policy, {});
  const maxAttempts = Math.min(5, Math.max(1, Number(retryPolicy.max_attempts) || 1));
  // 运行锁：标记本项目有实例在执行/排队，防止其他实例启动时 reconcile 误清在途运行
  acquireRunLock(entry);
  const run = createTestRun(entry, {
    scriptId, bugId, planId, kind: 'script', status: queued ? 'queued' : 'running', scriptSnapshot: storedSnapshot,
    triggerSource, triggerActor: options.trigger_actor || '', attempt: 1, maxAttempts,
    paramsJson: JSON.stringify(redactParams(params, secretKeys)), envFingerprint,
    sessionId: options.session_id || '',
    clientRequestId: options.idempotency_key || null,
  });
  const job = {
    entry, project, script, tokens, paramArgs, scriptId, bugId, cmdHeader,
    secretValues, confirmNote, redactedSnapshot: storedSnapshot, attempt: 1,
    runId: run.id, projectId: project.id,
    note: gate === 'confirm' ? `[人工确认门控] 已复核（${confirmNote}）\n` : '',
  };
  if (queued) {
    const queuePosition = slot.active + slot.queue.length + 1;
    enqueueJob(job);
    return { data: { ...pGet(entry, 'SELECT * FROM test_run WHERE id = ?', [run.id]), queue_position: queuePosition } };
  }
  startJob(job);
  return { data: pGet(entry, 'SELECT * FROM test_run WHERE id = ?', [run.id]) };
}

// 运行态势：供 /api/health 暴露当前运行中 / 排队中 / 重试中任务数（以 test_run 表为准）
export function getRunStats() {
  let running = 0;
  let queued = 0;
  let retrying = 0;
  for (const entry of listProjectDbs()) {
    try {
      const row = pGet(entry, "SELECT SUM(CASE WHEN status = 'running' THEN 1 ELSE 0 END) AS running, SUM(CASE WHEN status = 'queued' THEN 1 ELSE 0 END) AS queued, SUM(CASE WHEN status = 'retrying' THEN 1 ELSE 0 END) AS retrying FROM test_run WHERE status IN ('running', 'queued', 'retrying')");
      running += Number(row?.running || 0);
      queued += Number(row?.queued || 0);
      retrying += Number(row?.retrying || 0);
    } catch { /* 忽略单个项目异常 */ }
  }
  return { running, queued, retrying };
}

// 服务启动时把上次残留的 running / queued / retrying 记录置为 error（排队中的任务随进程退出而失效）
export function reconcileRunningRuns() {
  runSlots.clear();
  for (const entry of listProjectDbs()) {
    try {
      // 运行锁保护：另一个存活实例正在该项目执行/排队时，不要清它的在途运行
      if (runLockHeldByLiveInstance(entry)) continue;
      pRun(entry,
        "UPDATE test_run SET status = 'error', finished_at = ?, output = COALESCE(output, '') || '\n[服务重启，执行/排队/重试中断]' WHERE status IN ('running', 'queued', 'retrying')",
        [now()]);
    } catch { /* 忽略单个项目异常 */ }
  }
}

// ─── 执行闭环增强：MCP 读取面 / 对比 / 重放 / 入站触发 ───
// 读取单条执行的结构化摘要（不含原始 output）
export function getExecution(runId, projectId) {
  const loc = locate('test_run', runId, projectId);
  if (loc.errors) return locError(loc);
  const run = normalizeRun(loc.row);
  const summary = run.summary && Object.keys(run.summary).length ? run.summary : buildSummary(run, loc.entry);
  return { data: summary };
}

// 按字节范围读文件（避免把超大日志整个读进内存）
function readFileRange(absPath, start, maxBytes) {
  let fd;
  try {
    fd = fs.openSync(absPath, 'r');
    const size = fs.fstatSync(fd).size;
    const from = Math.max(0, Math.min(Number(start) || 0, size));
    const len = Math.max(0, Math.min(maxBytes, size - from));
    if (!len) return { text: '', from, size, next: from };
    const buf = Buffer.allocUnsafe(len);
    const n = fs.readSync(fd, buf, 0, len, from);
    return { text: buf.subarray(0, n).toString('utf8'), from, size, next: from + n };
  } catch {
    return { text: '', from: 0, size: 0, next: 0 };
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* ignore */ } }
  }
}

function truncateUtf8Bytes(text, maxBytes) {
  const buf = Buffer.from(String(text ?? ''), 'utf8');
  if (buf.length <= maxBytes) return { text: String(text ?? ''), truncated: false };
  return { text: buf.subarray(0, maxBytes).toString('utf8'), truncated: true };
}

// 读取执行日志尾部（优先日志文件，DB output 兜底），支持关键字过滤，硬上限 20KB（按字节）
export function getExecutionLogs(runId, { tail = 200, grep } = {}, projectId) {
  const loc = locate('test_run', runId, projectId);
  if (loc.errors) return locError(loc);
  const run = loc.row;
  const absLog = resolveLogPath(loc.entry, run.log_path);
  let text = '';
  if (absLog && fs.existsSync(absLog)) {
    // 只读末尾窗口（约 512KB），不做全文件同步读
    const stat = fs.statSync(absLog);
    const WINDOW = 512 * 1024;
    const start = Math.max(0, stat.size - WINDOW);
    const r = readFileRange(absLog, start, WINDOW);
    text = r.text;
    if (start > 0) text = text.slice(text.indexOf('\n') + 1 || text.length);
  }
  if (!text) text = String(run.output || '');
  const lines = text.split('\n');
  const start = Math.max(0, lines.length - Math.max(1, Math.min(2000, Number(tail) || 200)));
  let sel = lines.slice(start);
  if (grep) {
    const kw = String(grep).toLowerCase();
    sel = sel.filter((l) => l.toLowerCase().includes(kw));
  }
  const joined = sel.join('\n');
  const cut = truncateUtf8Bytes(joined, 20 * 1024);
  const out = cut.truncated ? `${cut.text}\n...[日志超过 20KB 已截断]` : cut.text;
  return { data: { run_id: run.id, lines: sel.length, text: out, log_path: run.log_path || '' } };
}

// 日志文件路径解析：绝对路径直接用，相对路径拼项目目录
function resolveLogPath(entry, logPath) {
  if (!logPath) return null;
  if (path.isAbsolute(logPath)) return logPath;
  return path.join(entry.dir, logPath.replace(/^\.dev-board\//, ''));
}

// SSE 增量日志：按字节游标读取（每次最多 256KB），不做全文件读
export function getExecutionLogChunk(runId, { fromByte = 0 } = {}, projectId) {
  const loc = locate('test_run', runId, projectId);
  if (loc.errors) return locError(loc);
  const run = loc.row;
  const absLog = resolveLogPath(loc.entry, run.log_path);
  if (absLog && fs.existsSync(absLog)) {
    const r = readFileRange(absLog, fromByte, 256 * 1024);
    return { data: { text: r.text, nextByte: r.next, totalBytes: r.size, from: r.from } };
  }
  const fallback = Buffer.from(String(run.output || ''), 'utf8');
  const from = Math.max(0, Math.min(Number(fromByte) || 0, fallback.length));
  return { data: { text: fallback.subarray(from, from + 256 * 1024).toString('utf8'), nextByte: Math.min(fallback.length, from + 256 * 1024), totalBytes: fallback.length, from } };
}

// 兼容接口：按行游标返回（仅适合中小日志，新代码请用 getExecutionLogChunk）
export function getExecutionLogLines(runId, { fromLine = 0 } = {}, projectId) {
  const loc = locate('test_run', runId, projectId);
  if (loc.errors) return locError(loc);
  const run = loc.row;
  const absLog = resolveLogPath(loc.entry, run.log_path);
  let text = '';
  if (absLog && fs.existsSync(absLog)) {
    const stat = fs.statSync(absLog);
    const start = Math.max(0, stat.size - 2 * 1024 * 1024);
    text = readFileRange(absLog, start, 2 * 1024 * 1024).text;
  }
  if (!text) text = String(run.output || '');
  const lines = text.split('\n');
  const total = lines.length;
  const sel = fromLine > 0 ? lines.slice(fromLine) : lines;
  return { data: { lines: sel, total, from: fromLine } };
}

// 等待执行到终态或超时（不阻塞服务）
export async function waitExecution(runId, { timeoutSec = 60 } = {}, projectId) {
  const deadline = Date.now() + Math.max(1, Math.min(600, Number(timeoutSec) || 60)) * 1000;
  while (Date.now() < deadline) {
    const loc = locate('test_run', runId, projectId);
    if (loc.errors) return locError(loc);
    const run = normalizeRun(loc.row);
    if (!['running', 'queued', 'retrying'].includes(run.status)) {
      return { data: run.summary && Object.keys(run.summary).length ? run.summary : buildSummary(run, loc.entry) };
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  const loc = locate('test_run', runId, projectId);
  if (loc.errors) return locError(loc);
  const run = normalizeRun(loc.row);
  return { data: { ...(run.summary || buildSummary(run, loc.entry)), timeout: true } };
}

// 历史对比（P2）：duration / exit / env 指纹 / 首处分歧
function stripAnsiAndTs(text) {
  return String(text || '').replace(/\x1b\[[0-9;]*m/g, '').replace(/\[\d{4}-\d{2}-\d{2}T[\d:.]+Z\]/g, '');
}
function diffLines(base, target) {
  const b = stripAnsiAndTs(base).split('\n');
  const t = stripAnsiAndTs(target).split('\n');
  // 首处分歧：逐行比较公共前缀
  let firstIdx = -1;
  const len = Math.min(b.length, t.length);
  for (let i = 0; i < len; i++) {
    if (b[i] !== t[i]) { firstIdx = i; break; }
  }
  if (firstIdx === -1 && b.length !== t.length) firstIdx = len;
  const bSet = new Set(b);
  const tSet = new Set(t);
  const removed = b.filter((l) => !tSet.has(l)).slice(0, 50);
  const added = t.filter((l) => !bSet.has(l)).slice(0, 50);
  const firstDivergence = firstIdx >= 0 ? {
    line: firstIdx + 1,
    base: b[firstIdx] ?? '',
    target: t[firstIdx] ?? '',
  } : null;
  return { added, removed, first_divergence: firstDivergence };
}
export function compareRuns(runId, { base = 'prev' } = {}, projectId) {
  const loc = locate('test_run', runId, projectId);
  if (loc.errors) return locError(loc);
  const entry = loc.entry;
  const target = normalizeRun(loc.row);
  let baseRow = null;
  if (base === 'last_success') {
    baseRow = pGet(entry, "SELECT * FROM test_run WHERE script_id = ? AND status = 'passed' AND id <> ? ORDER BY started_at DESC LIMIT 1", [target.script_id, target.id]);
  } else if (base === 'prev') {
    baseRow = pGet(entry, "SELECT * FROM test_run WHERE script_id = ? AND id <> ? ORDER BY started_at DESC LIMIT 1", [target.script_id, target.id]);
  } else {
    const bl = locate('test_run', base, projectId);
    if (bl.errors) return { errors: bl.errors };
    baseRow = bl.row;
  }
  if (!baseRow) return { errors: [{ field: 'base', message: '找不到对比基线' }] };
  const baseRun = normalizeRun(baseRow);
  const envDiff = {};
  for (const k of new Set([...Object.keys(baseRun.env_fingerprint || {}), ...Object.keys(target.env_fingerprint || {})])) {
    const b = JSON.stringify(baseRun.env_fingerprint?.[k]);
    const t = JSON.stringify(target.env_fingerprint?.[k]);
    if (b !== t) envDiff[k] = [b, t];
  }
  return {
    data: {
      base: { id: baseRun.id, status: baseRun.status, duration_ms: baseRun.duration_ms, env: baseRun.env_fingerprint },
      target: { id: target.id, status: target.status, duration_ms: target.duration_ms, env: target.env_fingerprint },
      duration_delta_ms: (target.duration_ms ?? 0) - (baseRun.duration_ms ?? 0),
      exit_changed: (baseRun.exit_code ?? null) !== (target.exit_code ?? null),
      env_diff: envDiff,
      output_diff: diffLines(baseRow.output || '', target.output || ''),
    },
  };
}

// 重放（P2）：用快照参数走 runScript，hash 漂移需 confirm=true；被脱敏的敏感参数必须重新提供
export function replayRun(runId, { confirm = false, params: suppliedParams = null } = {}, projectId) {
  const loc = locate('test_run', runId, projectId);
  if (loc.errors) return locError(loc);
  const run = normalizeRun(loc.row);
  const snap = run.script_snapshot;
  if (!snap || !snap.id) return { errors: [{ field: 'script_snapshot', message: '该记录无脚本快照，无法重放' }] };
  const scriptLoc = locate('script', snap.id);
  if (scriptLoc.errors) return { errors: [{ field: 'script_id', message: '快照脚本已不存在，无法重放' }] };
  const currentHash = scriptVersionHash(scriptLoc.row);
  if (currentHash !== snap.script_version_hash && confirm !== true) {
    return { data: { drifted: true, current_hash: currentHash, snapshot_hash: snap.script_version_hash, message: '脚本定义已变化，需 confirm=true 确认按当前脚本重放' } };
  }
  const snapParams = { ...(snap.params || {}) };
  const secretKeys = resolveSecretKeys(snapParams, Array.isArray(snap.secret_params) ? snap.secret_params : []);
  const supplied = suppliedParams && typeof suppliedParams === 'object' ? suppliedParams : {};
  const missing = [];
  for (const k of secretKeys) {
    if (snapParams[k] === '***' && (supplied[k] === undefined || supplied[k] === null || supplied[k] === '')) missing.push(k);
  }
  if (missing.length) {
    return { errors: missing.map((k) => ({ field: `params.${k}`, message: `重放需要重新提供敏感参数 ${k}` })) };
  }
  for (const k of secretKeys) if (snapParams[k] === '***' && supplied[k] !== undefined) snapParams[k] = supplied[k];
  for (const [k, v] of Object.entries(supplied)) if (!(k in snapParams) || v !== undefined) snapParams[k] = v;
  return runScript(snap.id, {
    params: snapParams,
    bug_id: run.bug_id || null,
    plan_id: run.plan_id || null,
    confirm: true,
    confirm_note: `重放执行记录 ${runId}`,
    trigger_source: 'replay',
    trigger_actor: 'replay',
    session_id: run.session_id || undefined,
  });
}

// 入站触发（P3）：持久化 scoped token（库内只存 hash，可过期/吊销）+ 幂等键 + 限流
const TRIGGER_LIMIT_MS = 60 * 1000;
const TRIGGER_TTL_DAYS = Math.max(1, Math.min(365, parseInt(process.env.DEVBOARD_TRIGGER_TTL_DAYS, 10) || 30));
const triggerHits = new Map(); // token_hash -> last hit ms
function hashTriggerToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}
export function registerTriggerToken(projectId, { ttlDays = TRIGGER_TTL_DAYS } = {}) {
  const { entry, errors } = requireEntry(projectId);
  if (errors) return { errors };
  const token = `tb_${crypto.randomBytes(18).toString('hex')}`;
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + Math.max(1, Math.min(365, Number(ttlDays) || TRIGGER_TTL_DAYS)) * 24 * 3600 * 1000);
  pRun(entry,
    'INSERT INTO trigger_token (token_hash, project_id, created_at, expires_at, revoked_at) VALUES (?, ?, ?, ?, NULL)',
    [hashTriggerToken(token), projectId, createdAt.toISOString(), expiresAt.toISOString()]);
  return token;
}
export function resolveTriggerToken(token) {
  if (!token) return { errors: [{ field: 'token', message: '触发令牌无效' }] };
  const hash = hashTriggerToken(token);
  for (const entry of listProjectDbs()) {
    const row = pGet(entry, 'SELECT * FROM trigger_token WHERE token_hash = ?', [hash]);
    if (!row) continue;
    if (row.revoked_at) return { errors: [{ field: 'token', message: '触发令牌已吊销或无效' }] };
    if (row.expires_at && row.expires_at <= new Date().toISOString()) return { errors: [{ field: 'token', message: '触发令牌已吊销或无效' }] };
    return { entry, row, hash };
  }
  return { errors: [{ field: 'token', message: '触发令牌无效' }] };
}
export function revokeTriggerToken(token, projectId) {
  const resolved = resolveTriggerToken(token);
  if (resolved.errors) return resolved;
  const { entry, row } = resolved;
  if (projectId && entry.project.id !== projectId) return { errors: [{ field: 'project_id', message: '令牌不属于该项目' }] };
  pRun(entry, 'UPDATE trigger_token SET revoked_at = ? WHERE token_hash = ?', [new Date().toISOString(), row.token_hash]);
  triggerHits.delete(row.token_hash);
  return { data: { revoked: true } };
}
export function triggerRun(scriptId, { token, idempotencyKey } = {}) {
  const resolved = resolveTriggerToken(token);
  if (resolved.errors) return resolved;
  const { entry: tokenEntry, hash } = resolved;
  const loc = locate('script', scriptId);
  if (loc.errors) return locError(loc);
  if (loc.entry.project.id !== tokenEntry.project.id) return { errors: [{ field: 'project_id', message: '令牌无权访问该项目' }] };
  // 幂等优先：同一幂等键重复投递直接返回原记录，不受限流影响
  if (idempotencyKey) {
    const dup = pGet(loc.entry, 'SELECT * FROM test_run WHERE client_request_id = ?', [idempotencyKey]);
    if (dup) return { data: dup };
  }
  const nowMs = Date.now();
  if (triggerHits.has(hash) && nowMs - triggerHits.get(hash) < TRIGGER_LIMIT_MS) {
    return { errors: [{ field: 'rate_limit', message: '触发过于频繁，请稍后再试' }] };
  }
  triggerHits.set(hash, nowMs);
  return runScript(scriptId, { trigger_source: 'webhook', trigger_actor: 'webhook', idempotency_key: idempotencyKey || null });
}

// ─── 调度（P4）：自研 5 字段 cron 解析 + tick ───
// schedule 三种形态：{ kind: 'every', minutes: 30 } | { kind: 'daily', at: '09:30' } | { kind: 'cron', expr: '*/15 * * * *' }
export function parseSchedule(schedule) {
  const s = typeof schedule === 'string' ? parseJson(schedule, {}) : schedule;
  if (!s || !s.kind) return null;
  if (s.kind === 'every') {
    const minutes = Number(s.minutes);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) return null;
    return { kind: 'every', minutes };
  }
  if (s.kind === 'daily') {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(s.at || ''));
    if (!m) return null;
    const hour = Number(m[1]);
    const minute = Number(m[2]);
    if (hour > 23 || minute > 59) return null;
    return { kind: 'daily', hour, minute };
  }
  if (s.kind === 'cron') {
    const fields = String(s.expr || '').trim().split(/\s+/);
    if (fields.length !== 5) return null;
    if (!isValidCronExpr(fields.join(' '))) return null;
    return { kind: 'cron', fields };
  }
  return null;
}
// 单字段 cron 匹配：支持 *、n、a-b、*/s、a-b/s、n/s（n 到上界，步长从 n 起算）
function cronFieldValues(field, min, max) {
  const vals = new Set();
  for (const part of String(field).split(',')) {
    const [rangePart, stepPart] = part.split('/');
    const step = stepPart === undefined ? 1 : Number(stepPart);
    if (!Number.isInteger(step) || step < 1) return null;
    let lo;
    let hi;
    if (rangePart === '*') { lo = min; hi = max; }
    else if (rangePart.includes('-')) {
      const [a, b] = rangePart.split('-').map(Number);
      if (!Number.isInteger(a) || !Number.isInteger(b)) return null;
      lo = a; hi = b;
    } else {
      const n = Number(rangePart);
      if (!Number.isInteger(n)) return null;
      lo = n;
      hi = stepPart === undefined ? n : max;
    }
    if (lo < min || hi > max || lo > hi) return null;
    for (let v = lo; v <= hi; v += step) vals.add(v);
  }
  return vals;
}
function cronMatchesMinute(sched, date) {
  const [mf, hf, df, monf, dowf] = sched.fields;
  const mSet = cronFieldValues(mf, 0, 59);
  const hSet = cronFieldValues(hf, 0, 23);
  const domSet = cronFieldValues(df, 1, 31);
  const monSet = cronFieldValues(monf, 1, 12);
  const dowSet = cronFieldValues(dowf, 0, 7);
  if (!mSet || !hSet || !domSet || !monSet || !dowSet) return false;
  const dow = date.getDay(); // 0=周日；cron 中 7 也代表周日
  const dowMatch = dowSet.has(dow) || (dow === 0 && dowSet.has(7));
  if (!mSet.has(date.getMinutes()) || !hSet.has(date.getHours()) || !monSet.has(date.getMonth() + 1)) return false;
  const domRestricted = df !== '*';
  const dowRestricted = dowf !== '*';
  if (domRestricted && dowRestricted) return domSet.has(date.getDate()) || dowMatch; // 经典 cron：日/周都限定时取 OR
  return domSet.has(date.getDate()) && dowMatch;
}
function minuteKeyOf(date) {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()} ${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`;
}
function parseMinuteKeyMs(key) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2}) (\d{1,2}):(\d{2})$/.exec(String(key || ''));
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), 0, 0).getTime();
}
export function scheduleDue(sched, date, lastFiredMinute) {
  if (lastFiredMinute === minuteKeyOf(date)) return false;
  if (sched.kind === 'every') {
    const lastMs = parseMinuteKeyMs(lastFiredMinute);
    if (lastMs === null) return true;
    return (date.getTime() - lastMs) >= sched.minutes * 60 * 1000;
  }
  if (sched.kind === 'daily') {
    return date.getHours() === sched.hour && date.getMinutes() === sched.minute;
  }
  if (sched.kind === 'cron') {
    return cronMatchesMinute(sched, date);
  }
  return false;
}
let scheduleTimer = null;
export function startScheduleTick() {
  if (scheduleTimer) return;
  const tickMs = Math.max(2000, parseInt(process.env.DEVBOARD_SCHED_TICK_MS, 10) || 20000);
  scheduleTimer = setInterval(() => tickSchedules(), tickMs);
  if (scheduleTimer.unref) scheduleTimer.unref();
}
function tickSchedules() {
  const nowDate = new Date();
  const minuteKey = minuteKeyOf(nowDate);
  for (const entry of listProjectDbs()) {
    let rows;
    try {
      rows = pAll(entry, "SELECT * FROM script WHERE schedule <> ''");
    } catch { continue; }
    for (const script of rows) {
      // 高风险脚本不接受无人值守的定时自动确认
      if ((script.gate || 'none') === 'confirm') continue;
      const sched = parseSchedule(script.schedule);
      if (!sched) continue;
      const state = pGet(entry, 'SELECT * FROM script_schedule_state WHERE script_id = ?', [script.id]);
      if (state?.last_fired_minute === minuteKey) continue;
      if (!scheduleDue(sched, nowDate, state?.last_fired_minute)) continue;
      // 触发统一走 runScript（受互斥/队列约束），不绕过锁
      const r = runScript(script.id, { trigger_source: 'schedule', confirm_note: `调度触发 ${sched.kind}` });
      if (!r.errors) {
        pRun(entry, 'INSERT OR REPLACE INTO script_schedule_state (script_id, last_fired_minute, last_run_id) VALUES (?, ?, ?)',
          [script.id, minuteKey, r.data?.id || null]);
      }
    }
  }
}

// ─── attachment ───
function safeUnlink(filePath) {
  try { if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch { /* 忽略 */ }
}

export function listAttachments({ projectId, ownerType, ownerId, page, limit } = {}) {
  const paging = parsePaging({ page, limit });
  const entries = planEntries(projectId);
  const whereFor = (entry) => {
    const where = [];
    const params = [];
    if (ownerType !== undefined && ownerType !== '') { where.push('a.owner_type = ?'); params.push(ownerType); }
    if (ownerId !== undefined && ownerId !== '') { where.push('a.owner_id = ?'); params.push(ownerId); }
    return { where: where.join(' AND '), params };
  };
  const { list, total, paging: pg } = pagedQueryAcross(entries, paging, {
    whereFor,
    countSql: 'SELECT COUNT(*) c FROM attachment a',
    selectSql: 'SELECT a.* FROM attachment a',
    orderBy: 'a.created_at DESC, a.id ASC',
    compare: compareCreatedDescIdAsc,
  });
  return pageResult(list, total, pg);
}
export function getAttachment(id, projectId) {
  const loc = locate('attachment', id, projectId);
  if (loc.errors) return locError(loc);
  return { data: loc.row, entry: loc.entry };
}
// 根据 owner（bug/plan/script）反查所属项目 id（附件上传未带 project_id 时兜底）
export function resolveProjectIdForOwner(ownerType, ownerId) {
  if (!ATTACHMENT_OWNER_TYPES.includes(ownerType) || !ownerId) return null;
  for (const entry of listProjectDbs()) {
    const row = pGet(entry, `SELECT id FROM ${ownerType} WHERE id = ?`, [ownerId]);
    if (row) return entry.project.id;
  }
  return null;
}

export function createAttachment({ projectId, ownerType, ownerId, filename, path: filePath, size }) {
  if (!ATTACHMENT_OWNER_TYPES.includes(ownerType)) {
    return { errors: [{ field: 'owner_type', message: `owner_type 允许：${ATTACHMENT_OWNER_TYPES.join(' / ')}` }] };
  }
  const { entry, errors: pErr } = requireEntry(projectId);
  if (pErr) return { errors: pErr };
  const owner = pGet(entry, `SELECT id FROM ${ownerType} WHERE id = ?`, [ownerId]);
  if (!owner) return { errors: [{ field: 'owner_id', message: '关联对象不存在' }] };
  const id = genId('att');
  pRun(entry,
    'INSERT INTO attachment (id, project_id, owner_type, owner_id, filename, path, size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [id, entry.project.id, ownerType, ownerId, filename, filePath, size || 0, now()]);
  return { data: pGet(entry, 'SELECT * FROM attachment WHERE id = ?', [id]) };
}
export function deleteAttachment(id, projectId) {
  const loc = locate('attachment', id, projectId);
  if (loc.errors) return locError(loc);
  pRun(loc.entry, 'DELETE FROM attachment WHERE id = ?', [id]);
  safeUnlink(loc.row.path);
  return { data: { deleted: true } };
}

// ─── 资料库：doc / acceptance / requirement（由 tools/sync_legend_library.py 同步，只读） ───
function libEntries(projectId) {
  if (!projectId) return listProjectDbs();
  const entry = getProjectDb(projectId);
  return entry ? [entry] : [];
}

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

// 需求闭环的 SQL CTE：把「计划状态 + 测试统计 → 需求派生状态/缺口判断」下推到 SQLite，
// 供 listRequirements / listAcceptance / getRequirementSummary 共用。
// 输出 req_closed：requirement 全列 + 内部字段（_rowid/_plan_count/_acceptance_total/_test_group_total/_test_run_total/_test_passed_total/_derived_status）
function requirementClosureCte(entry) {
  const pid = entry.project.id;
  const planIdsExpr = jsonArrayExpr('r.plan_ids');
  const sql = `
WITH plan_stats AS (
  SELECT p.id, p.status,
    ${configTestCaseCountExpr('p')} AS test_cases,
    (SELECT COUNT(*) FROM test_run tr WHERE tr.plan_id = p.id) AS run_total,
    (SELECT COUNT(*) FROM test_run tr WHERE tr.plan_id = p.id AND tr.status = 'passed') AS run_passed,
    (SELECT tr.status FROM test_run tr WHERE tr.plan_id = p.id ORDER BY tr.started_at DESC, tr.id DESC LIMIT 1) AS last_status
  FROM plan p WHERE p.project_id = ?
),
req_plan AS (
  SELECT r.key AS req_key, ps.id AS plan_id, ps.status, ps.test_cases, ps.run_total, ps.run_passed, ps.last_status
  FROM requirement r
  JOIN json_each(${planIdsExpr}) j
  JOIN plan_stats ps ON ps.id = j.value
  WHERE r.project_id = ?
),
req_agg AS (
  SELECT r.key,
    COUNT(rp.plan_id) AS plan_count,
    COALESCE(SUM(CASE WHEN rp.status IS NOT NULL AND rp.status <> 'archived' THEN 1 ELSE 0 END), 0) AS active_count,
    COALESCE(SUM(CASE WHEN rp.status IS NOT NULL AND rp.status <> 'archived' AND rp.status = 'in_progress' THEN 1 ELSE 0 END), 0) AS in_progress_count,
    COALESCE(SUM(CASE WHEN rp.status IS NOT NULL AND rp.status <> 'archived' AND rp.status = 'planning' THEN 1 ELSE 0 END), 0) AS planning_count,
    COALESCE(SUM(CASE WHEN rp.status IS NOT NULL AND rp.status <> 'archived' AND rp.status = 'done' THEN 1 ELSE 0 END), 0) AS done_count,
    COALESCE(SUM(rp.test_cases), 0) AS test_case_total,
    COALESCE(SUM(rp.run_total), 0) AS test_run_total,
    COALESCE(SUM(rp.run_passed), 0) AS test_passed_total,
    COALESCE(MAX(CASE WHEN rp.last_status = 'failed' THEN 1 ELSE 0 END), 0) AS last_failed
  FROM requirement r
  LEFT JOIN req_plan rp ON rp.req_key = r.key
  WHERE r.project_id = ?
  GROUP BY r.key
),
req_closed AS (
  SELECT r.*, r.rowid AS _rowid,
    COALESCE(a.plan_count, 0) AS _plan_count,
    ${jsonArrayLenExpr('r.acceptance_ids')} AS _acceptance_total,
    ${jsonArrayLenExpr('r.test_group_ids')} AS _test_group_total,
    COALESCE(a.test_run_total, 0) AS _test_run_total,
    COALESCE(a.test_passed_total, 0) AS _test_passed_total,
    CASE
      WHEN r.archived = 1 THEN 'archived'
      WHEN COALESCE(a.plan_count, 0) = 0 THEN 'unplanned'
      WHEN COALESCE(a.active_count, 0) = 0 THEN 'archived'
      WHEN COALESCE(a.in_progress_count, 0) > 0 THEN 'in_progress'
      WHEN a.active_count = a.planning_count THEN 'planned'
      WHEN a.active_count = a.done_count THEN
        CASE
          WHEN COALESCE(a.last_failed, 0) = 1 THEN 'test_failed'
          WHEN COALESCE(a.test_passed_total, 0) > 0 THEN 'implemented'
          WHEN COALESCE(a.test_run_total, 0) > 0 THEN 'test_failed'
          ELSE 'pending_test'
        END
      ELSE 'partial'
    END AS _derived_status
  FROM requirement r LEFT JOIN req_agg a ON a.key = r.key
  WHERE r.project_id = ?
)`;
  return { sql, params: [pid, pid, pid, pid] };
}

const REQ_GAP_SQL = {
  no_plan: `_plan_count = 0`,
  no_test_case: `_plan_count > 0 AND _test_group_total = 0`,
  no_test_record: `_plan_count > 0 AND _test_run_total = 0`,
  no_pass: `_test_run_total > 0 AND _test_passed_total = 0`,
  no_acceptance: `_acceptance_total = 0`,
  done_without_pass: `_derived_status IN ('pending_test', 'test_failed')`,
};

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

// 需求统计：服务端 SQL 聚合派生状态与缺口，不再把全量需求读入内存
// 返回 { data: { total, derived, gaps, stale_link_count } }
export function getRequirementSummary({ projectId } = {}) {
  const derived = {};
  const gaps = {};
  let total = 0;
  let stale = 0;
  for (const entry of libEntries(projectId)) {
    const cte = requirementClosureCte(entry);
    for (const r of pAll(entry,
      `${cte.sql} SELECT _derived_status AS d, COUNT(*) c FROM req_closed WHERE kind = 'requirement' GROUP BY _derived_status`,
      cte.params)) {
      derived[r.d] = (derived[r.d] || 0) + r.c;
      total += r.c;
    }
    const gapRow = pGet(entry,
      `${cte.sql} SELECT
        COALESCE(SUM(CASE WHEN _plan_count = 0 THEN 1 ELSE 0 END), 0) AS g_no_plan,
        COALESCE(SUM(CASE WHEN _plan_count > 0 AND _test_group_total = 0 THEN 1 ELSE 0 END), 0) AS g_no_test_case,
        COALESCE(SUM(CASE WHEN _plan_count > 0 AND _test_run_total = 0 THEN 1 ELSE 0 END), 0) AS g_no_test_record,
        COALESCE(SUM(CASE WHEN _test_run_total > 0 AND _test_passed_total = 0 THEN 1 ELSE 0 END), 0) AS g_no_pass,
        COALESCE(SUM(CASE WHEN _acceptance_total = 0 THEN 1 ELSE 0 END), 0) AS g_no_acceptance,
        COALESCE(SUM(CASE WHEN _derived_status IN ('pending_test', 'test_failed') THEN 1 ELSE 0 END), 0) AS g_done_without_pass,
        COALESCE(SUM(CASE WHEN EXISTS (
          SELECT 1 FROM json_each(${jsonArrayExpr('rc.plan_ids')}) j
          WHERE NOT EXISTS (SELECT 1 FROM plan p WHERE p.id = j.value AND p.project_id = rc.project_id)
        ) THEN 1 ELSE 0 END), 0) AS g_stale
      FROM req_closed rc WHERE rc.kind = 'requirement'`, cte.params);
    if (gapRow) {
      const map = {
        no_plan: gapRow.g_no_plan,
        no_test_case: gapRow.g_no_test_case,
        no_test_record: gapRow.g_no_test_record,
        no_pass: gapRow.g_no_pass,
        no_acceptance: gapRow.g_no_acceptance,
        done_without_pass: gapRow.g_done_without_pass,
      };
      for (const [key, n] of Object.entries(map)) if (n > 0) gaps[key] = (gaps[key] || 0) + n;
      stale += gapRow.g_stale || 0;
    }
  }
  return { data: { total, derived, gaps, stale_link_count: stale } };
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

// ─── MCP 高风险写操作人工确认队列 ───
// AI（MCP）发起的脚本 update/delete 不直接生效，先入队 pending，由 Web 界面人工批准后执行。
function requireEntryForApproval(projectId) {
  const entry = getProjectDb(projectId);
  if (!entry) return { errors: [{ field: 'project_id', message: '项目不存在' }] };
  return { entry };
}
export function createApproval({ projectId, entity, action, targetId, payload = {}, reason = '' }) {
  const { errors, entry } = requireEntryForApproval(projectId);
  if (errors) return { errors };
  if (!['script'].includes(entity)) return { errors: [{ field: 'entity', message: '确认队列暂只支持 script 实体' }] };
  if (!['update', 'delete', 'run'].includes(action)) return { errors: [{ field: 'action', message: 'action 只能是 update / delete / run' }] };
  if (!targetId) return { errors: [{ field: 'target_id', message: 'target_id 必填' }] };
  const id = genId('appr');
  pRun(entry,
    'INSERT INTO approval (id, project_id, entity, action, target_id, payload, status, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, projectId, entity, action, targetId, JSON.stringify(payload), 'pending', reason, now()]);
  return { data: { id, status: 'pending' } };
}
export function listApprovals(projectId, { page, limit } = {}) {
  const { errors, entry } = requireEntryForApproval(projectId);
  if (errors) return { errors };
  const paging = parsePaging({ page, limit });
  const total = pGet(entry, 'SELECT COUNT(*) c FROM approval WHERE project_id = ?', [projectId]).c || 0;
  const sql = 'SELECT * FROM approval WHERE project_id = ? ORDER BY created_at DESC, id ASC'
    + (paging.paginated ? ' LIMIT ? OFFSET ?' : '');
  const params = paging.paginated ? [projectId, paging.limit, paging.offset] : [projectId];
  const list = pAll(entry, sql, params);
  return pageResult(list, total, paging);
}
export function decideApproval(id, approved, projectId) {
  const { errors, entry } = requireEntryForApproval(projectId);
  if (errors) return { errors };
  const row = pGet(entry, 'SELECT * FROM approval WHERE id = ?', [id]);
  if (!row) return { errors: [{ field: 'id', message: '确认请求不存在' }] };
  if (row.status !== 'pending') return { errors: [{ field: 'status', message: `该请求已处理（${row.status}）` }] };
  let result = { data: { approved, status: approved ? 'approved' : 'rejected' } };
  if (approved) {
    const payload = parseJson(row.payload, {});
    try {
      if (row.entity === 'script' && row.action === 'update') result = updateScript(row.target_id, payload);
      else if (row.entity === 'script' && row.action === 'delete') result = deleteScript(row.target_id, projectId);
      else if (row.entity === 'script' && row.action === 'run') {
        // 人工批准后才真正执行 gate=confirm 的高风险脚本
        result = runScript(row.target_id, { ...payload, confirm: true, confirm_note: payload.confirm_note || '人工确认队列批准执行' });
      }
    } catch (e) {
      pRun(entry, 'UPDATE approval SET status = ?, decided_at = ? WHERE id = ?', ['failed', now(), id]);
      return { errors: [{ field: 'execute', message: e?.message || '执行失败' }] };
    }
    if (result.errors) {
      pRun(entry, 'UPDATE approval SET status = ?, decided_at = ? WHERE id = ?', ['failed', now(), id]);
      return { errors: result.errors };
    }
  }
  pRun(entry, 'UPDATE approval SET status = ?, decided_at = ? WHERE id = ?',
    [approved ? 'approved' : 'rejected', now(), id]);
  return { data: { approved, status: approved ? 'approved' : 'rejected', result: result.data } };
}

// ─── 菜单配置（全局，存注册库 nav_config 表，不按项目隔离）───
const NAV_NAMES_KEY = 'nav_names';
const NAV_ORDER_KEY = 'nav_order';

function readNavConfig() {
  const namesRow = regGet('SELECT value FROM nav_config WHERE key = ?', [NAV_NAMES_KEY]);
  const orderRow = regGet('SELECT value FROM nav_config WHERE key = ?', [NAV_ORDER_KEY]);
  let names = {};
  let order = [];
  try { names = namesRow ? JSON.parse(namesRow.value) : {}; } catch { names = {}; }
  if (typeof names !== 'object' || names === null || Array.isArray(names)) names = {};
  try { order = orderRow ? JSON.parse(orderRow.value) : []; } catch { order = []; }
  if (!Array.isArray(order)) order = [];
  return { names, order };
}

// 读取菜单配置（名称覆盖 + 排序）
export function getNavConfig() {
  return { data: readNavConfig() };
}

// 保存单个菜单名称覆盖（name 为空则清除该覆盖）
export function saveNavName(key, name) {
  if (typeof key !== 'string' || !key.trim()) return { errors: [{ field: 'key', message: 'key 为必填项' }] };
  const { names } = readNavConfig();
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (trimmed) {
    names[key] = trimmed;
  } else {
    delete names[key];
  }
  regRun('INSERT OR REPLACE INTO nav_config (key, value) VALUES (?, ?)', [NAV_NAMES_KEY, JSON.stringify(names)]);
  return { data: { key, name: trimmed || null } };
}

// 保存菜单排序（完整数组替换）
export function saveNavOrder(order) {
  if (!Array.isArray(order)) return { errors: [{ field: 'order', message: 'order 必须为数组' }] };
  regRun('INSERT OR REPLACE INTO nav_config (key, value) VALUES (?, ?)', [NAV_ORDER_KEY, JSON.stringify(order)]);
  return { data: { order } };
}

// 重置全部菜单配置（名称覆盖 + 排序）
export function resetNavConfig() {
  regRun('DELETE FROM nav_config WHERE key IN (?, ?)', [NAV_NAMES_KEY, NAV_ORDER_KEY]);
  return { data: true };
}
