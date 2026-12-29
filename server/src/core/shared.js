// shared.js — 业务层通用辅助（从 managers.js 抽出）：id/JSON/分页/排序/跨库分页/模糊匹配/实体定位
import fs from 'node:fs';
import crypto from 'node:crypto';
import { getProjectDb, listProjectDbs, pAll, pGet } from './db.js';

// ─── 通用辅助 ───
export function genId(prefix) {
  // 强唯一 id：UUID 杜绝多人协作/合并时的撞号（时间戳+随机位理论可能撞）
  return `${prefix}_${crypto.randomUUID()}`;
}

export function parseJson(text, fallback) {
  try {
    const v = JSON.parse(text);
    return v === null || v === undefined ? fallback : v;
  } catch {
    return fallback;
  }
}

// 分页：未传 page/limit 时返回全部（AI/MCP 场景不静默截断）；传了则下推到 SQL LIMIT/OFFSET
export function hasPagingValue(v) {
  return v !== undefined && v !== null && v !== '';
}
export function parsePaging({ page, limit } = {}) {
  if (!hasPagingValue(page) && !hasPagingValue(limit)) {
    return { paginated: false, page: 1, limit: null, offset: 0 };
  }
  const p = Math.max(1, parseInt(page, 10) || 1);
  const l = Math.max(1, parseInt(limit, 10) || 10);
  return { paginated: true, page: p, limit: l, offset: (p - 1) * l };
}

// 统一分页元数据：保留 list/total 兼容旧调用方，额外返回 page/page_size/total_pages/has_more
export function pageResult(list, total, paging) {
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

export const compareCreatedDescIdAsc = (a, b) => (
  String(b.created_at || '').localeCompare(String(a.created_at || ''))
  || String(a.id || '').localeCompare(String(b.id || ''))
);
export const compareStartedDescIdAsc = (a, b) => (
  String(b.started_at || '').localeCompare(String(a.started_at || ''))
  || String(a.id || '').localeCompare(String(b.id || ''))
);
export const compareIdAsc = (a, b) => {
  const ia = String(a.id || a.key || '');
  const ib = String(b.id || b.key || '');
  return ia === ib ? 0 : (ia < ib ? -1 : 1);
};
export const compareStageSort = (a, b) => (
  (Number(a.sort || 0) - Number(b.sort || 0))
  || String(a.created_at || '').localeCompare(String(b.created_at || ''))
  || String(a.id || '').localeCompare(String(b.id || ''))
);
// 跨库合并时 rowid 各自从 1 开始，同 rowid 再按项目 id / 主键兜底，保证顺序稳定
export const compareRowIdAsc = (a, b) => (
  (Number(a._rowid || 0) - Number(b._rowid || 0))
  || (String(a.project_id || '') < String(b.project_id || '') ? -1 : String(a.project_id || '') > String(b.project_id || '') ? 1 : 0)
  || compareIdAsc(a, b)
);

// ─── 列表排序（sort_by / sort_order）───
// 每个列表声明可用字段：expr(SQL 表达式，NULL 用 COALESCE 兜底) / get(行取值) / type(string|number)。
// 同一份 spec 同时产出 SQL ORDER BY 与跨库合并 compare，保证单库/多库顺序一致。
export function compareSortValues(a, b, type) {
  if (type === 'number') {
    const na = Number(a ?? 0);
    const nb = Number(b ?? 0);
    return na === nb ? 0 : (na < nb ? -1 : 1);
  }
  const sa = String(a ?? '');
  const sb = String(b ?? '');
  return sa === sb ? 0 : (sa < sb ? -1 : 1);
}
export function resolveSort({ sortBy, sortOrder } = {}, spec, defaultField, defaultOrder = 'desc', tie = { sql: 'id ASC', cmp: compareIdAsc }) {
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
export const jsonArrayExpr = (col) => `CASE WHEN json_valid(${col}) THEN CASE WHEN json_type(${col}) = 'array' THEN ${col} ELSE '[]' END ELSE '[]' END`;
export const jsonArrayLenExpr = (col) => `CASE WHEN json_valid(${col}) THEN CASE WHEN json_type(${col}) = 'array' THEN json_array_length(${col}) ELSE 0 END ELSE 0 END`;
// 计划验收用例计数：独立表 plan_test_case（不再从 plan.config JSON 列里数）
export const configTestCaseCountExpr = (alias) => `(SELECT COUNT(*) FROM plan_test_case ptc WHERE ptc.plan_id = ${alias}.id)`;
// 配置对象取值：已 hydrate 的 plan.config 是对象，老数据/外部调用可能是 JSON 文本
export const cfgObj = (c) => (c && typeof c === 'object' ? c : parseJson(c, {}));

// 多个项目库（不传 project_id）时的统一 SQL 分页：
// 单库直接 LIMIT/OFFSET；多库各取前 offset+limit 行按同一排序合并后切片（有界读取，不全表加载）
export function pagedQueryAcross(entries, paging, { whereFor, countSql, selectSql, orderBy, compare }) {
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
export function pagedPartsAcross(parts, paging, { orderBy, compare, selectSql }) {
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

export function escapeLike(term) {
  return String(term).replace(/[\\%_]/g, (m) => `\\${m}`);
}

// 多关键词 AND 模糊匹配：每个词命中任一列即可
export function applyQ(where, params, q, columns) {
  if (!q || !String(q).trim()) return;
  const terms = String(q).trim().split(/\s+/).filter(Boolean).slice(0, 8);
  for (const term of terms) {
    const pat = `%${escapeLike(term)}%`;
    const clause = columns.map((c) => `${c} LIKE ? ESCAPE '\\'`).join(' OR ');
    where.push(`(${clause})`);
    for (let i = 0; i < columns.length; i++) params.push(pat);
  }
}

export function sortRows(rows) {
  return rows.sort(compareCreatedDescIdAsc);
}


// 在指定项目库或全部项目库中定位一条记录；省略 projectId 时若命中多个项目必须报歧义，避免读错数据
export function ambiguousMatchError(id, matches) {
  const names = matches.map((m) => m.entry.project.name || m.entry.project.id).join('、');
  return {
    errors: [{ field: 'project_id', message: `记录 ${id} 在多个项目中存在（${names}），请指定 project_id` }],
    ambiguous: true,
  };
}
export const locError = (loc) => ({ errors: loc.errors, ...(loc.ambiguous ? { ambiguous: true } : {}) });

// 实体不存在时的行动导向提示：告诉调用方去哪拿合法 ID（AI/Agent 据此可自行纠正）
export const ENTITY_LIST_HINTS = {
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
export function notFoundError(table, id) {
  const hint = ENTITY_LIST_HINTS[table] ? `（${ENTITY_LIST_HINTS[table]}）` : '';
  return { errors: [{ field: 'id', message: `记录 ${id} 不存在${hint}` }], notFound: true };
}

export function locate(table, id, projectId) {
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

export function requireEntry(projectId) {
  const entry = getProjectDb(projectId);
  if (!entry) return { errors: [{ field: 'project_id', message: '项目不存在' }] };
  return { entry };
}

export function findByIdempotencyKey(entry, table, key) {
  if (!key) return null;
  return pGet(entry, `SELECT * FROM ${table} WHERE client_request_id = ?`, [key]);
}

export function dirExists(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}

export function libEntries(projectId) {
  if (!projectId) return listProjectDbs();
  const entry = getProjectDb(projectId);
  return entry ? [entry] : [];
}

export function planEntries(projectId) {
  if (projectId) {
    const entry = getProjectDb(projectId);
    return entry ? [entry] : [];
  }
  return listProjectDbs();
}
