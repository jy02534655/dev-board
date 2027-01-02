// requirementStats.js — 需求闭环 SQL CTE + 缺口 SQL + 需求统计（从 managers.js 抽出）
import { pAll, pGet } from './db.js';
import { jsonArrayExpr, jsonArrayLenExpr, configTestCaseCountExpr, libEntries } from './shared.js';

// 需求闭环的 SQL CTE：把「计划状态 + 测试统计 → 需求派生状态/缺口判断」下推到 SQLite，
// 供 listRequirements / listAcceptance / getRequirementSummary 共用。
// 输出 req_closed：requirement 全列 + 内部字段（_rowid/_plan_count/_acceptance_total/_test_group_total/_test_run_total/_test_passed_total/_derived_status）
export function requirementClosureCte(entry) {
  const pid = entry.project.id;
  const planIdsExpr = jsonArrayExpr('r.plan_ids');
  const sql = `
WITH plan_stats AS (
  SELECT p.id, p.status,
    ${configTestCaseCountExpr('p')} AS test_cases,
    (SELECT COUNT(*) FROM test_run tr WHERE tr.plan_id = p.id) AS run_total,
    (SELECT COUNT(*) FROM test_run tr WHERE tr.plan_id = p.id AND tr.status = 'passed') AS run_passed,
    (SELECT tr.status FROM test_run tr WHERE tr.plan_id = p.id ORDER BY tr.started_at DESC, tr.id DESC LIMIT 1) AS last_status
  FROM plan p WHERE p.project_id = ?
),
req_plan AS (
  SELECT r.key AS req_key, ps.id AS plan_id, ps.status, ps.test_cases, ps.run_total, ps.run_passed, ps.last_status
  FROM requirement r
  JOIN json_each(${planIdsExpr}) j
  JOIN plan_stats ps ON ps.id = j.value
  WHERE r.project_id = ?
),
req_agg AS (
  SELECT r.key,
    COUNT(rp.plan_id) AS plan_count,
    COALESCE(SUM(CASE WHEN rp.status IS NOT NULL AND rp.status <> 'archived' THEN 1 ELSE 0 END), 0) AS active_count,
    COALESCE(SUM(CASE WHEN rp.status IS NOT NULL AND rp.status <> 'archived' AND rp.status = 'in_progress' THEN 1 ELSE 0 END), 0) AS in_progress_count,
    COALESCE(SUM(CASE WHEN rp.status IS NOT NULL AND rp.status <> 'archived' AND rp.status = 'planning' THEN 1 ELSE 0 END), 0) AS planning_count,
    COALESCE(SUM(CASE WHEN rp.status IS NOT NULL AND rp.status <> 'archived' AND rp.status = 'done' THEN 1 ELSE 0 END), 0) AS done_count,
    COALESCE(SUM(rp.test_cases), 0) AS test_case_total,
    COALESCE(SUM(rp.run_total), 0) AS test_run_total,
    COALESCE(SUM(rp.run_passed), 0) AS test_passed_total,
    COALESCE(MAX(CASE WHEN rp.last_status = 'failed' THEN 1 ELSE 0 END), 0) AS last_failed
  FROM requirement r
  LEFT JOIN req_plan rp ON rp.req_key = r.key
  WHERE r.project_id = ?
  GROUP BY r.key
),
req_closed AS (
  SELECT r.*, r.rowid AS _rowid,
    COALESCE(a.plan_count, 0) AS _plan_count,
    ${jsonArrayLenExpr('r.acceptance_ids')} AS _acceptance_total,
    ${jsonArrayLenExpr('r.test_group_ids')} AS _test_group_total,
    COALESCE(a.test_case_total, 0) AS _test_case_total,
    COALESCE(a.test_run_total, 0) AS _test_run_total,
    COALESCE(a.test_passed_total, 0) AS _test_passed_total,
    CASE
      WHEN r.archived = 1 THEN 'archived'
      WHEN COALESCE(a.plan_count, 0) = 0 THEN 'unplanned'
      WHEN COALESCE(a.active_count, 0) = 0 THEN 'archived'
      WHEN COALESCE(a.in_progress_count, 0) > 0 THEN 'in_progress'
      WHEN a.active_count = a.planning_count THEN 'planned'
      WHEN a.active_count = a.done_count THEN
        CASE
          WHEN COALESCE(a.last_failed, 0) = 1 THEN 'test_failed'
          WHEN COALESCE(a.test_passed_total, 0) > 0 THEN 'implemented'
          WHEN COALESCE(a.test_run_total, 0) > 0 THEN 'test_failed'
          ELSE 'pending_test'
        END
      ELSE 'partial'
    END AS _derived_status
  FROM requirement r LEFT JOIN req_agg a ON a.key = r.key
  WHERE r.project_id = ?
)`;
  return { sql, params: [pid, pid, pid, pid] };
}

export const REQ_GAP_SQL = {
  no_plan: `_plan_count = 0`,
  // 与计划侧同口径：按关联计划 plan_test_case 验收用例计数（不是用例组绑定）
  no_test_case: `_plan_count > 0 AND _test_case_total = 0`,
  no_test_record: `_plan_count > 0 AND _test_run_total = 0`,
  no_pass: `_test_run_total > 0 AND _test_passed_total = 0`,
  no_acceptance: `_acceptance_total = 0`,
  done_without_pass: `_derived_status IN ('pending_test', 'test_failed')`,
  no_test_group: `_plan_count > 0 AND _test_group_total = 0`,
};

// 需求统计：服务端 SQL 聚合派生状态与缺口，不再把全量需求读入内存
// 返回 { data: { total, derived, gaps, stale_link_count } }
export function getRequirementSummary({ projectId } = {}) {
  const derived = {};
  const gaps = {};
  let total = 0;
  let stale = 0;
  for (const entry of libEntries(projectId)) {
    const cte = requirementClosureCte(entry);
    for (const r of pAll(entry,
      `${cte.sql} SELECT _derived_status AS d, COUNT(*) c FROM req_closed WHERE kind = 'requirement' GROUP BY _derived_status`,
      cte.params)) {
      derived[r.d] = (derived[r.d] || 0) + r.c;
      total += r.c;
    }
    const gapRow = pGet(entry,
      `${cte.sql} SELECT
        COALESCE(SUM(CASE WHEN _plan_count = 0 THEN 1 ELSE 0 END), 0) AS g_no_plan,
        COALESCE(SUM(CASE WHEN _plan_count > 0 AND _test_case_total = 0 THEN 1 ELSE 0 END), 0) AS g_no_test_case,
        COALESCE(SUM(CASE WHEN _plan_count > 0 AND _test_group_total = 0 THEN 1 ELSE 0 END), 0) AS g_no_test_group,
        COALESCE(SUM(CASE WHEN _plan_count > 0 AND _test_run_total = 0 THEN 1 ELSE 0 END), 0) AS g_no_test_record,
        COALESCE(SUM(CASE WHEN _test_run_total > 0 AND _test_passed_total = 0 THEN 1 ELSE 0 END), 0) AS g_no_pass,
        COALESCE(SUM(CASE WHEN _acceptance_total = 0 THEN 1 ELSE 0 END), 0) AS g_no_acceptance,
        COALESCE(SUM(CASE WHEN _derived_status IN ('pending_test', 'test_failed') THEN 1 ELSE 0 END), 0) AS g_done_without_pass,
        COALESCE(SUM(CASE WHEN EXISTS (
          SELECT 1 FROM json_each(${jsonArrayExpr('rc.plan_ids')}) j
          WHERE NOT EXISTS (SELECT 1 FROM plan p WHERE p.id = j.value AND p.project_id = rc.project_id)
        ) THEN 1 ELSE 0 END), 0) AS g_stale
      FROM req_closed rc WHERE rc.kind = 'requirement'`, cte.params);
    if (gapRow) {
      const map = {
        no_plan: gapRow.g_no_plan,
        no_test_case: gapRow.g_no_test_case,
        no_test_group: gapRow.g_no_test_group,
        no_test_record: gapRow.g_no_test_record,
        no_pass: gapRow.g_no_pass,
        no_acceptance: gapRow.g_no_acceptance,
        done_without_pass: gapRow.g_done_without_pass,
      };
      for (const [key, n] of Object.entries(map)) if (n > 0) gaps[key] = (gaps[key] || 0) + n;
      stale += gapRow.g_stale || 0;
    }
  }
  return { data: { total, derived, gaps, stale_link_count: stale } };
}
