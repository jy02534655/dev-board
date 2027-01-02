// core/backup.js — 项目库备份与恢复（轻量、本地优先）
// - 快照：WAL checkpoint 后复制主库文件，按时间戳命名，保留最近 N 份（轮转）
// - 导出/导入：全表 JSON（不含附件二进制，attachment 表本身就是索引）
// - 恢复：从快照文件还原（关闭连接 → 覆盖 → 重开）
// 设计约束：不引入第三方备份服务；每个项目只备份自己的 .dev-board/dev-board.db
import fs from 'node:fs';
import path from 'node:path';
import { listProjectDbs, getProjectDb, closeProjectDbs, now } from './db.js';

const BACKUP_DIR = 'backups';
const DEFAULT_KEEP = 5;
const EXPORT_TABLES = [
  'plan', 'bug', 'script', 'link', 'test_run', 'attachment',
  'doc', 'acceptance', 'requirement', 'change_log',
  'approval', 'trigger_token', 'script_schedule_state',
  // 计划验收用例 / 用例库 / 阶段 / 筛选视图：换机迁移必须一并带走
  'plan_test_case', 'test_group', 'test_case', 'stage', 'saved_view',
];
const BACKUP_FILE_RE = /^dev-board-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{2,3}Z\.db$/;

export function backupDirOf(projectPath) {
  return path.join(projectPath, '.dev-board', BACKUP_DIR);
}

// 备份配置（环境变量，REST 手动快照与定时自动备份共用同一口径）：
//   DEVBOARD_BACKUP_KEEP=保留份数（>=1，默认 5）；DEVBOARD_BACKUP_INTERVAL_MS=自动快照间隔（0 关闭，默认 30 分钟）
const envInt = (name) => {
  const raw = process.env[name];
  if (raw === undefined || String(raw).trim() === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.trunc(n) : undefined;
};
export function backupConfig() {
  const keepRaw = envInt('DEVBOARD_BACKUP_KEEP');
  const intervalRaw = envInt('DEVBOARD_BACKUP_INTERVAL_MS');
  return {
    keep: keepRaw !== undefined && keepRaw >= 1 ? keepRaw : DEFAULT_KEEP,
    intervalMs: intervalRaw !== undefined ? intervalRaw : 30 * 60 * 1000,
  };
}

function safeBackupFilename(name) {
  return typeof name === 'string' && BACKUP_FILE_RE.test(name) && !name.includes('..');
}

// 对已打开的项目库做快照：checkpoint 折叠 WAL → 原子复制主库 → 轮转保留最近 keep 份
export function snapshotDb(entry, { keep = DEFAULT_KEEP } = {}) {
  const dir = path.join(entry.dir, BACKUP_DIR);
  fs.mkdirSync(dir, { recursive: true });
  let ck;
  try { ck = entry.db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get(); }
  catch (err) { throw new Error(`WAL checkpoint 失败，已中止快照以防产生损坏备份：${err.message}`); }
  // busy 或仍有未折叠日志说明 WAL 未完整落盘，不能复制主库
  if (ck && (ck.busy || ck.log > 0)) {
    throw new Error(`WAL checkpoint 未折叠完成（busy=${ck.busy ?? 0}, log=${ck.log ?? 0}），已中止快照`);
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = path.join(dir, `dev-board-${stamp}.db`);
  const tmp = `${target}.tmp-${process.pid}`;
  // node:sqlite 的 DatabaseSync 不暴露 name，主库固定为 <dir>/dev-board.db
  try {
    fs.copyFileSync(path.join(entry.dir, 'dev-board.db'), tmp);
    fs.renameSync(tmp, target);
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
    throw err;
  }
  // 轮转：按文件名（时间戳）降序，只保留最近 keep 份
  const files = fs.readdirSync(dir)
    .filter((f) => BACKUP_FILE_RE.test(f))
    .sort()
    .reverse();
  for (const f of files.slice(keep)) {
    try { fs.rmSync(path.join(dir, f), { force: true }); } catch { /* 删除失败不阻塞 */ }
  }
  const stat = fs.statSync(target);
  return { filename: path.basename(target), size: stat.size, created_at: stat.mtime.toISOString() };
}

export function listBackups(projectPath) {
  const dir = backupDirOf(projectPath);
  try {
    return fs.readdirSync(dir)
      .filter((f) => BACKUP_FILE_RE.test(f))
      .map((f) => {
        const st = fs.statSync(path.join(dir, f));
        return { filename: f, size: st.size, created_at: st.mtime.toISOString() };
      })
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  } catch { return []; }
}

// 从快照文件恢复：关闭连接 → 覆盖主库（清掉 WAL 残留）→ 重开
export function restoreBackup(projectId, filename) {
  if (!safeBackupFilename(filename)) return { errors: [{ field: 'filename', message: '文件名非法' }] };
  const project = getProjectDb(projectId);
  if (!project) return { errors: [{ field: 'project_id', message: '项目不存在' }] };
  const src = path.join(project.dir, BACKUP_DIR, filename);
  if (!fs.existsSync(src)) return { errors: [{ field: 'filename', message: '备份文件不存在' }] };
  closeProjectDbs(projectId);
  const dbPath = path.join(project.dir, 'dev-board.db');
  try {
    fs.copyFileSync(src, dbPath);
    for (const suffix of ['-wal', '-shm']) {
      try { fs.rmSync(dbPath + suffix, { force: true }); } catch { /* ignore */ }
    }
    return { data: { restored: filename } };
  } catch (err) {
    return { errors: [{ field: 'filename', message: `恢复失败：${err.message}` }] };
  } finally {
    // 无论复制成功或失败，都必须重开该项目库句柄，否则后续请求全部不可用
    getProjectDb(projectId);
  }
}

// 导出：全表 JSON（不含附件二进制；attachment 表本身即索引）
export function exportProjectData(projectId) {
  const entry = getProjectDb(projectId);
  if (!entry) return { errors: [{ field: 'project_id', message: '项目不存在' }] };
  const tables = {};
  const counts = {};
  for (const t of EXPORT_TABLES) {
    const rows = entry.db.prepare(`SELECT * FROM ${t}`).all();
    tables[t] = rows;
    counts[t] = rows.length;
  }
  return {
    data: {
      meta: { project_id: projectId, exported_at: now(), counts },
      tables,
    },
  };
}

// 导入：confirm=true 才执行（全量替换目标项目库的可导出表）
export function importProjectData(projectId, data, { confirm } = {}) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { errors: [{ field: 'data', message: 'data 必须为导出格式的 JSON 对象' }] };
  }
  if (confirm !== true) {
    return { errors: [{ field: 'confirm', message: '导入会全量替换目标项目库的可导出表，需 confirm=true 确认' }] };
  }
  const entry = getProjectDb(projectId);
  if (!entry) return { errors: [{ field: 'project_id', message: '项目不存在' }] };
  const tables = data.tables && typeof data.tables === 'object' && !Array.isArray(data.tables) ? data.tables : {};
  const db = entry.db;
  db.exec('BEGIN');
  try {
    const imported = {};
    for (const t of EXPORT_TABLES) {
      const rows = Array.isArray(tables[t]) ? tables[t] : [];
      // 列名白名单：只允许目标表实际存在的列，拒绝外部 JSON 注入未知列名
      const validCols = db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
      db.exec(`DELETE FROM ${t}`);
      imported[t] = 0;
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        const cols = Object.keys(row).filter((c) => validCols.includes(c));
        if (!cols.length) continue;
        // 导入到新项目时统一改写为目标 project_id，避免数据仍指向源项目
        const values = cols.map((c) => (c === 'project_id' ? entry.project.id : row[c]));
        const sql = `INSERT OR REPLACE INTO ${t} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`;
        db.prepare(sql).run(...values);
        imported[t] += 1;
      }
    }
    db.exec('COMMIT');
    return { data: { imported, meta: data.meta || null } };
  } catch (err) {
    db.exec('ROLLBACK');
    return { errors: [{ field: 'data', message: `导入失败已回滚：${err.message}` }] };
  }
}

// 自动备份：间隔触发，仅对自上次快照后发生过写动的项目库生成快照（mtime 去重）
const lastSnapshotMtime = new Map(); // projectId -> db 文件 mtime
export function startAutoBackup({ intervalMs = 30 * 60 * 1000, keep = DEFAULT_KEEP } = {}) {
  if (!intervalMs || intervalMs <= 0) return null;
  const timer = setInterval(() => {
    for (const entry of listProjectDbs()) {
      try {
        // node:sqlite 的 DatabaseSync 不暴露 name，主库固定为 <dir>/dev-board.db
        const dbPath = path.join(entry.dir, 'dev-board.db');
        const st = fs.statSync(dbPath);
        const prev = lastSnapshotMtime.get(entry.project.id);
        if (prev && st.mtimeMs === prev) continue; // 自上次快照后无写入，跳过
        const snap = snapshotDb(entry, { keep });
        lastSnapshotMtime.set(entry.project.id, st.mtimeMs);
        console.log(`[backup] 已生成项目「${entry.project.name}」快照 ${snap.filename}（${Math.round(snap.size / 1024)}KB，保留最近 ${keep} 份）`);
      } catch (err) {
        console.error(`[backup] 项目「${entry.project.name}」快照失败:`, err.message);
      }
    }
  }, intervalMs);
  if (timer.unref) timer.unref();
  return timer;
}
