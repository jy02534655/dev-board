// savedViews.js — 列表页「保存的筛选视图」：把当前筛选条件存成命名视图（按项目 + 页面隔离）
// 只存 URL query 风格的键值对（JSON），不存业务数据；应用视图由前端路由到同一 query 完成。
import { genId, parseJson, requireEntry } from './shared.js';
import { pAll, pGet, pRun, now } from './db.js';

const MAX_NAME = 60;
const MAX_QUERY_CHARS = 4000;
const PAGE_RE = /^[a-z][a-z0-9-]{0,39}$/;

const normalize = (row) => (row ? { ...row, query: parseJson(row.query, {}) } : row);

export function listSavedViews({ projectId, page } = {}) {
  const { entry, errors } = requireEntry(projectId);
  if (errors) return { errors };
  const params = [projectId];
  let sql = 'SELECT * FROM saved_view WHERE project_id = ?';
  if (page) { sql += ' AND page = ?'; params.push(String(page)); }
  sql += ' ORDER BY created_at ASC, id ASC';
  return { data: pAll(entry, sql, params).map(normalize) };
}

export function createSavedView({ projectId, page, name, query } = {}) {
  const { entry, errors } = requireEntry(projectId);
  if (errors) return { errors };
  const errs = [];
  const pg = String(page || '').trim();
  const nm = String(name || '').trim();
  if (!PAGE_RE.test(pg)) errs.push({ field: 'page', message: 'page 必填（小写字母/数字/连字符，如 plans / bugs / requirements）' });
  if (!nm) errs.push({ field: 'name', message: '视图名称必填' });
  else if (nm.length > MAX_NAME) errs.push({ field: 'name', message: `视图名称最长 ${MAX_NAME} 个字符` });
  const q = query === undefined || query === null ? {} : query;
  if (typeof q !== 'object' || Array.isArray(q)) errs.push({ field: 'query', message: 'query 必须是对象（筛选条件键值对）' });
  if (errs.length) return { errors: errs };
  const queryText = JSON.stringify(q);
  if (queryText.length > MAX_QUERY_CHARS) {
    return { errors: [{ field: 'query', message: `筛选条件过长（超过 ${MAX_QUERY_CHARS} 字符）` }] };
  }
  const dup = pGet(entry, 'SELECT id FROM saved_view WHERE project_id = ? AND page = ? AND name = ?', [projectId, pg, nm]);
  if (dup) return { errors: [{ field: 'name', message: `该页面已有同名视图「${nm}」` }] };
  const id = genId('sv');
  pRun(entry,
    'INSERT INTO saved_view (id, project_id, page, name, query, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [id, projectId, pg, nm, queryText, now(), now()]);
  return { data: normalize(pGet(entry, 'SELECT * FROM saved_view WHERE id = ?', [id])) };
}

export function deleteSavedView(id, projectId) {
  const { entry, errors } = requireEntry(projectId);
  if (errors) return { errors };
  const row = pGet(entry, 'SELECT * FROM saved_view WHERE id = ? AND project_id = ?', [id, projectId]);
  if (!row) return { errors: [{ field: 'id', message: '筛选视图不存在' }] };
  pRun(entry, 'DELETE FROM saved_view WHERE id = ?', [id]);
  return { data: { deleted: true, id } };
}
