import { getProjectDb, pGet, pRun, now } from '../db.js';
import { validateManualVerification } from '../validation.js';
import { planRequirementMap } from '../closure.js';
import { genId, parsePaging, pageResult, resolveSort, pagedQueryAcross, locError, locate, findByIdempotencyKey, planEntries } from '../shared.js';
import { cleanupOldLogs, normalizeBug } from './common.js';
import { getPlan } from './plan.js';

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
export function createTestRun(entry, { scriptId = null, bugId = null, planId = null, kind = 'script', status = 'running', scriptSnapshot = null, triggerSource = 'manual', triggerActor = '', attempt = 1, maxAttempts = 1, paramsJson = '{}', envFingerprint = null, sessionId = '', clientRequestId = null }) {
  const id = genId('run');
  pRun(entry,
    'INSERT INTO test_run (id, project_id, script_id, bug_id, plan_id, kind, status, script_snapshot, trigger_source, trigger_actor, attempt, max_attempts, params_json, env_fingerprint, session_id, started_at, client_request_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, entry.project.id, scriptId, bugId, planId, kind, status, scriptSnapshot ? JSON.stringify(scriptSnapshot) : '{}',
      triggerSource, triggerActor, attempt, maxAttempts, paramsJson,
      envFingerprint ? JSON.stringify(envFingerprint) : '{}', String(sessionId || ''), now(), clientRequestId || null]);
  cleanupOldLogs(entry.logsDir);
  return pGet(entry, 'SELECT * FROM test_run WHERE id = ?', [id]);
}
export function finishTestRun(entry, id, { status, exitCode, output, durationMs = null, summary = null, logPath = null }) {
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
