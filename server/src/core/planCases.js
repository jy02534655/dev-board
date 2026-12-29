// core/planCases.js — 计划验收用例（plan_test_case 表）
// 口径：plan.config.test_cases 是「计划验收用例」（该计划自己的验收口径，决定完成门槛与 no_test_case 缺口）。
// 存储：一行一条用例（seq 保序，raw 保留原始条目——字符串或对象，case_id/title/detail 供查询/统计）。
//       config.test_cases 保留为接口口径：写时拆进表并从 config 移除，读时按表拼回，老数据/老调用方无需改动。
import { pAll, pRun, planCaseFields, now } from './db.js';

const parseJson = (text, fallback) => {
  try {
    const v = JSON.parse(text);
    return v === null || v === undefined ? fallback : v;
  } catch {
    return fallback;
  }
};

// 批量取各计划的验收用例：plan_id -> [原始条目...]（按 seq 排序）
// planIds 不传 = 取全部计划
export function loadPlanCases(entry, planIds = null) {
  const map = {};
  if (Array.isArray(planIds) && !planIds.length) return map;
  const rows = Array.isArray(planIds)
    ? pAll(entry, `SELECT plan_id, raw FROM plan_test_case WHERE plan_id IN (${planIds.map(() => '?').join(',')}) ORDER BY plan_id, seq ASC, id ASC`, planIds)
    : pAll(entry, 'SELECT plan_id, raw FROM plan_test_case ORDER BY plan_id, seq ASC, id ASC');
  for (const r of rows) {
    if (!map[r.plan_id]) map[r.plan_id] = [];
    map[r.plan_id].push(parseJson(r.raw, null));
  }
  return map;
}

// 覆盖写某计划的验收用例（先删后插；行 id 固定为 `${planId}#${seq+1}`，同步/重放时身份稳定）
export function replacePlanCases(entry, planId, projectId, cases) {
  pRun(entry, 'DELETE FROM plan_test_case WHERE plan_id = ?', [planId]);
  const list = Array.isArray(cases) ? cases : [];
  const ts = now();
  list.forEach((item, i) => {
    const f = planCaseFields(item);
    pRun(entry,
      `INSERT INTO plan_test_case (id, project_id, plan_id, seq, case_id, title, detail, raw, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [`${planId}#${i + 1}`, projectId, planId, i, f.case_id, f.title, f.detail, JSON.stringify(item ?? null), ts, ts]);
  });
  return list.length;
}

export function deletePlanCases(entry, planId) {
  pRun(entry, 'DELETE FROM plan_test_case WHERE plan_id = ?', [planId]);
}

// 批量计数：plan_id -> 用例条数
export function countPlanCases(entry, planIds) {
  const map = {};
  if (!Array.isArray(planIds) || !planIds.length) return map;
  for (const r of pAll(entry,
    `SELECT plan_id, COUNT(*) c FROM plan_test_case WHERE plan_id IN (${planIds.map(() => '?').join(',')}) GROUP BY plan_id`,
    planIds)) map[r.plan_id] = r.c;
  return map;
}

// 把验收用例按接口口径拼回计划对象的 config.test_cases（plan 为 normalizePlan 后的对象）
export function attachPlanCases(plan, cases) {
  if (!plan) return plan;
  const config = plan.config && typeof plan.config === 'object' ? plan.config : {};
  config.test_cases = Array.isArray(cases) ? cases : [];
  plan.config = config;
  plan.test_case_count = config.test_cases.length;
  return plan;
}

// 按计划整表补水：planMap（id -> 行）里的 config 补上 test_cases（闭包计算用）
export function hydratePlanConfigs(entry, planMap, planIds = null) {
  const ids = planIds || Object.keys(planMap);
  if (!ids.length) return planMap;
  const map = loadPlanCases(entry, ids);
  for (const id of ids) {
    const p = planMap[id];
    if (!p) continue;
    const cfg = p.config && typeof p.config === 'object' ? p.config : parseJson(p.config, {});
    cfg.test_cases = map[id] || [];
    p.config = cfg;
  }
  return planMap;
}

// 从 config 里剥掉 test_cases（写库前调用：表是唯一权威，config 不再冗余存一份）
export function stripConfigCases(config) {
  if (!config || typeof config !== 'object' || !('test_cases' in config)) return config;
  const { test_cases: _drop, ...rest } = config;
  return rest;
}
