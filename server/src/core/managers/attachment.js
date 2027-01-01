import fs from 'node:fs';
import path from 'node:path';
import { listProjectDbs, pGet, pRun, now } from '../db.js';
import { ATTACHMENT_OWNER_TYPES } from '../validation.js';
import { genId, parsePaging, pageResult, compareCreatedDescIdAsc, pagedQueryAcross, locError, locate, requireEntry, planEntries } from '../shared.js';

// ─── attachment ───
export function safeUnlink(filePath) {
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
