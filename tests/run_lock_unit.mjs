// tests/run_lock_unit.mjs — R-15：排队超时后释放 runs.lock 与心跳定时器
process.env.DEVBOARD_RUN_QUEUE_TIMEOUT = '2';

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

// 业务模块必须在设置 DEVBOARD_RUN_QUEUE_TIMEOUT 之后动态导入（ESM 静态 import 会提升）
const m = await import('../server/src/core/managers.js');
const { getProjectDb, closeProjectDbs } = await import('../server/src/core/db.js');
const { releaseRunLockIfIdle } = await import('../server/src/core/managers/execution.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'devboard-runlock-'));
const projDir = path.join(tmp, 'proj');
fs.mkdirSync(projDir, { recursive: true });
const proj = m.createProject({ name: '排队锁回归', path: projDir });
assert.equal(proj.errors, undefined, JSON.stringify(proj.errors));
const pid = proj.data.id;
const entry = getProjectDb(pid);
const lockPath = path.join(entry.dir, 'runs.lock');

const gate = m.createScript({ project_id: pid, name: 'gate', type: 'other', command: 'node -e "setTimeout(()=>{},6500)"' });
const quick = m.createScript({ project_id: pid, name: 'quick', type: 'other', command: 'node -e "console.log(1)"' });
assert.equal(gate.errors, undefined, JSON.stringify(gate.errors));
assert.equal(quick.errors, undefined, JSON.stringify(quick.errors));

const r1 = m.runScript(gate.data.id, { trigger_source: 'ui', confirm: true });
assert.equal(r1.errors, undefined, JSON.stringify(r1.errors));
assert.equal(fs.existsSync(lockPath), true, '激活运行后应存在 runs.lock');
const r2 = m.runScript(quick.data.id, { trigger_source: 'ui', confirm: true });
assert.equal(r2.errors, undefined, JSON.stringify(r2.errors));
assert.equal(r2.data.status, 'queued', '同项目其他脚本在跑时应排队');

await sleep(3200);
const r2Final = m.getTestRun(r2.data.id, pid, true).data;
assert.equal(r2Final.status, 'skipped', '排队超 1s 应被跳过');
assert.match(r2Final.output || '', /排队超过 2s/);
assert.equal(fs.existsSync(lockPath), true, 'gate 仍在运行时锁应保留');

await sleep(3800);
assert.equal(fs.existsSync(lockPath), false, 'gate 结束后仍应无锁残留');

// 模拟「队列已空但锁与心跳残留」：releaseRunLockIfIdle 应直接清掉
fs.writeFileSync(lockPath, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }), 'utf-8');
assert.equal(fs.existsSync(lockPath), true);
releaseRunLockIfIdle(entry);
assert.equal(fs.existsSync(lockPath), false, '空闲时 releaseRunLockIfIdle 应释放锁与心跳');
closeProjectDbs(pid);
// Windows 上 SQLite 句柄完全释放有延迟，短暂重试清理临时目录
for (let i = 0; i < 6; i++) {
  try { fs.rmSync(tmp, { recursive: true, force: true }); break; }
  catch { await sleep(300); }
}
console.log('run lock unit ALL PASS');
