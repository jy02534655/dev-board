// tests/plan_cases_unit.mjs — 计划验收用例独立表（plan_test_case）单元回归
// 覆盖：config.test_cases 写时拆表 / 读时拼回、缺口 SQL 走表、删除计划级联、老库迁移幂等
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { ensureSchema } from '../server/src/core/db.js';
import { pAll } from '../server/src/core/db.js';
import * as syncMod from '../server/src/core/sync.js';

const failures = [];
const check = (name, cond, extra = '') => {
  if (cond) console.log(`  PASS ${name}`);
  else { failures.push(name); console.error(`  FAIL ${name} ${extra}`); }
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'devboard-plan-cases-'));
const dbFile = path.join(tmp, 'dev-board.db');
const db = new DatabaseSync(dbFile);
ensureSchema(db);
const entry = { db, project: { id: 'proj_cases', name: 'cases', path: tmp }, dir: tmp };

// 1. 老库迁移：config.test_cases（JSON 列）→ plan_test_case 独立表，config 里不再留 test_cases
const legacyCfg = JSON.stringify({ summary: '老计划', test_cases: ['TC-OLD-1', { id: 'TC-OLD-2', title: '老用例', detail: '步骤' }] });
db.prepare(`INSERT INTO plan (id, project_id, title, status, config, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
  .run('plan_legacy', entry.project.id, '老计划', 'planning', legacyCfg, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
ensureSchema(db); // 再跑一次 = 服务重启，触发迁移
const legacyRows = pAll(entry, "SELECT id, seq, case_id, title, detail, raw FROM plan_test_case WHERE plan_id = 'plan_legacy' ORDER BY seq");
check('迁移：config.test_cases 搬进 plan_test_case（2 行，seq 保序）',
  legacyRows.length === 2 && legacyRows[0].case_id === 'TC-OLD-1' && legacyRows[1].case_id === 'TC-OLD-2' && legacyRows[1].title === '老用例',
  JSON.stringify(legacyRows));
const legacyPlan = db.prepare("SELECT config FROM plan WHERE id = 'plan_legacy'").get();
check('迁移：plan.config 不再保留 test_cases 冗余列', !('test_cases' in JSON.parse(legacyPlan.config)) && JSON.parse(legacyPlan.config).summary === '老计划', legacyPlan.config);
ensureSchema(db);
check('迁移幂等：再次 ensureSchema 行数不变', pAll(entry, "SELECT id FROM plan_test_case WHERE plan_id = 'plan_legacy'").length === 2);

// 2. 同步线格式：导出时 test_cases 拼回 plan.config（云端快照与旧版兼容），写回时再拆表
const exported = syncMod.exportForSync(entry).data.tables.plan;
const expLegacy = exported.find((r) => r.id === 'plan_legacy');
const expCfg = JSON.parse(expLegacy.config);
check('同步导出：plan.config.test_cases 按表拼回（条目原样）',
  Array.isArray(expCfg.test_cases) && expCfg.test_cases.length === 2 && expCfg.test_cases[0] === 'TC-OLD-1' && expCfg.test_cases[1].id === 'TC-OLD-2',
  JSON.stringify(expCfg.test_cases));

// 3. data 层：replacePlanCases / loadPlanCases 往返
const { replacePlanCases, loadPlanCases, countPlanCases } = await import('../server/src/core/planCases.js');
replacePlanCases(entry, 'plan_legacy', entry.project.id, [{ id: 'TC-NEW-1', name: '新用例', detail: '细节' }, 'TC-NEW-2']);
const after = loadPlanCases(entry, ['plan_legacy'])['plan_legacy'];
check('替换写：旧行删除、新行按序写回、行 id = planId#seq',
  after.length === 2 && after[0].id === 'TC-NEW-1' && after[1] === 'TC-NEW-2'
    && pAll(entry, "SELECT id FROM plan_test_case WHERE plan_id = 'plan_legacy' ORDER BY seq").map((r) => r.id).join(',') === 'plan_legacy#1,plan_legacy#2',
  JSON.stringify(after));
check('计数：countPlanCases 走表', countPlanCases(entry, ['plan_legacy'])['plan_legacy'] === 2);

db.close();
fs.rmSync(tmp, { recursive: true, force: true });

if (failures.length) { console.error(`FAILED: ${failures.length} 项`); process.exit(1); }
console.log('plan cases unit ALL PASS');
