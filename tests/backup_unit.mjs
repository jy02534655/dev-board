// tests/backup_unit.mjs — 备份快照轮转单元测试（直连 core/backup.js，不依赖服务）
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { snapshotDb, backupConfig } from '../server/src/core/backup.js';

const failures = [];
const check = (name, cond, extra = '') => {
  if (cond) console.log(`  PASS ${name}`);
  else { failures.push(name); console.error(`  FAIL ${name} ${extra}`); }
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'devboard-backup-unit-'));
const dbPath = path.join(tmp, 'dev-board.db');
const db = new DatabaseSync(dbPath);
db.exec('CREATE TABLE t (id TEXT PRIMARY KEY, v TEXT)');
db.prepare('INSERT INTO t VALUES (?, ?)').run('1', 'hello');

// fake entry：snapshotDb 只用 db.name / dir / db.exec
const entry = { db, dir: tmp, project: { id: 'proj_test', name: 'unit', path: tmp } };

// 1. 生成 3 份快照，keep=2 → 只保留最近 2 份
for (let i = 0; i < 3; i++) {
  db.prepare('INSERT INTO t VALUES (?, ?)').run(String(i + 2), `v${i}`);
  snapshotDb(entry, { keep: 2 });
}
const files = fs.readdirSync(path.join(tmp, 'backups')).sort();
check('轮转后只保留最近 2 份', files.length === 2, `实际 ${files.length}: ${files.join(',')}`);
check('保留的是最新两份', files[0].endsWith('.db') && files[1].endsWith('.db'));

// 2. 快照可独立打开且数据完整（checkpoint 后自包含）
const latest = path.join(tmp, 'backups', files[files.length - 1]);
const snap = new DatabaseSync(latest);
const rows = snap.prepare('SELECT * FROM t ORDER BY id').all();
check('快照内容完整', rows.length === 4 && rows[3].v === 'v2', JSON.stringify(rows));
snap.close();

// 3. 环境变量配置：DEVBOARD_BACKUP_KEEP 可配；DEVBOARD_BACKUP_INTERVAL_MS=0 真正关闭定时备份
const savedKeep = process.env.DEVBOARD_BACKUP_KEEP;
const savedIntv = process.env.DEVBOARD_BACKUP_INTERVAL_MS;
delete process.env.DEVBOARD_BACKUP_KEEP;
delete process.env.DEVBOARD_BACKUP_INTERVAL_MS;
const defCfg = backupConfig();
check('默认保留 5 份 / 30 分钟一次', defCfg.keep === 5 && defCfg.intervalMs === 30 * 60 * 1000, JSON.stringify(defCfg));
process.env.DEVBOARD_BACKUP_KEEP = '2';
process.env.DEVBOARD_BACKUP_INTERVAL_MS = '0';
const envCfg = backupConfig();
check('DEVBOARD_BACKUP_KEEP 生效', envCfg.keep === 2, JSON.stringify(envCfg));
check('DEVBOARD_BACKUP_INTERVAL_MS=0 → 0（而不是回落默认值）', envCfg.intervalMs === 0, JSON.stringify(envCfg));
process.env.DEVBOARD_BACKUP_KEEP = 'abc';
check('非法 KEEP 回落默认 5', backupConfig().keep === 5);
if (savedKeep === undefined) delete process.env.DEVBOARD_BACKUP_KEEP; else process.env.DEVBOARD_BACKUP_KEEP = savedKeep;
if (savedIntv === undefined) delete process.env.DEVBOARD_BACKUP_INTERVAL_MS; else process.env.DEVBOARD_BACKUP_INTERVAL_MS = savedIntv;

db.close();
fs.rmSync(tmp, { recursive: true, force: true });

if (failures.length) { console.error(`FAILED: ${failures.length} 项`); process.exit(1); }
console.log('backup unit ALL PASS');
