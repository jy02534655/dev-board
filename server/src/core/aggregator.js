// core/aggregator.js — 插件化架构：监听汇总器（规则汇总，默认不调 AI）
// 消费 change_log 事件 → 按 entity_id 关联数据 → 生成规则汇总 → 回填 project_summary（带未读/已处理状态）
// 按需 AI 语义总结由 useAi 开关控制（默认关闭，避免每次数据变更都烧 API）
import { getProjectDb } from './db.js';
import * as m from './managers.js';

function now() {
  return new Date().toISOString();
}

// 规则汇总：未处理 Bug、待确认需求、最近测试结果（不调 AI）
export function computeSummary(projectId) {
  const entry = getProjectDb(projectId);
  if (!entry) return { errors: [{ field: 'project_id', message: '项目不存在' }] };

  const openBugs = m.listBugs({ projectId, status: 'open', limit: 5 });
  const pendingReqs = m.listRequirements({ projectId, gap: 'no_plan', limit: 5 });

  const recentRuns = entry.db
    .prepare('SELECT id, status, kind, started_at, finished_at FROM test_run WHERE project_id = ? ORDER BY started_at DESC LIMIT 5')
    .all(projectId);
  const recentFailed = recentRuns.filter((r) => r.status === 'failed');

  const summary = {
    generated_at: now(),
    open_bugs: openBugs.total || 0,
    open_bugs_recent: (openBugs.list || []).map((b) => ({
      id: b.id, title: b.title, severity: b.severity, status: b.status,
    })),
    pending_requirements: pendingReqs.total || 0,
    pending_requirements_recent: (pendingReqs.list || []).map((r) => ({
      id: r.id, title: r.title, status: r.status,
    })),
    recent_test_runs: recentRuns.map((r) => ({
      id: r.id, status: r.status, kind: r.kind, started_at: r.started_at,
    })),
    recent_failed: recentFailed.length,
  };
  return { data: summary };
}

// 回填 project_summary（重算后置为未读，清空已处理时间）
export function saveSummary(projectId, summary) {
  const entry = getProjectDb(projectId);
  if (!entry) return { errors: [{ field: 'project_id', message: '项目不存在' }] };
  entry.db
    .prepare(
      `INSERT INTO project_summary (project_id, summary, generated_at, unread)
       VALUES (?, ?, ?, 1)
       ON CONFLICT(project_id) DO UPDATE SET
         summary = excluded.summary,
         generated_at = excluded.generated_at,
         unread = 1,
         read_at = NULL`,
    )
    .run(projectId, JSON.stringify(summary), summary.generated_at || now());
  return { data: { project_id: projectId, saved: true } };
}

// 读取已回填的汇总（带未读/已处理状态）
export function getStoredSummary(projectId) {
  const entry = getProjectDb(projectId);
  if (!entry) return { errors: [{ field: 'project_id', message: '项目不存在' }] };
  const row = entry.db.prepare('SELECT * FROM project_summary WHERE project_id = ?').get(projectId);
  if (!row) return { data: null };
  return { data: { project_id: row.project_id, summary: JSON.parse(row.summary || '{}'), generated_at: row.generated_at, read_at: row.read_at, unread: !!row.unread } };
}

// 标记已处理
export function markRead(projectId) {
  const entry = getProjectDb(projectId);
  if (!entry) return { errors: [{ field: 'project_id', message: '项目不存在' }] };
  entry.db.prepare('UPDATE project_summary SET read_at = ?, unread = 0 WHERE project_id = ?').run(now(), projectId);
  return { data: { project_id: projectId, read: true } };
}
