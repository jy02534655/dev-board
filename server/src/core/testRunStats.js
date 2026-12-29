// testRunStats.js — 测试记录保留策略（清理旧记录）+ 不稳定用例（flaky）统计（从 managers.js 抽出）
import { getProjectDb, listProjectDbs, pAll, pRun } from './db.js';
import { planEntries } from './shared.js';

// ─── 测试记录保留策略（清理旧记录）+ 不稳定用例（flaky）统计 ───
// 保留口径：每个脚本最近 keepPerScript 条；keepDays 天内的记录全留；运行中/排队中的永不删；
//          每个计划保留最近 1 条 passed（闭环门槛依赖「至少有 1 条 passed」，删了就判不通过）。
export const TESTRUN_KEEP_PER_SCRIPT = () => Math.max(1, parseInt(process.env.DEVBOARD_TESTRUN_KEEP, 10) || 50);
export const TESTRUN_KEEP_DAYS = () => Math.max(1, parseInt(process.env.DEVBOARD_TESTRUN_KEEP_DAYS, 10) || 90);

export function pruneTestRuns({ projectId, keepPerScript, keepDays, dryRun = false } = {}) {
  const keepN = Math.max(1, parseInt(keepPerScript ?? TESTRUN_KEEP_PER_SCRIPT(), 10) || TESTRUN_KEEP_PER_SCRIPT());
  const keepD = Math.max(1, parseInt(keepDays ?? TESTRUN_KEEP_DAYS(), 10) || TESTRUN_KEEP_DAYS());
  const entries = projectId ? [getProjectDb(projectId)].filter(Boolean) : listProjectDbs();
  const cutoff = new Date(Date.now() - keepD * 86400000).toISOString();
  const summary = { projects: entries.length, scanned: 0, deleted: 0, kept: 0, keep_per_script: keepN, keep_days: keepD, dry_run: !!dryRun };
  for (const entry of entries) {
    const rows = pAll(entry, "SELECT id, script_id, plan_id, status, started_at FROM test_run ORDER BY COALESCE(started_at, '') DESC, id DESC");
    summary.scanned += rows.length;
    const keep = new Set();
    const perScript = new Map();
    const passedPlan = new Set();
    for (const r of rows) {
      if (['running', 'queued', 'retrying'].includes(r.status)) { keep.add(r.id); continue; }
      if (r.plan_id && r.status === 'passed' && !passedPlan.has(r.plan_id)) { passedPlan.add(r.plan_id); keep.add(r.id); continue; }
      if (r.started_at && r.started_at >= cutoff) { keep.add(r.id); continue; }
      const key = r.script_id || '';
      const n = (perScript.get(key) || 0) + 1;
      perScript.set(key, n);
      if (n <= keepN) keep.add(r.id);
    }
    const stale = rows.filter((r) => !keep.has(r.id)).map((r) => r.id);
    if (!dryRun) {
      for (const id of stale) pRun(entry, 'DELETE FROM test_run WHERE id = ?', [id]);
    }
    summary.deleted += stale.length;
    summary.kept += rows.length - stale.length;
  }
  return { data: summary };
}

// 不稳定（flaky）统计：按脚本取最近 limit 条记录，数 passed/failed 之间的状态翻转次数
export function getFlakyStats({ projectId, limit = 20 } = {}) {
  const n = Math.max(2, Math.min(200, parseInt(limit, 10) || 20));
  const entries = planEntries(projectId);
  const out = [];
  for (const entry of entries) {
    const scripts = new Map();
    for (const sc of pAll(entry, 'SELECT id, name FROM script')) scripts.set(sc.id, sc.name || '');
    const runs = pAll(entry,
      `SELECT id, script_id, status, started_at FROM test_run
       WHERE script_id IS NOT NULL AND status IN ('passed', 'failed')
       ORDER BY COALESCE(started_at, '') DESC, id DESC`);
    const byScript = new Map();
    for (const r of runs) {
      if (!byScript.has(r.script_id)) byScript.set(r.script_id, []);
      const list = byScript.get(r.script_id);
      if (list.length < n) list.push(r);
    }
    for (const [sid, list] of byScript) {
      if (list.length < 2) continue;
      let transitions = 0;
      for (let i = 1; i < list.length; i += 1) if (list[i].status !== list[i - 1].status) transitions += 1;
      const passed = list.filter((r) => r.status === 'passed').length;
      const failed = list.length - passed;
      if (!passed || !failed) continue; // 全过或全挂 = 稳定（不是 flaky）
      out.push({
        project_id: entry.project.id,
        script_id: sid,
        script_name: scripts.get(sid) || '',
        recent: list.length,
        passed,
        failed,
        transitions,
        flaky: transitions >= 2, // 至少「挂了又好、好了又挂」一次往返才算 flaky
        last_status: list[0].status,
        last_at: list[0].started_at || '',
      });
    }
  }
  out.sort((a, b) => (b.transitions - a.transitions) || String(a.script_name).localeCompare(String(b.script_name)));
  return { data: { limit: n, list: out } };
}
