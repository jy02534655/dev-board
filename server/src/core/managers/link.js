import { getProjectDb, pGet, pRun, now } from '../db.js';
import { validateLink } from '../validation.js';
import { genId, parsePaging, pageResult, compareCreatedDescIdAsc, pagedQueryAcross, locError, locate, requireEntry, findByIdempotencyKey, planEntries } from '../shared.js';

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
