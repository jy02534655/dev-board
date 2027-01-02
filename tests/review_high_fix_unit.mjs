// tests/review_high_fix_unit.mjs — 2027-01-02 评审高风险/中风险修复回归（R-02 ~ R-12）
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import * as m from '../server/src/core/managers.js';
import { getProjectDb, pRun } from '../server/src/core/db.js';
import { exportProjectData, importProjectData, snapshotDb, restoreBackup } from '../server/src/core/backup.js';
import { exportProjectZip, importProjectZip } from '../server/src/core/projectZip.js';
import { readZip, createZip } from '../server/src/core/zip.js';
import * as sync from '../server/src/core/sync.js';

const fails = [];
const ok = (name, cond, extra = '') => {
  if (cond) console.log(`  PASS ${name}`);
  else { fails.push(name); console.error(`  FAIL ${name} ${extra}`); }
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'devboard-review-high-'));
const projDir = path.join(tmp, 'proj');
fs.mkdirSync(projDir, { recursive: true });
const proj = m.createProject({ name: '评审高风险回归', path: projDir });
if (proj.errors) { console.error('建项目失败', proj.errors); process.exit(1); }
const pid = proj.data.id;
const entry = getProjectDb(pid);
const db = entry.db;
const at = '2027-01-02T00:00:00.000Z';

// ── R-02：导出/导入数据包必须覆盖 5 张新增表（JSON + zip 往返） ──
console.log('=== R-02 数据包往返 ===');
pRun(entry, 'INSERT INTO plan (id, project_id, title, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ['plan_r02', pid, '验收用例计划', 'planning', at, at]);
pRun(entry, 'INSERT INTO plan_test_case (id, project_id, plan_id, seq, case_id, title, detail, raw, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ['plan_r02#1', pid, 'plan_r02', 1, 'TC1', '计划验收用例', '步骤', '{"id":"TC1"}', at]);
pRun(entry, 'INSERT INTO test_group (id, project_id, name, created_at) VALUES (?, ?, ?, ?)',
  ['tg_r02', pid, '用例组A', at]);
pRun(entry, 'INSERT INTO test_case (id, project_id, group_id, title, created_at) VALUES (?, ?, ?, ?, ?)',
  ['tc_r02', pid, 'tg_r02', '库用例', at]);
pRun(entry, 'INSERT INTO stage (id, project_id, name, sort, created_at) VALUES (?, ?, ?, ?, ?)',
  ['stg_r02', pid, '阶段A', 0, at]);
pRun(entry, 'INSERT INTO saved_view (id, project_id, page, name, query, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ['sv_r02', pid, 'bugs', '我的筛选', '{}', at]);

const EXTRA_TABLES = ['plan_test_case', 'test_group', 'test_case', 'stage', 'saved_view'];
const exp = exportProjectData(pid);
ok('JSON 导出含 5 张新增表', !exp.errors && EXTRA_TABLES.every((t) => Array.isArray(exp.data.tables[t])) && exp.data.meta.counts.plan_test_case === 1,
  JSON.stringify({ errors: exp.errors, counts: exp.data?.meta?.counts }));
const zipOut = exportProjectZip(pid);
const zipData = JSON.parse(readZip(zipOut.data.buffer).get('data.json').toString('utf8'));
ok('zip 导出含 5 张新增表', !zipOut.errors && EXTRA_TABLES.every((t) => zipData.tables[t]?.length === exp.data.meta.counts[t]),
  JSON.stringify({ errors: zipOut.errors, keys: Object.keys(zipData.tables || {}) }));

for (const t of EXTRA_TABLES) db.exec(`DELETE FROM ${t}`);
db.exec('DELETE FROM plan');
const imp = importProjectData(pid, exp.data, { confirm: true });
ok('JSON 导入后 5 张表行数一致', !imp.errors && EXTRA_TABLES.every((t) => imp.data.imported[t] === exp.data.meta.counts[t]),
  JSON.stringify({ errors: imp.errors, imported: imp.data?.imported }));
ok('plan_test_case 内容往返一致', JSON.stringify(db.prepare('SELECT * FROM plan_test_case').all()) === JSON.stringify(exp.data.tables.plan_test_case));
ok('test_group / test_case / stage / saved_view 内容往返一致',
  ['test_group', 'test_case', 'stage', 'saved_view'].every((t) => JSON.stringify(db.prepare(`SELECT * FROM ${t}`).all()) === JSON.stringify(exp.data.tables[t])));

for (const t of EXTRA_TABLES) db.exec(`DELETE FROM ${t}`);
db.exec('DELETE FROM plan');
const zipImp = importProjectZip(pid, zipOut.data.buffer, { confirm: true });
ok('zip 导入后 5 张表全部恢复', !zipImp.errors && EXTRA_TABLES.every((t) => zipImp.data.imported[t] === exp.data.meta.counts[t]),
  JSON.stringify({ errors: zipImp.errors, imported: zipImp.data?.imported }));
ok('zip 导入后 plan_test_case 内容一致', JSON.stringify(db.prepare('SELECT * FROM plan_test_case').all()) === JSON.stringify(exp.data.tables.plan_test_case));

// ── R-03：云端恢复空快照拒绝清库，恢复前强制本地快照并返回前后行数 ──
console.log('=== R-03 云端恢复保护 ===');
const cloudTables = new Map();
sync.registerProvider('mock-restore', {
  capabilities: () => ({ auto: false, mock: true }),
  async push(pId, payload) { cloudTables.set(pId, payload.tables); return { pushed: 1 }; },
  async pull(pId) {
    const tables = cloudTables.get(pId) || {};
    return { tables, cursor: '', pulled: Object.values(tables).reduce((a, r) => a + r.length, 0) };
  },
});
pRun(entry, 'INSERT INTO bug (id, project_id, title, created_at) VALUES (?, ?, ?, ?)', ['bug_r03_1', pid, '本地Bug1', at]);
pRun(entry, 'INSERT INTO bug (id, project_id, title, created_at) VALUES (?, ?, ?, ?)', ['bug_r03_2', pid, '本地Bug2', at]);
const emptyRestore = await sync.restoreFromCloud(entry, { providerName: 'mock-restore' });
ok('远端空快照恢复被拒绝且本地数据未丢', !!emptyRestore.errors && db.prepare('SELECT COUNT(*) c FROM bug').get().c === 2,
  JSON.stringify(emptyRestore.errors || emptyRestore.data));
ok('拒绝恢复已落状态 error', db.prepare('SELECT last_status FROM sync_state WHERE project_id = ?').get(pid)?.last_status === 'error');
const remoteRow = { id: 'bug_r03_remote', project_id: pid, title: '云端Bug', created_at: at, updated_at: at };
cloudTables.set(pid, { bug: [remoteRow] });
const beforeRows = sync.SYNC_TABLES.reduce((sum, t) => sum + db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c, 0);
const goodRestore = await sync.restoreFromCloud(entry, { providerName: 'mock-restore' });
ok('有效远端快照恢复成功且返回前后行数', !goodRestore.errors && goodRestore.data.before === beforeRows
  && goodRestore.data.after === 1 && goodRestore.data.written.bug === 1,
  JSON.stringify(goodRestore.errors || goodRestore.data));
ok('恢复前生成本地快照文件（可回滚）', !!goodRestore.data?.snapshot
  && fs.existsSync(path.join(entry.dir, 'backups', goodRestore.data.snapshot)));
ok('恢复后本地仅保留云端行', db.prepare('SELECT id FROM bug').all().map((r) => r.id).join(',') === 'bug_r03_remote');

// ── R-04：同步写回列白名单（含未知列/注入列名必须拒绝且事务回滚） ──
console.log('=== R-04 同步写回列白名单 ===');
db.prepare(`INSERT INTO sync_merge_conflict (id, project_id, table_name, row_id, local_json, remote_json, resolution, created_at)
  VALUES ('mc_r04', ?, 'bug', 'bug_r04', ?, ?, '', ?)`)
  .run(pid, JSON.stringify({ id: 'bug_r04', project_id: pid, title: '本地' }),
    JSON.stringify({ id: 'bug_r04', project_id: pid, title: '远端' }), at);
const badResolve = sync.resolveMergeConflicts(entry, {
  resolutions: [{ id: 'mc_r04', choice: 'manual', manual: { id: 'bug_r04', project_id: pid, title: '注入', 'title); DROP TABLE bug; --': 'x' } }],
});
ok('手动合并含未知列被拒绝', !!badResolve.errors && badResolve.errors[0].message.includes('未知列'),
  JSON.stringify(badResolve.errors || badResolve.data));
ok('拒绝后事务回滚且未写入坏行', !db.prepare("SELECT id FROM bug WHERE id = 'bug_r04'").get()
  && !!db.prepare("SELECT id FROM bug WHERE id = 'bug_r03_remote'").get()
  && db.prepare("SELECT COUNT(*) c FROM sync_merge_conflict WHERE id = 'mc_r04' AND resolution = ''").get().c === 1);
cloudTables.set(pid, { bug: [{ ...remoteRow, injected_col: 'bad' }] });
const badRestore = await sync.restoreFromCloud(entry, { providerName: 'mock-restore' });
ok('恢复路径也拒绝远端未知列', !!badRestore.errors && badRestore.errors[0].message.includes('未知列'),
  JSON.stringify(badRestore.errors || badRestore.data));
ok('拒绝恢复后本地数据完好', !!db.prepare("SELECT id FROM bug WHERE id = 'bug_r03_remote'").get());
cloudTables.set(pid, { bug: [remoteRow] });
const goodResolve = sync.resolveMergeConflicts(entry, {
  resolutions: [{ id: 'mc_r04', choice: 'manual', manual: { id: 'bug_r04', project_id: pid, title: '合法行', created_at: at } }],
});
ok('合法列同步写回正常', !goodResolve.errors && db.prepare("SELECT title FROM bug WHERE id = 'bug_r04'").get()?.title === '合法行',
  JSON.stringify(goodResolve.errors || goodResolve.data));

// ── R-05：同步互斥、增量写回、分片按代清理 ──
console.log('=== R-05 同步互斥与写入隔离 ===');
let releaseGate;
const gate = new Promise((resolve) => { releaseGate = resolve; });
sync.registerProvider('mock-gated', {
  capabilities: () => ({ auto: false, mock: true }),
  async pull() { await gate; return { tables: {}, cursor: '', pulled: 0 }; },
  async push() { return { pushed: 0 }; },
});
const first = sync.syncProject(entry, { providerName: 'mock-gated' });
for (let i = 0; i < 50 && !sync.isSyncRunning(pid); i++) await new Promise((r) => setImmediate(r));
const busy = await sync.syncProject(entry, { providerName: 'mock-gated' });
ok('并发同步第二次立即返回忙', !!busy.errors && busy.errors[0].message.includes('正在同步中')
  && sync.isSyncRunning(pid) === true, JSON.stringify(busy.errors || busy.data));
releaseGate();
const firstOut = await first;
ok('首轮同步成功且释放锁', !firstOut.errors && sync.isSyncRunning(pid) === false,
  JSON.stringify(firstOut.errors || firstOut.data));

sync.registerProvider('mock-inject', {
  capabilities: () => ({ auto: false, mock: true }),
  async pull() {
    // 模拟 await pull 期间本地新写入一行（不在同步开始时的 localTables 基线里）
    pRun(entry, 'INSERT INTO bug (id, project_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      ['bug_r05_new', pid, '同步期间本地新增', at, at]);
    return { tables: { bug: [db.prepare("SELECT * FROM bug WHERE id = 'bug_r04'").get()] }, cursor: 'g1', pulled: 1 };
  },
  async push() { return { pushed: 1 }; },
});
const injectOut = await sync.syncProject(entry, { providerName: 'mock-inject' });
ok('同步期间本地新增行未被全表重写覆盖', !injectOut.errors && !!db.prepare("SELECT id FROM bug WHERE id = 'bug_r05_new'").get(),
  JSON.stringify(injectOut.errors || injectOut.data));
ok('同步后本地基线行与新增行并存，未整表清空',
  !!db.prepare("SELECT id FROM bug WHERE id = 'bug_r03_remote'").get()
  && !!db.prepare("SELECT id FROM bug WHERE id = 'bug_r04'").get()
  && !!db.prepare("SELECT id FROM bug WHERE id = 'bug_r05_new'").get());

const genMem = new Map();
const genAdapter = {
  async put(k, v) { genMem.set(k, v); },
  async get(k) { return genMem.has(k) ? genMem.get(k) : null; },
  async list(prefix) { return [...genMem.keys()].filter((k) => k.startsWith(prefix)); },
  async del(keys) { for (const k of keys) genMem.delete(k); },
};
const bigPayload = { meta: {}, tables: { bug: Array.from({ length: 6 }, (_, i) => ({ id: `b${i}`, config: 'x'.repeat(400 * 1024) })) } };
await sync.pushSnapshotBlob(genAdapter, 'proj_gen', bigPayload);
const oldGen = JSON.parse(genMem.get('proj_gen')).gen;
ok('首轮分片推送生成独立 gen', [...genMem.keys()].some((k) => k.startsWith(`proj_gen::${oldGen}::`)));
// 模拟另一方并发推送的分片（尚未切清单）
genMem.set('proj_gen::g_concurrent::c0', '{}');
await sync.pushSnapshotBlob(genAdapter, 'proj_gen', { meta: {}, tables: { bug: [{ id: 'b1' }] } });
ok('小快照切换只清理上一代 gen 分片，不误删并发方分片',
  [...genMem.keys()].filter((k) => k.startsWith(`proj_gen::${oldGen}::`)).length === 0
  && genMem.has('proj_gen::g_concurrent::c0') && !JSON.parse(genMem.get('proj_gen')).__chunked,
  JSON.stringify([...genMem.keys()]));

// ── R-08：冲突表只清待处理行，保留已解决历史 ──
console.log('=== R-08 冲突历史保留 ===');
db.prepare(`INSERT INTO sync_merge_conflict (id, project_id, table_name, row_id, local_json, remote_json, resolution, created_at)
  VALUES ('mc_r08_resolved', ?, 'bug', 'bug_r04', '{}', '{}', 'local', ?)`)
  .run(pid, new Date().toISOString());
db.prepare("UPDATE bug SET updated_at = '2099-01-01T00:00:00.000Z' WHERE id = 'bug_r04'").run();
const localR04 = db.prepare("SELECT * FROM bug WHERE id = 'bug_r04'").get();
sync.registerProvider('mock-conflict', {
  capabilities: () => ({ auto: false, mock: true }),
  async pull() {
    return { tables: { bug: [{ ...localR04, title: '远端冲突版', updated_at: '2099-01-02T00:00:00.000Z' }] }, cursor: 'c1', pulled: 1 };
  },
  async push() { return { pushed: 0 }; },
});
const conflictOut = await sync.syncProject(entry, { providerName: 'mock-conflict' });
ok('冲突同步落待处理行且保留已解决历史',
  !conflictOut.errors && (conflictOut.data?.conflicts?.length || 0) === 1
  && !!db.prepare("SELECT id FROM sync_merge_conflict WHERE id = 'mc_r08_resolved' AND resolution = 'local'").get()
  && db.prepare("SELECT COUNT(*) c FROM sync_merge_conflict WHERE project_id = ? AND resolution = '' AND table_name = 'bug' AND row_id = 'bug_r04'").get(pid).c === 1,
  JSON.stringify({ conflicts: conflictOut.data?.conflicts?.length,
    rows: db.prepare('SELECT id, row_id, resolution FROM sync_merge_conflict').all() }));

// ── R-11：快照原子性与 checkpoint 失败中止、恢复后连接重开 ──
console.log('=== R-11 快照原子性 ===');
const snap = snapshotDb(entry, { keep: 5 });
const snapDir = path.join(projDir, '.dev-board', 'backups');
ok('快照生成且无临时文件残留', !!snap.filename && fs.existsSync(path.join(snapDir, snap.filename))
  && !fs.readdirSync(snapDir).some((f) => f.includes('.tmp-')));
const badEntry = {
  ...entry,
  db: { prepare: () => ({ get() { throw new Error('checkpoint busy'); } }) },
};
let threw = false;
try { snapshotDb(badEntry, { keep: 5 }); } catch (e) { threw = String(e.message).includes('checkpoint'); }
ok('checkpoint 失败中止快照（不复制主库）', threw);
const restored = restoreBackup(pid, snap.filename);
ok('恢复后项目库连接仍可用', !restored.errors && getProjectDb(pid)?.db
  && getProjectDb(pid).db.prepare('SELECT COUNT(*) c FROM bug').get().c > 0,
  JSON.stringify(restored.errors || restored.data));

// ── R-12：zip 重复条目拒绝 + 附件临时落盘、DB 失败不污染现有 uploads ──
console.log('=== R-12 附件导入回滚 ===');
let dupRejected = false;
try { readZip(createZip([{ name: 'a.txt', data: '1' }, { name: 'a.txt', data: '2' }])); }
catch (e) { dupRejected = String(e.message).includes('重复'); }
ok('zip 同名条目直接拒绝（不静默覆盖）', dupRejected);
const manifest12 = { format: 'dev-board-project-zip', version: 1, project: { id: 'src', name: 'src' }, counts: {}, uploads: ['evil.txt'] };
const badData12 = { tables: { bug: [{ title: '缺主键，违反 NOT NULL' }] }, meta: {} };
const badZip = createZip([
  { name: 'manifest.json', data: JSON.stringify(manifest12) },
  { name: 'data.json', data: JSON.stringify(badData12) },
  { name: 'uploads/evil.txt', data: 'should-not-land' },
]);
fs.mkdirSync(entry.uploadsDir, { recursive: true });
fs.writeFileSync(path.join(entry.uploadsDir, 'existing.txt'), 'keep-me');
const badImp = importProjectZip(pid, badZip, { confirm: true });
ok('DB 导入失败时不写入/覆盖附件', !!badImp.errors
  && fs.readFileSync(path.join(entry.uploadsDir, 'existing.txt'), 'utf8') === 'keep-me'
  && !fs.existsSync(path.join(entry.uploadsDir, 'evil.txt'))
  && !fs.readdirSync(path.dirname(entry.uploadsDir)).some((f) => f.includes('uploads-import-')),
  JSON.stringify({ errors: badImp.errors, dir: fs.readdirSync(entry.uploadsDir), parent: fs.readdirSync(path.dirname(entry.uploadsDir)) }));

m.deleteProject(pid);
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }

if (fails.length) { console.error(`FAILED: ${fails.length} 项`); process.exit(1); }
console.log('review high fix unit ALL PASS');
