import { getProjectDb, pAll, pGet, pRun, now } from '../db.js';
import { validateScript } from '../validation.js';
import { genId, parsePaging, pageResult, resolveSort, pagedQueryAcross, applyQ, locError, locate, requireEntry, findByIdempotencyKey, planEntries } from '../shared.js';
import { applySummary, normalizeScript } from './common.js';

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
