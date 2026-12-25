// tools/test_restore.mjs — 恢复功能回归测试脚本（可复用）
// 用法：node tools/test_restore.mjs [--project-id=xxx] [--provider=xxx]
// 功能：复制项目 DB 到临时目录 → ensureSchema 补表 → restoreFromCloud 全量覆盖 → 深度校验内容 → 删除临时目录
// 不覆盖本地数据，所有操作在临时副本上执行
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = path.resolve(__dirname, '..', 'server', 'src', 'core');
const REGISTRY_PATH = path.resolve(__dirname, '..', 'server', 'data', 'registry.db');
const SYNC_TABLES = ['plan', 'bug', 'script', 'link', 'test_run', 'attachment', 'doc', 'acceptance', 'requirement'];

// 解析参数
const args = process.argv.slice(2);
const getArg = (name) => {
  const found = args.find(a => a.startsWith(`--${name}=`));
  return found ? found.split('=').slice(1).join('=') : null;
};
const filterProjectId = getArg('project-id');
const providerOverride = getArg('provider');

const sync = await import('file:///' + path.join(SERVER_DIR, 'sync.js').replace(/\\/g, '/'));
const dbMod = await import('file:///' + path.join(SERVER_DIR, 'db.js').replace(/\\/g, '/'));

// 从注册库获取项目列表
const regDb = new DatabaseSync(REGISTRY_PATH, { readOnly: true });
const allProjects = regDb.prepare('SELECT * FROM project ORDER BY created_at DESC').all();
regDb.close();

const projects = filterProjectId
  ? allProjects.filter(p => p.id === filterProjectId)
  : allProjects;

if (!projects.length) {
  console.error('未找到匹配的项目');
  process.exit(1);
}

let allPassed = true;
const results = [];

for (const proj of projects) {
  const projDbPath = path.join(proj.path, '.dev-board', 'dev-board.db');
  if (!fs.existsSync(projDbPath)) {
    console.log(`SKIP ${proj.name}: 项目库不存在`);
    continue;
  }

  const testName = `TC-RESTORE-${proj.id}`;
  console.log(`\n=== ${testName}: ${proj.name} ===`);

  // 1. 复制 DB 到临时目录
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devboard-restore-'));
  const tempDbPath = path.join(tempDir, 'dev-board.db');
  fs.copyFileSync(projDbPath, tempDbPath);

  // 2. 记录恢复前行数
  const beforeDb = new DatabaseSync(tempDbPath, { readOnly: true });
  const beforeCounts = {};
  for (const t of SYNC_TABLES) {
    try { beforeCounts[t] = beforeDb.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c; }
    catch { beforeCounts[t] = -1; }
  }
  beforeDb.close();
  console.log(`  恢复前: plan=${beforeCounts.plan}, bug=${beforeCounts.bug}, test_run=${beforeCounts.test_run}`);

  // 3. 恢复
  const tempDb = new DatabaseSync(tempDbPath);
  tempDb.exec('PRAGMA busy_timeout = 10000;');
  tempDb.exec('PRAGMA journal_mode = WAL;');
  dbMod.ensureSchema(tempDb);

  const entry = {
    db: tempDb,
    project: { id: proj.id, name: proj.name, path: tempDir },
    dir: tempDir, uploadsDir: path.join(tempDir, 'uploads'), logsDir: path.join(tempDir, 'logs'),
  };

  const out = await sync.restoreFromCloud(entry, { providerName: providerOverride || undefined });
  if (out.errors) {
    console.log(`  FAIL: ${JSON.stringify(out.errors)}`);
    results.push({ name: testName, passed: false, detail: out.errors[0]?.message });
    allPassed = false;
    tempDb.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
    continue;
  }

  // 4. 深度内容校验：恢复后数据完整性（非空标题、无空 id、行数>0）
  // 注意：恢复功能是用云端覆盖本地，恢复后与恢复前有差异是正常的（updated_at/config 等会变）
  // 验证重点：云端数据完整写入、无损坏、无空值
  let emptyTitles = 0, emptyIds = 0, totalRows = 0;
  const issues = [];

  for (const t of SYNC_TABLES) {
    const rows = tempDb.prepare(`SELECT * FROM ${t}`).all();
    totalRows += rows.length;
    // 检查空标题（只检查有 title 列的表）
    if (rows.length > 0 && ['plan', 'bug', 'requirement', 'doc', 'acceptance', 'script'].includes(t)) {
      try {
        const empty = tempDb.prepare(`SELECT COUNT(*) c FROM ${t} WHERE title IS NULL OR title = ''`).get().c;
        emptyTitles += empty;
        if (empty > 0 && issues.length < 3) issues.push(`  ${t}: ${empty} 条空标题`);
      } catch { /* 该表无 title 列 */ }
    }
    // 检查空 id（test_run 的 manual 记录 id 可为空，跳过）
    if (t !== 'test_run') {
      const emptyId = tempDb.prepare(`SELECT COUNT(*) c FROM ${t} WHERE id IS NULL OR id = ''`).get().c;
      emptyIds += emptyId;
    }
  }

  // 5. sync_state + sync_log 校验
  const state = tempDb.prepare('SELECT last_status, last_sync_at FROM sync_state WHERE project_id = ?').get(proj.id);
  const logCount = tempDb.prepare('SELECT COUNT(*) c FROM sync_log WHERE project_id = ?').get(proj.id).c;
  const written = out.data?.written || {};
  const writtenTotal = Object.values(written).reduce((a, v) => a + (v || 0), 0);

  tempDb.close();
  fs.rmSync(tempDir, { recursive: true, force: true });

  console.log(`  恢复后: 总行数=${totalRows}, 空标题=${emptyTitles}, 空id=${emptyIds}`);
  console.log(`  sync_state: status=${state?.last_status}, sync_log=${logCount}条, written=${writtenTotal}`);
  if (issues.length) {
    console.log(`  问题:`);
    for (const s of issues) console.log(s);
  }

  const passed = emptyTitles === 0 && emptyIds === 0 && state?.last_status === 'ok' && logCount > 0 && writtenTotal > 0;
  results.push({ name: testName, passed, detail: `行数=${totalRows}, 空标题=${emptyTitles}, 空id=${emptyIds}, written=${writtenTotal}` });
  console.log(`  结果: ${passed ? 'PASS' : 'FAIL'}`);
  if (!passed) allPassed = false;
}

console.log('\n=== 汇总 ===');
for (const r of results) {
  console.log(`  ${r.passed ? 'PASS' : 'FAIL'}  ${r.name} — ${r.detail}`);
}
console.log(`\n${results.length} 项, ${results.filter(r => r.passed).length} 通过, ${results.filter(r => !r.passed).length} 失败`);
process.exit(allPassed ? 0 : 1);
