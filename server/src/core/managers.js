// managers.js — 业务层：CRUD + 幂等（client_request_id）+ 模糊查询/分类/状态筛选
// 存储：注册库（project 表）+ 每项目独立本地库 <project>/.dev-board/dev-board.db
// 写操作全部经过 validation；REST 与 MCP 共用本层
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import {
  regAll, regGet, regRun, getProjectDb, listProjectDbs, closeProjectDbs,
  pAll, pGet, pRun, projectDataDir, now,
} from './db.js';
import {
  validateProject, validatePlan, validateBug, validateScript, validateLink,
  validateScriptRunOptions, validateManualVerification,
  ATTACHMENT_OWNER_TYPES,
} from './validation.js';
import { initProjectConstraints } from './constraints.js';

// ─── 通用辅助 ───
function genId(prefix) {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function parseJson(text, fallback) {
  try {
    const v = JSON.parse(text);
    return v === null || v === undefined ? fallback : v;
  } catch {
    return fallback;
  }
}

// 分页：未传 page/limit 时返回全部（AI/MCP 场景不静默截断）；传了则切片
function paginate(rows, { page, limit } = {}) {
  const hasPage = page !== undefined && page !== null && page !== '';
  const hasLimit = limit !== undefined && limit !== null && limit !== '';
  if (!hasPage && !hasLimit) return { list: rows, total: rows.length };
  const p = Math.max(1, parseInt(page, 10) || 1);
  const l = Math.max(1, parseInt(limit, 10) || 10);
  const total = rows.length;
  const start = (p - 1) * l;
  return { list: rows.slice(start, start + l), total };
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
  return rows.sort((a, b) => (
    String(b.created_at || '').localeCompare(String(a.created_at || ''))
    || String(a.id || '').localeCompare(String(b.id || ''))
  ));
}

const normalizePlan = (r) => (r ? { ...r, config: parseJson(r.config, {}) } : r);

// 列表用的精简计划：config 只保留卡片展示需要的字段 + 各类计数（完整内容用 GET /plans/:id 取）
function slimPlan(row, transferredBugCount = 0) {
  const p = normalizePlan(row);
  const c = (p.config && typeof p.config === 'object') ? p.config : {};
  return {
    ...p,
    config: {
      summary: c.summary || '',
      acceptance: c.acceptance || '',
      linked_bugs: Array.isArray(c.linked_bugs) ? c.linked_bugs : [],
      fields: Array.isArray(c.fields) ? c.fields : [],
    },
    checklist_count: Array.isArray(c.checklist) ? c.checklist.length : 0,
    test_case_count: Array.isArray(c.test_cases) ? c.test_cases.length : 0,
    config_count: Array.isArray(c.configs?.tables) ? c.configs.tables.length : 0,
    doc_count: (c.docs && typeof c.docs === 'object' && !Array.isArray(c.docs)) ? Object.keys(c.docs).length : 0,
    transferred_bug_count: transferredBugCount,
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
const normalizeScript = (r) => (r ? { ...r, params: parseJson(r.params, {}), secret_params: parseJson(r.secret_params, []) } : r);

// 在指定项目库或全部项目库中定位一条记录
function locate(table, id, projectId) {
  if (projectId) {
    const entry = getProjectDb(projectId);
    if (!entry) return { errors: [{ field: 'project_id', message: '项目不存在' }] };
    const row = pGet(entry, `SELECT * FROM ${table} WHERE id = ?`, [id]);
    if (!row) return { errors: [{ field: 'id', message: '记录不存在' }], notFound: true };
    return { entry, row };
  }
  for (const entry of listProjectDbs()) {
    const row = pGet(entry, `SELECT * FROM ${table} WHERE id = ?`, [id]);
    if (row) return { entry, row };
  }
  return { errors: [{ field: 'id', message: '记录不存在' }], notFound: true };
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

export function listProjects({ page, limit } = {}) {
  const rows = regAll('SELECT * FROM project ORDER BY created_at DESC').map(withCounts);
  return paginate(rows, { page, limit });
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
  if (body.client_request_id && existing) return { data: withCounts(existing) };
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
  return { data: withCounts(regGet('SELECT * FROM project WHERE id = ?', [id])) };
}
export function deleteProject(id) {
  const existing = regGet('SELECT * FROM project WHERE id = ?', [id]);
  if (!existing) return { errors: [{ field: 'id', message: '项目不存在' }] };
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

export function listPlans({ projectId, q, category, status, priority, page, limit } = {}) {
  const rows = [];
  for (const entry of planEntries(projectId)) {
    const where = ['project_id = ?'];
    const params = [entry.project.id];
    if (category) { where.push('category = ?'); params.push(category); }
    if (status) { where.push('status = ?'); params.push(status); }
    if (priority) { where.push('priority = ?'); params.push(priority); }
    applyQ(where, params, q, PLAN_SEARCH_COLS);
    const part = pAll(entry, `SELECT * FROM plan WHERE ${where.join(' AND ')}`, params);
    // 统计各计划被转需求的 Bug 数（status='transferred' 且 plan_id 指向该计划）
    const transferredCounts = {};
    for (const r of pAll(entry, "SELECT plan_id, COUNT(*) c FROM bug WHERE status = 'transferred' AND plan_id IS NOT NULL GROUP BY plan_id")) {
      transferredCounts[r.plan_id] = r.c;
    }
    rows.push(...part.map((row) => slimPlan(row, transferredCounts[row.id] || 0)));
  }
  return paginate(sortRows(rows), { page, limit });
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
  if (loc.errors) return { errors: loc.errors };
  return { data: normalizePlan(loc.row) };
}

export function createPlan(body) {
  const errors = validatePlan(body);
  if (errors.length) return { errors };
  const { entry, errors: pErr } = requireEntry(body.project_id);
  if (pErr) return { errors: pErr };
  const dup = findByIdempotencyKey(entry, 'plan', body.client_request_id);
  if (dup) return { data: normalizePlan(dup) };
  const id = genId('plan');
  pRun(entry,
    `INSERT INTO plan (id, project_id, title, category, priority, status, config, created_at, updated_at, client_request_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, entry.project.id, body.title, body.category || '', body.priority || '', body.status || 'planning',
      JSON.stringify(body.config || {}), now(), now(), body.client_request_id || null]);
  return { data: normalizePlan(pGet(entry, 'SELECT * FROM plan WHERE id = ?', [id])) };
}

export function updatePlan(id, body) {
  const errors = validatePlan(body, { partial: true });
  if (errors.length) return { errors };
  const loc = locate('plan', id, body.project_id);
  if (loc.errors) return { errors: loc.errors };
  const { entry, row: existing } = loc;
  const next = { ...existing };
  if (body.title !== undefined) next.title = body.title;
  if (body.status !== undefined) next.status = body.status;
  if (body.category !== undefined) next.category = body.category;
  if (body.priority !== undefined) next.priority = body.priority;
  if (body.config !== undefined) {
    // 浅合并，避免编辑弹窗只提交部分字段时丢掉 summary / checklist / test_cases / linked_bugs
    next.config = JSON.stringify({ ...parseJson(existing.config, {}), ...body.config });
  }
  next.updated_at = now();
  pRun(entry,
    'UPDATE plan SET title = ?, status = ?, category = ?, priority = ?, config = ?, updated_at = ? WHERE id = ?',
    [next.title, next.status, next.category, next.priority, next.config, next.updated_at, id]);
  return { data: normalizePlan(pGet(entry, 'SELECT * FROM plan WHERE id = ?', [id])) };
}

export function deletePlan(id, projectId) {
  const loc = locate('plan', id, projectId);
  if (loc.errors) return { errors: loc.errors };
  const { entry } = loc;
  entry.db.exec('BEGIN');
  try {
    // 关联 Bug 与测试记录的计划引用置空，避免悬挂引用
    pRun(entry, 'UPDATE bug SET plan_id = NULL WHERE plan_id = ?', [id]);
    pRun(entry, 'UPDATE test_run SET plan_id = NULL WHERE plan_id = ?', [id]);
    pRun(entry, "DELETE FROM link WHERE source_type = 'plan' AND source_id = ?", [id]);
    pRun(entry, 'DELETE FROM plan WHERE id = ?', [id]);
    entry.db.exec('COMMIT');
  } catch (err) {
    entry.db.exec('ROLLBACK');
    throw err;
  }
  return { data: { deleted: true } };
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

export function listBugs({ projectId, planId, q, category, status, severity, focus, page, limit } = {}) {
  const rows = [];
  for (const entry of planEntries(projectId)) {
    const where = ['project_id = ?'];
    const params = [entry.project.id];
    if (planId) { where.push('plan_id = ?'); params.push(planId); }
    if (category) { where.push('type = ?'); params.push(category); }
    if (status) { where.push('status = ?'); params.push(status); }
    if (severity) { where.push('severity = ?'); params.push(severity); }
    if (focus !== undefined && focus !== null && focus !== '') {
      const f = focus === true || focus === 1 || focus === '1' || focus === 'true';
      where.push('focus = ?'); params.push(f ? 1 : 0);
    }
    applyQ(where, params, q, BUG_SEARCH_COLS);
    const part = pAll(entry, `SELECT * FROM bug WHERE ${where.join(' AND ')}`, params).map(normalizeBug);
    rows.push(...part);
  }
  const result = paginate(sortRows(rows), { page, limit });
  attachBugMedia(result.list);
  return result;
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
    for (const r of pAll(entry, `SELECT status, COUNT(*) c FROM bug WHERE ${where.join(' AND ')} GROUP BY status`, params)) {
      counts[r.status || ''] = (counts[r.status || ''] || 0) + r.c;
      total += r.c;
    }
  }
  return { total, counts };
}

export function getBug(id, projectId) {
  const loc = locate('bug', id, projectId);
  if (loc.errors) return { errors: loc.errors };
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
  pRun(entry,
    `INSERT INTO bug (id, project_id, plan_id, title, type, description, steps, actual, expected, code_location, source,
       related_bugs, fix_info, env, severity, status, focus, focus_reason, raw_md, created_at, updated_at, client_request_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, entry.project.id, body.plan_id || null, body.title, body.type || '', body.description || '',
      body.steps || '', body.actual || '', body.expected || '', body.code_location || '', body.source || '',
      JSON.stringify(body.related_bugs || []), JSON.stringify(body.fix_info || {}), body.env || '',
      body.severity || 'normal', body.status || 'open', body.focus ? 1 : 0, body.focus_reason || '',
      body.raw_md || '', now(), now(), body.client_request_id || null]);
  return { data: normalizeBug(pGet(entry, 'SELECT * FROM bug WHERE id = ?', [id])) };
}

export function updateBug(id, body) {
  const errors = validateBug(body, { partial: true });
  if (errors.length) return { errors };
  const loc = locate('bug', id, body.project_id);
  if (loc.errors) return { errors: loc.errors };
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
  if (next.status === 'transferred' && !next.plan_id) {
    return { errors: [{ field: 'plan_id', message: 'status 为 transferred 时 plan_id 必填' }] };
  }
  next.updated_at = now();
  pRun(entry,
    `UPDATE bug SET plan_id = ?, title = ?, type = ?, description = ?, steps = ?, actual = ?, expected = ?,
       code_location = ?, source = ?, related_bugs = ?, fix_info = ?, env = ?, severity = ?, status = ?,
       focus = ?, focus_reason = ?, raw_md = ?, updated_at = ? WHERE id = ?`,
    [next.plan_id, next.title, next.type, next.description, next.steps, next.actual, next.expected,
      next.code_location, next.source, next.related_bugs, next.fix_info, next.env, next.severity, next.status,
      next.focus, next.focus_reason, next.raw_md || '', next.updated_at, id]);
  return { data: normalizeBug(pGet(entry, 'SELECT * FROM bug WHERE id = ?', [id])) };
}

export function deleteBug(id, projectId) {
  const loc = locate('bug', id, projectId);
  if (loc.errors) return { errors: loc.errors };
  const { entry } = loc;
  const atts = pAll(entry, "SELECT * FROM attachment WHERE owner_type = 'bug' AND owner_id = ?", [id]);
  entry.db.exec('BEGIN');
  try {
    pRun(entry, "DELETE FROM link WHERE source_type = 'bug' AND source_id = ?", [id]);
    pRun(entry, 'DELETE FROM test_run WHERE bug_id = ?', [id]);
    pRun(entry, "DELETE FROM attachment WHERE owner_type = 'bug' AND owner_id = ?", [id]);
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
  if (loc.errors) return { errors: loc.errors };
  pRun(loc.entry, 'UPDATE bug SET archived = ?, updated_at = ? WHERE id = ?', [archived ? 1 : 0, now(), id]);
  return { data: normalizeBug(pGet(loc.entry, 'SELECT * FROM bug WHERE id = ?', [id])) };
}
export function verifyBug(id, projectId) {
  const loc = locate('bug', id, projectId);
  if (loc.errors) return { errors: loc.errors };
  pRun(loc.entry, 'UPDATE bug SET verified_at = ?, updated_at = ? WHERE id = ?', [now(), now(), id]);
  return { data: normalizeBug(pGet(loc.entry, 'SELECT * FROM bug WHERE id = ?', [id])) };
}
// AI 意见落库（详情页可回显）
export function setBugAiOpinion(id, opinion, projectId) {
  const loc = locate('bug', id, projectId);
  if (loc.errors) return { errors: loc.errors };
  pRun(loc.entry, 'UPDATE bug SET ai_opinion = ?, updated_at = ? WHERE id = ?', [String(opinion || ''), now(), id]);
  return { data: normalizeBug(pGet(loc.entry, 'SELECT * FROM bug WHERE id = ?', [id])) };
}

// ─── script ───
export function listScripts({ projectId, q, type, regex, page, limit } = {}) {
  const rows = [];
  for (const entry of planEntries(projectId)) {
    const where = ['project_id = ?'];
    const params = [entry.project.id];
    applyQ(where, params, q, ['name', 'command', 'type', 'description']);
    if (type) { where.push('type = ?'); params.push(type); }
    rows.push(...pAll(entry, `SELECT * FROM script WHERE ${where.join(' AND ')}`, params).map(normalizeScript));
  }
  // 意图正则收窄：在 q 模糊匹配基础上，用正则进一步筛（脚本数量增长后贴合「知道想做什么但记不起名字」）
  let filtered = sortRows(rows);
  if (regex) {
    let re;
    try { re = new RegExp(regex, 'i'); } catch { return { list: [], total: 0 }; }
    filtered = filtered.filter((s) => re.test(s.name || '') || re.test(s.command || '') || re.test(s.description || '') || re.test(s.type || ''));
    return { list: filtered, total: filtered.length }; // 意图搜索返回全量，不截断分页
  }
  return paginate(filtered, { page, limit });
}
export function getScript(id, projectId) {
  const loc = locate('script', id, projectId);
  if (loc.errors) return { errors: loc.errors };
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
    `INSERT INTO script (id, project_id, name, type, command, description, params, timeout, gate, secret_params, created_at, updated_at, client_request_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, entry.project.id, body.name, body.type, body.command, body.description || '', JSON.stringify(body.params || {}),
      body.timeout || 300, body.gate || 'none', JSON.stringify(body.secret_params || []), now(), now(), body.client_request_id || null]);
  return { data: normalizeScript(pGet(entry, 'SELECT * FROM script WHERE id = ?', [id])) };
}
export function updateScript(id, body) {
  const errors = validateScript(body, { partial: true });
  if (errors.length) return { errors };
  const loc = locate('script', id, body.project_id);
  if (loc.errors) return { errors: loc.errors };
  const { entry, row: existing } = loc;
  const next = { ...existing };
  for (const k of ['name', 'type', 'command', 'timeout', 'description', 'gate']) if (body[k] !== undefined) next[k] = body[k];
  if (body.params !== undefined) next.params = JSON.stringify(body.params);
  if (body.secret_params !== undefined) next.secret_params = JSON.stringify(body.secret_params);
  next.updated_at = now();
  pRun(entry,
    'UPDATE script SET name = ?, type = ?, command = ?, description = ?, params = ?, timeout = ?, gate = ?, secret_params = ?, updated_at = ? WHERE id = ?',
    [next.name, next.type, next.command, next.description || '', next.params, next.timeout, next.gate || 'none', next.secret_params || '[]', next.updated_at, id]);
  return { data: normalizeScript(pGet(entry, 'SELECT * FROM script WHERE id = ?', [id])) };
}
export function deleteScript(id, projectId) {
  const loc = locate('script', id, projectId);
  if (loc.errors) return { errors: loc.errors };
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
  const rows = [];
  for (const entry of planEntries(projectId)) {
    const where = ['project_id = ?'];
    const params = [entry.project.id];
    if (scriptId) { where.push('script_id = ?'); params.push(scriptId); }
    if (sourceType) { where.push('source_type = ?'); params.push(sourceType); }
    if (sourceId) { where.push('source_id = ?'); params.push(sourceId); }
    const part = pAll(entry, `SELECT * FROM link WHERE ${where.join(' AND ')} ORDER BY created_at DESC`, params)
      .map((l) => enrichLink(entry, l));
    rows.push(...part);
  }
  return paginate(rows, { page, limit });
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
  if (loc.errors) return { errors: loc.errors };
  pRun(loc.entry, 'DELETE FROM link WHERE id = ?', [id]);
  return { data: { deleted: true } };
}

// ─── test_run ───
export function listTestRuns({ projectId, scriptId, bugId, planId, kind, status, page, limit } = {}) {
  const rows = [];
  for (const entry of planEntries(projectId)) {
    const where = ['tr.project_id = ?'];
    const params = [entry.project.id];
    if (scriptId) { where.push('tr.script_id = ?'); params.push(scriptId); }
    if (bugId) { where.push('tr.bug_id = ?'); params.push(bugId); }
    if (planId) { where.push('tr.plan_id = ?'); params.push(planId); }
    if (kind) { where.push('tr.kind = ?'); params.push(kind); }
    if (status) { where.push('tr.status = ?'); params.push(status); }
    const part = pAll(entry,
      `SELECT tr.*, s.name AS script_name, b.title AS bug_title, p.title AS plan_title
       FROM test_run tr
       LEFT JOIN script s ON s.id = tr.script_id
       LEFT JOIN bug b ON b.id = tr.bug_id
       LEFT JOIN plan p ON p.id = tr.plan_id
       WHERE ${where.join(' AND ')}
       ORDER BY tr.started_at DESC`,
      params);
    rows.push(...part);
  }
  rows.sort((a, b) => String(b.started_at || '').localeCompare(String(a.started_at || '')));
  return paginate(rows, { page, limit });
}
export function getTestRun(id, projectId) {
  const loc = locate('test_run', id, projectId);
  if (loc.errors) return { errors: loc.errors };
  return { data: loc.row };
}
function createTestRun(entry, { scriptId = null, bugId = null, planId = null, kind = 'script', status = 'running', scriptSnapshot = null }) {
  const id = genId('run');
  pRun(entry,
    'INSERT INTO test_run (id, project_id, script_id, bug_id, plan_id, kind, status, script_snapshot, started_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, entry.project.id, scriptId, bugId, planId, kind, status, scriptSnapshot ? JSON.stringify(scriptSnapshot) : '{}', now()]);
  return pGet(entry, 'SELECT * FROM test_run WHERE id = ?', [id]);
}
function finishTestRun(entry, id, { status, exitCode, output }) {
  pRun(entry, 'UPDATE test_run SET status = ?, exit_code = ?, output = ?, finished_at = ? WHERE id = ?',
    [status, exitCode, output, now(), id]);
}

// 人工验证：不跑脚本，直接记录 passed/failed 到 test_run（kind='manual'）并推进 Bug 状态
export function createManualVerification(body) {
  const errors = validateManualVerification(body || {});
  if (errors.length) return { errors };
  const loc = locate('bug', body.bug_id, body.project_id);
  if (loc.errors) return { errors: loc.errors };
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

// ─── 脚本执行（spawn subprocess：无 shell 注入、超时杀进程树、字节截断） ───
const MAX_OUTPUT_BYTES = 200 * 1024;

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
  for (const v of secretValues) {
    const s = String(v ?? '');
    if (s.length >= 4) out = out.split(s).join('***');
  }
  return out;
}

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

function busyRuns(entry, scriptId = null) {
  const where = ['project_id = ?', "status IN ('running', 'queued')"];
  const params = [entry.project.id];
  if (scriptId) { where.push('script_id = ?'); params.push(scriptId); }
  return pAll(entry, `SELECT id, script_id, status FROM test_run WHERE ${where.join(' AND ')} ORDER BY started_at`, params);
}

function skipRun(entry, { scriptId, bugId, planId, cmdHeader, reason, scriptSnapshot = null }) {
  const run = createTestRun(entry, { scriptId, bugId, planId, kind: 'script', status: 'skipped', scriptSnapshot });
  try {
    const snap = scriptSnapshot ? `[script-snapshot] ${JSON.stringify(scriptSnapshot)}\n` : '';
    pRun(entry, 'UPDATE test_run SET exit_code = NULL, output = ?, finished_at = ? WHERE id = ?',
      [`${snap}${cmdHeader}\n[已跳过] ${reason}`, now(), run.id]);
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

function startJob(job) {
  const { entry, project, script, tokens, paramArgs, scriptId, bugId, cmdHeader, runId, projectId } = job;
  const slot = runSlot(projectId);
  slot.active += 1;
  if (job.queuedAt) {
    const waited = Math.max(1, Math.round((Date.now() - job.queuedAt) / 1000));
    job.note = `${job.note || ''}[排队 ${waited}s 后开始执行]\n`;
  }
  try {
    pRun(entry, 'UPDATE test_run SET status = ?, started_at = ? WHERE id = ?', ['running', now(), runId]);
  } catch (err) {
    console.error('[runScript] 排队转运行落库失败:', err.message);
  }

  let child;
  try {
    if (isCmdFile(tokens[0])) {
      child = spawn('cmd.exe', ['/d', '/c', ...tokens, ...paramArgs], { cwd: project.path, windowsHide: true, shell: false });
    } else {
      child = spawn(tokens[0], [...tokens.slice(1), ...paramArgs], { cwd: project.path, windowsHide: true, shell: false });
    }
  } catch (err) {
    closeRunQuiet(entry, runId, { status: 'error', exitCode: null, output: `${cmdHeader}\n启动失败：${err.message}` });
    slot.active = Math.max(0, slot.active - 1);
    pumpQueue(projectId);
    return;
  }

  // 按字节截断，保留前 200KB
  const chunks = [];
  let bytes = 0;
  let truncated = false;
  const append = (buf) => {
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
    const snap = job.scriptSnapshot ? `[script-snapshot] ${JSON.stringify(job.scriptSnapshot)}\n` : '';
    let output = `${snap}${cmdHeader}\n${job.note || ''}${Buffer.concat(chunks).toString('utf8')}`;
    if (note) output += (output ? '\n' : '') + note;
    if (job.secretValues?.length) output = maskSecretsInText(output, job.secretValues);
    if (truncated) output += '\n...[输出已截断，仅保留前 200KB]';
    closeRunQuiet(entry, runId, { status, exitCode, output });
    if (status === 'passed') {
      try { writebackBugStatus(entry, scriptId, status, bugId); } catch (err) { console.error('[runScript] 回写 Bug 失败:', err.message); }
    }
    slot.active = Math.max(0, slot.active - 1);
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

// options: { params?: Record<string, string|number|boolean|null>, bug_id?: string|null, plan_id?: string|null, mode?: 'skip'|'wait' }
// params 与脚本静态 params 浅合并（值为 null 时删除该静态参数）；bug_id / plan_id 省略时回退到脚本已有关联
// mode 只决定冲突处理：skip（默认）遇到同脚本在跑就跳过，wait 排队等待
export function runScript(scriptId, options = {}) {
  const optErrors = validateScriptRunOptions(options || {});
  if (optErrors.length) return { errors: optErrors };
  const loc = locate('script', scriptId);
  if (loc.errors) return { errors: loc.errors };
  const { entry, row: script } = loc;
  const project = entry.project;

  if (!dirExists(project.path)) {
    return { errors: [{ field: 'project_id', message: `项目目录不存在：${project.path}` }] };
  }
  const tokens = tokenizeCommand(script.command);
  if (!tokens.length) return { errors: [{ field: 'command', message: '脚本命令为空' }] };

  const params = { ...parseJson(script.params, {}) };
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

  // 敏感参数遮蔽：命令行预览/输出/历史用 ***，子进程仍拿真实 paramArgs
  const secretKeys = resolveSecretKeys(params, parseJson(script.secret_params, []));
  const secretValues = [...secretKeys].map((k) => params[k]).filter((v) => v !== undefined && v !== null && String(v).length >= 4);
  const displayArgs = maskParamArgs(params, secretKeys);
  const cmdHeader = `$ ${[...tokens, ...displayArgs].join(' ')}`;
  // 脚本定义快照：记录本次执行所基于的脚本版本，便于追溯「这次跑的是哪份脚本」
  const scriptSnapshot = {
    id: script.id, name: script.name, type: script.type, command: script.command,
    params, timeout: script.timeout, gate: script.gate || 'none',
    secret_params: parseJson(script.secret_params, []),
    snapshot_at: now(),
  };

  // 关联 Bug：显式传 bug_id（含 null）优先；省略则取首个已关联 Bug
  let bugId = null;
  if (options.bug_id !== undefined) {
    bugId = options.bug_id || null;
    if (bugId && !pGet(entry, 'SELECT id FROM bug WHERE id = ?', [bugId])) {
      return { errors: [{ field: 'bug_id', message: '关联 Bug 不存在' }] };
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
      return { errors: [{ field: 'plan_id', message: '关联计划不存在' }] };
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
        scriptId, bugId, planId, cmdHeader, scriptSnapshot,
        reason: `同一脚本已有${busy.status === 'queued' ? '排队' : '运行'}中的执行（${busy.id}），按门禁互斥约束本次跳过；如需排队等待请传 mode="wait"`,
      }),
    };
  }

  // 硬约束 2：调试排队 —— 同项目串行，忙时进 FIFO 队列并返回 status=queued
  const slot = runSlot(project.id);
  const queued = slot.active >= RUN_CONCURRENCY || slot.queue.length > 0;
  const run = createTestRun(entry, { scriptId, bugId, planId, kind: 'script', status: queued ? 'queued' : 'running', scriptSnapshot });
  const job = {
    entry, project, script, tokens, paramArgs, scriptId, bugId, cmdHeader,
    secretValues, confirmNote,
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

// 运行态势：供 /api/health 暴露当前运行中 / 排队中任务数（以 test_run 表为准）
export function getRunStats() {
  let running = 0;
  let queued = 0;
  for (const entry of listProjectDbs()) {
    try {
      const row = pGet(entry, "SELECT SUM(CASE WHEN status = 'running' THEN 1 ELSE 0 END) AS running, SUM(CASE WHEN status = 'queued' THEN 1 ELSE 0 END) AS queued FROM test_run WHERE status IN ('running', 'queued')");
      running += Number(row?.running || 0);
      queued += Number(row?.queued || 0);
    } catch { /* 忽略单个项目异常 */ }
  }
  return { running, queued };
}

// 服务启动时把上次残留的 running / queued 记录置为 error（排队中的任务随进程退出而失效）
export function reconcileRunningRuns() {
  runSlots.clear();
  for (const entry of listProjectDbs()) {
    try {
      pRun(entry,
        "UPDATE test_run SET status = 'error', finished_at = ?, output = COALESCE(output, '') || '\n[服务重启，执行/排队中断]' WHERE status IN ('running', 'queued')",
        [now()]);
    } catch { /* 忽略单个项目异常 */ }
  }
}

// ─── attachment ───
function safeUnlink(filePath) {
  try { if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch { /* 忽略 */ }
}

export function listAttachments({ projectId, ownerType, ownerId } = {}) {
  const rows = [];
  for (const entry of planEntries(projectId)) {
    const where = [];
    const params = [];
    if (ownerType !== undefined && ownerType !== '') { where.push('owner_type = ?'); params.push(ownerType); }
    if (ownerId !== undefined && ownerId !== '') { where.push('owner_id = ?'); params.push(ownerId); }
    const sql = `SELECT * FROM attachment ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC`;
    rows.push(...pAll(entry, sql, params));
  }
  rows.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  return rows;
}
export function getAttachment(id, projectId) {
  const loc = locate('attachment', id, projectId);
  if (loc.errors) return { errors: loc.errors };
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
  if (loc.errors) return { errors: loc.errors };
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
  for (const entry of libEntries(projectId)) {
    const row = pGet(entry, `SELECT * FROM ${table} WHERE key = ?`, [key]);
    if (row) return { entry, row };
  }
  return { errors: [{ field: 'key', message: '记录不存在' }], notFound: true };
}

const normalizeAcceptance = (r) => (r ? { ...r, plan_ids: parseJson(r.plan_ids, []), bug_ids: parseJson(r.bug_ids, []) } : r);
const normalizeRequirement = (r) => (r ? {
  ...r,
  acceptance_ids: parseJson(r.acceptance_ids, []),
  plan_ids: parseJson(r.plan_ids, []),
  bug_ids: parseJson(r.bug_ids, []),
  extra: parseJson(r.extra, {}),
  archived: !!r.archived,
  verified_at: r.verified_at || null,
  ai_opinion: r.ai_opinion || '',
} : r);

export function listDocs({ projectId, q, category, page, limit } = {}) {
  const rows = [];
  for (const entry of libEntries(projectId)) {
    const where = ['project_id = ?'];
    const params = [entry.project.id];
    applyQ(where, params, q, ['title', 'path', 'category', 'content']);
    if (category) { where.push('category = ?'); params.push(category); }
    rows.push(...pAll(entry,
      `SELECT id, project_id, category, title, path, size, mtime, created_at, updated_at FROM doc WHERE ${where.join(' AND ')} ORDER BY rowid`,
      params));
  }
  return paginate(rows, { page, limit });
}

export function getDoc(id, projectId) {
  const loc = locate('doc', id, projectId);
  if (loc.errors) return { errors: loc.errors };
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

export function listAcceptance({ projectId, q, series, page, limit } = {}) {
  const rows = [];
  for (const entry of libEntries(projectId)) {
    const where = ['project_id = ?'];
    const params = [entry.project.id];
    applyQ(where, params, q, ['id', 'series', 'section', 'must', 'forbid', 'method', 'status', 'test_file']);
    if (series) { where.push('series = ?'); params.push(series); }
    rows.push(...pAll(entry, `SELECT * FROM acceptance WHERE ${where.join(' AND ')} ORDER BY rowid`, params).map(normalizeAcceptance));
  }
  return paginate(rows, { page, limit });
}

export function getAcceptance(key, projectId) {
  const loc = getByKey('acceptance', key, projectId);
  if (loc.errors) return { errors: loc.errors };
  return { data: normalizeAcceptance(loc.row) };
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

export function listRequirements({ projectId, q, kind, status, page, limit } = {}) {
  const rows = [];
  for (const entry of libEntries(projectId)) {
    const where = ['project_id = ?'];
    const params = [entry.project.id];
    applyQ(where, params, q, ['id', 'title', 'status', 'basis', 'impl_status', 'acceptance_raw', 'related', 'category']);
    if (kind) { where.push('kind = ?'); params.push(kind); }
    if (status) { where.push('status = ?'); params.push(status); }
    rows.push(...pAll(entry, `SELECT * FROM requirement WHERE ${where.join(' AND ')} ORDER BY rowid`, params).map(normalizeRequirement));
  }
  return paginate(rows, { page, limit });
}

export function getRequirement(key, projectId) {
  const loc = getByKey('requirement', key, projectId);
  if (loc.errors) return { errors: loc.errors };
  return { data: normalizeRequirement(loc.row) };
}

// 需求归档 / 取消归档 / 人工核验 / 删除（常规运维操作）
export function setRequirementArchived(key, archived, projectId) {
  const loc = getByKey('requirement', key, projectId);
  if (loc.errors) return { errors: loc.errors };
  pRun(loc.entry, 'UPDATE requirement SET archived = ? WHERE key = ?', [archived ? 1 : 0, key]);
  return { data: normalizeRequirement(pGet(loc.entry, 'SELECT * FROM requirement WHERE key = ?', [key])) };
}
export function verifyRequirement(key, projectId) {
  const loc = getByKey('requirement', key, projectId);
  if (loc.errors) return { errors: loc.errors };
  pRun(loc.entry, 'UPDATE requirement SET verified_at = ? WHERE key = ?', [now(), key]);
  return { data: normalizeRequirement(pGet(loc.entry, 'SELECT * FROM requirement WHERE key = ?', [key])) };
}
// AI 意见落库（详情页可回显）
export function setRequirementAiOpinion(key, opinion, projectId) {
  const loc = getByKey('requirement', key, projectId);
  if (loc.errors) return { errors: loc.errors };
  pRun(loc.entry, 'UPDATE requirement SET ai_opinion = ? WHERE key = ?', [String(opinion || ''), key]);
  return { data: normalizeRequirement(pGet(loc.entry, 'SELECT * FROM requirement WHERE key = ?', [key])) };
}
export function deleteRequirement(key, projectId) {
  const loc = getByKey('requirement', key, projectId);
  if (loc.errors) return { errors: loc.errors };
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
  if (!['update', 'delete'].includes(action)) return { errors: [{ field: 'action', message: 'action 只能是 update / delete' }] };
  if (!targetId) return { errors: [{ field: 'target_id', message: 'target_id 必填' }] };
  const id = genId('appr');
  pRun(entry,
    'INSERT INTO approval (id, project_id, entity, action, target_id, payload, status, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, projectId, entity, action, targetId, JSON.stringify(payload), 'pending', reason, now()]);
  return { data: { id, status: 'pending' } };
}
export function listApprovals(projectId) {
  const { errors, entry } = requireEntryForApproval(projectId);
  if (errors) return { errors };
  return { list: pAll(entry, "SELECT * FROM approval WHERE project_id = ? ORDER BY created_at DESC", [projectId]) };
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
