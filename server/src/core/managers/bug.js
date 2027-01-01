import fs from 'node:fs';
import path from 'node:path';
import { getProjectDb, pAll, pGet, pRun, now } from '../db.js';
import { validateBug } from '../validation.js';
import { recordChangeLog } from '../libraryWrite.js';
import { genId, parsePaging, pageResult, resolveSort, pagedQueryAcross, applyQ, locError, locate, requireEntry, findByIdempotencyKey, planEntries } from '../shared.js';
import { applySummary, normalizeBug } from './common.js';
import { safeUnlink } from './attachment.js';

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
