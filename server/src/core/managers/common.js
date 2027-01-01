import fs from 'node:fs';
import path from 'node:path';
import { now } from '../db.js';
import { parseJson } from '../shared.js';

export const normalizePlan = (r) => (r ? { ...r, config: parseJson(r.config, {}) } : r);

// 列表用的精简计划：config 只保留卡片展示需要的字段 + 各类计数（完整内容用 GET /plans/:id 取）
// requirementIds / testStat 用于在计划侧展示需求来源与闭环缺口（需求台账为唯一权威，反向查询得到）
export function slimPlan(row, transferredBugCount = 0, requirementIds = [], testStat = {}, caseCount = null) {
  const p = normalizePlan(row);
  const c = (p.config && typeof p.config === 'object') ? p.config : {};
  const testRunTotal = testStat.total || 0;
  const testPassedTotal = testStat.passed || 0;
  const testCaseCount = caseCount === null || caseCount === undefined
    ? (Array.isArray(c.test_cases) ? c.test_cases.length : 0) : caseCount;
  const gaps = [];
  if (!requirementIds.length) gaps.push('no_requirement');
  if (!testCaseCount) gaps.push('no_test_case');
  if (!testRunTotal) gaps.push('no_test_record');
  if (testRunTotal && !testPassedTotal) gaps.push('no_pass');
  // 已完成但最新一次测试是失败：说明改动后又坏了，需要重开或补记录
  if (p.status === 'done' && testStat.last_status === 'failed') gaps.push('last_run_failed');
  return {
    ...p,
    config: {
      summary: c.summary || '',
      acceptance: c.acceptance || '',
      linked_bugs: Array.isArray(c.linked_bugs) ? c.linked_bugs : [],
      fields: Array.isArray(c.fields) ? c.fields : [],
    },
    checklist_count: Array.isArray(c.checklist) ? c.checklist.length : 0,
    test_case_count: testCaseCount,
    config_count: Array.isArray(c.configs?.tables) ? c.configs.tables.length : 0,
    doc_count: (c.docs && typeof c.docs === 'object' && !Array.isArray(c.docs)) ? Object.keys(c.docs).length : 0,
    transferred_bug_count: transferredBugCount,
    requirement_ids: requirementIds,
    requirement_count: requirementIds.length,
    test_run_total: testRunTotal,
    test_passed_total: testPassedTotal,
    last_test_status: testStat.last_status || '',
    last_test_at: testStat.last_at || '',
    closure_gaps: gaps,
  };
}
export const normalizeBug = (r) => (r ? {
  ...r,
  related_bugs: parseJson(r.related_bugs, []),
  fix_info: parseJson(r.fix_info, {}),
  focus: !!r.focus,
  archived: !!r.archived,
  verified_at: r.verified_at || null,
  ai_opinion: r.ai_opinion || '',
} : r);
export const normalizeScript = (r) => (r ? { ...r, params: parseJson(r.params, {}), secret_params: parseJson(r.secret_params, []), schedule: r.schedule || '', retry_policy: parseJson(r.retry_policy, {}), notify: parseJson(r.notify, {}), params_schema: parseJson(r.params_schema, []), profiles: parseJson(r.profiles, []), tags: parseJson(r.tags, []) } : r);
// 执行记录：解析 summary JSON 供详情/对比接口直接使用
export const normalizeRun = (r) => (r ? { ...r, summary: parseJson(r.summary, {}), script_snapshot: parseJson(r.script_snapshot, {}), env_fingerprint: parseJson(r.env_fingerprint, {}), params_json: parseJson(r.params_json, {}) } : r);
// ─── 列表摘要模式（summary=1）：只保留核心字段，减少 AI 运行期 token；默认行为不变 ───
export const SUMMARY_FIELDS = {
  requirement: ['id', 'key', 'title', 'status', 'category', 'derived_status', 'plan_count', 'impl_status', 'archived'],
  plan: ['id', 'title', 'category', 'status', 'priority', 'requirement_ids', 'test_case_count', 'test_run_total', 'closure_gaps'],
  bug: ['id', 'title', 'type', 'severity', 'status', 'plan_id', 'archived'],
  script: ['id', 'name', 'type', 'command', 'timeout', 'gate', 'tags'],
};
export function applySummary(list, kind, summary) {
  if (!summary || !Array.isArray(list)) return list;
  const keys = SUMMARY_FIELDS[kind];
  if (!keys) return list;
  return list.map((row) => {
    const out = {};
    for (const k of keys) if (row[k] !== undefined) out[k] = row[k];
    return out;
  });
}
export function cleanupOldLogs(logsDir) {
  try {
    const files = fs.readdirSync(logsDir).filter((f) => f.endsWith('.log')).map((f) => {
      const p = path.join(logsDir, f);
      try { return { p, mtime: fs.statSync(p).mtimeMs }; } catch { return null; }
    }).filter(Boolean);
    files.sort((a, b) => b.mtime - a.mtime);
    const cutoff = Date.now() - 30 * 24 * 3600 * 1000;
    for (const f of files) {
      if (f.mtime < cutoff) { try { fs.unlinkSync(f.p); } catch { /* ignore */ } }
    }
    for (const f of files.slice(200)) { try { fs.unlinkSync(f.p); } catch { /* ignore */ } }
  } catch { /* ignore */ }
}
