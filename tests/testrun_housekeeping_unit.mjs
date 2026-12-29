// tests/testrun_housekeeping_unit.mjs — 测试记录保留策略（pruneTestRuns）+ flaky 统计（getFlakyStats）单元
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import * as m from '../server/src/core/managers.js';
import { getProjectDb, pRun, pGet } from '../server/src/core/db.js';

const fails = [];
const ok = (name, cond, extra = '') => {
  if (cond) console.log(`  PASS ${name}`);
  else { fails.push(name); console.error(`  FAIL ${name} ${extra}`); }
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'devboard-housekeeping-'));
const proj = m.createProject({ name: '清理回归', path: tmp });
if (proj.errors) { console.error('建项目失败', proj.errors); process.exit(1); }
const pid = proj.data.id;
const entry = getProjectDb(pid);
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString();

pRun(entry, `INSERT INTO script (id, project_id, name, type, command, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
  ['s1', pid, '脚本一', 'unit', 'echo 1', daysAgo(300)]);
const addRun = (id, scriptId, status, startedAt, planId = null) => pRun(entry,
  `INSERT INTO test_run (id, project_id, script_id, plan_id, kind, status, started_at) VALUES (?, ?, ?, ?, 'script', ?, ?)`,
  [id, pid, scriptId, planId, status, startedAt]);
addRun('r1', 's1', 'failed', daysAgo(100));
addRun('r2', 's1', 'passed', daysAgo(90), 'pl1');
addRun('r3', 's1', 'failed', daysAgo(80));
addRun('r4', 's1', 'passed', daysAgo(70));
addRun('r5', 's1', 'failed', daysAgo(0));
addRun('r6', 's1', 'running', daysAgo(200));
addRun('r7', null, 'failed', daysAgo(95));

// dry_run：只统计不删
const dry = m.pruneTestRuns({ projectId: pid, keepPerScript: 2, keepDays: 1, dryRun: true });
ok('dry_run 只试算不删', dry.data.deleted === 1 && dry.data.dry_run === true && !!pGet(entry, "SELECT id FROM test_run WHERE id = 'r1'"), JSON.stringify(dry.data));

// 真删：保留 = 每脚本最近 2 条 + 最近 1 天 + 计划最近 1 条 passed + running
const real = m.pruneTestRuns({ projectId: pid, keepPerScript: 2, keepDays: 1 });
const left = entry.db.prepare('SELECT id FROM test_run ORDER BY id').all().map((r) => r.id).sort().join(',');
ok('prune 删除超限旧记录（r1），保留其余', real.data.deleted === 1 && left === 'r2,r3,r4,r5,r6,r7', JSON.stringify({ deleted: real.data.deleted, left }));
ok('plan 最近的 passed 记录受保护（r2）', !!pGet(entry, "SELECT id FROM test_run WHERE id = 'r2'"));
ok('running 记录永不删（r6）', !!pGet(entry, "SELECT id FROM test_run WHERE id = 'r6'"));
ok('最近 keep_days 内的记录保留（r5）', !!pGet(entry, "SELECT id FROM test_run WHERE id = 'r5'"));

// flaky 统计：按脚本取最近 N 条 passed/failed 记录，数状态翻转
const fl = m.getFlakyStats({ projectId: pid, limit: 20 }).data;
const s1 = (fl.list || []).find((x) => x.script_id === 's1');
ok('flaky：s1 进入列表（有成功也有失败）', !!s1 && s1.passed === 2 && s1.failed === 2 && s1.recent === 4, JSON.stringify(s1 || fl));
ok('flaky：翻转次数与 flaky 标记正确', s1?.transitions === 3 && s1?.flaky === true && s1?.last_status === 'failed', JSON.stringify(s1));
const fl2 = m.getFlakyStats({ projectId: pid, limit: 2 }).data;
const s1b = (fl2.list || []).find((x) => x.script_id === 's1');
ok('flaky：limit 限定回看条数', s1b?.recent === 2, JSON.stringify(s1b || fl2));

// 清理：删除临时项目
m.deleteProject(pid);
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }

if (fails.length) { console.error(`FAILED: ${fails.length} 项`); process.exit(1); }
console.log('testrun housekeeping unit ALL PASS');
