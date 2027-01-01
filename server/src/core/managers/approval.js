import { getProjectDb, pAll, pGet, pRun, now } from '../db.js';
import { genId, parseJson, parsePaging, pageResult } from '../shared.js';
import { deleteScript, updateScript } from './script.js';
import { runScript } from './execution.js';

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
