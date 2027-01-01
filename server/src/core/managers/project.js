import fs from 'node:fs';
import path from 'node:path';
import { regAll, regGet, regRun, getProjectDb, closeProjectDbs, pAll, pGet, projectDataDir, now } from '../db.js';
import { validateProject } from '../validation.js';
import { initProjectConstraints } from '../constraints.js';
import { genId, parsePaging, pageResult, resolveSort, dirExists } from '../shared.js';
import { clearRunLockTimer, runSlots } from './execution.js';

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
