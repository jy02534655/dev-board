// tests/sync_unit.mjs — 同步协议单元测试（mock Provider + 主键合并 + 冲突解决 + 大快照分片 + 定时抑制）
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { ensureSchema } from '../server/src/core/db.js';
import * as sync from '../server/src/core/sync.js';

const failures = [];
const check = (name, cond, extra = '') => {
  if (cond) console.log(`  PASS ${name}`);
  else { failures.push(name); console.error(`  FAIL ${name} ${extra}`); }
};

// mock Provider：内存存储，模拟远端
const store = new Map(); // projectId -> { tables, cursor }
sync.registerProvider('mock', {
  capabilities: () => ({ auto: false, mock: true }),
  async push(projectId, payload) {
    // 模拟真实网关：服务端按 id 合并，不覆盖远端独有数据
    const cur = store.get(projectId);
    const tables = { ...(cur?.tables || {}) };
    for (const [t, rows] of Object.entries(payload.tables || {})) {
      const kc = (t === 'acceptance' || t === 'requirement') ? 'key' : 'id'; // 与 core/sync.js tableKey 一致
      const map = new Map((tables[t] || []).map((r) => [r[kc], r]));
      for (const r of rows) {
        const ex = map.get(r[kc]);
        if (!ex) { map.set(r[kc], r); continue; }
        const et = String(ex.updated_at || ex.created_at || '');
        const rt = String(r.updated_at || r.created_at || '');
        if (rt > et) map.set(r[kc], r); // 网关侧同样 LWW
      }
      tables[t] = [...map.values()];
    }
    store.set(projectId, { tables, cursor: 'mock-cursor-1' });
    const n = Object.values(payload.tables).reduce((a, r) => a + (Array.isArray(r) ? r.length : 0), 0);
    return { pushed: n };
  },
  async pull(projectId) {
    const s = store.get(projectId);
    const tables = s ? s.tables : {};
    const n = Object.values(tables).reduce((a, r) => a + (Array.isArray(r) ? r.length : 0), 0);
    return { tables, cursor: s?.cursor || '', pulled: n };
  },
});

// mock-snapshot：整份替换式远端（模拟 sync_blob 类存储），用于验证「以本地覆盖云端」
const snapStore = new Map();
sync.registerProvider('mock-snapshot', {
  capabilities: () => ({ auto: false, mock: true, replace: true }),
  async push(projectId, payload) {
    snapStore.set(projectId, JSON.parse(JSON.stringify(payload.tables || {})));
    return { pushed: Object.values(payload.tables || {}).reduce((a, r) => a + (Array.isArray(r) ? r.length : 0), 0) };
  },
  async pull(projectId) {
    const tables = snapStore.get(projectId) || {};
    return { tables, cursor: '', pulled: Object.values(tables).reduce((a, r) => a + (Array.isArray(r) ? r.length : 0), 0) };
  },
});

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'devboard-sync-unit-'));
const db = new DatabaseSync(path.join(tmp, 'dev-board.db'));
ensureSchema(db);
const entry = { db, project: { id: 'proj_sync_unit', name: 'sync-unit', path: tmp }, dir: tmp };

const insertBug = (id, title, updatedAt) => db.prepare(
  'INSERT INTO bug (id, project_id, title, type, severity, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
).run(id, entry.project.id, title, '界面', 'normal', 'open', '2026-01-01T00:00:00Z', updatedAt);

// 1. 未配置 provider → 报错列出可用
let r = await sync.syncProject(entry, {});
check('未配置 provider 报错且列出可用后端',
  r.errors?.[0]?.message?.includes('mock') === true, JSON.stringify(r.errors || r.data));

// 2. 首次同步：本地行推送 + 状态落库
insertBug('bug-1', '本地 Bug', '2026-01-01T00:00:00Z');
r = await sync.syncProject(entry, { providerName: 'mock' });
check('同步成功', !r.errors && r.data.provider === 'mock', JSON.stringify(r.errors || r.data).slice(0, 300));
const state1 = db.prepare('SELECT * FROM sync_state').get();
// 先拉后推：首次同步远端为空，cursor 取自 pull（空），push 后的 cursor 留给下一次 pull
check('sync_state 记录 provider/状态', state1.provider === 'mock' && state1.last_status === 'ok', JSON.stringify(state1));

// 3. 远端独有行拉回本地
store.set(entry.project.id, {
  tables: { bug: db.prepare('SELECT * FROM bug').all().concat([{ id: 'bug-2', project_id: entry.project.id, title: '远端新增', type: '地图', severity: 'low', status: 'open', created_at: '2026-01-02T00:00:00Z', updated_at: '2026-01-02T00:00:00Z' }]) },
  cursor: 'mock-cursor-2',
});
r = await sync.syncProject(entry, { providerName: 'mock' });
const bug2 = db.prepare('SELECT * FROM bug WHERE id = ?').get('bug-2');
check('远端独有行合入本地', !!bug2 && bug2.title === '远端新增', JSON.stringify(bug2));
const stateAfter3 = db.prepare('SELECT cursor FROM sync_state').get();
check('同步状态记录 pull 返回的 cursor', stateAfter3.cursor === 'mock-cursor-2', JSON.stringify(stateAfter3));

// 4. LWW：远端更新覆盖本地
store.set(entry.project.id, {
  tables: { bug: db.prepare('SELECT * FROM bug').all().map((b) => b.id === 'bug-1' ? { ...b, title: '远端改的', updated_at: '2026-02-01T00:00:00Z' } : b) },
  cursor: 'mock-cursor-3',
});
r = await sync.syncProject(entry, { providerName: 'mock' });
const bug1 = db.prepare('SELECT * FROM bug WHERE id = ?').get('bug-1');
check('远端较新 → 本地被覆盖', bug1.title === '远端改的', JSON.stringify(bug1));

// 5. LWW：本地更新保留本地
db.prepare('UPDATE bug SET title = ?, updated_at = ? WHERE id = ?').run('本地改的', '2026-03-01T00:00:00Z', 'bug-1');
r = await sync.syncProject(entry, { providerName: 'mock' });
const bug1b = db.prepare('SELECT * FROM bug WHERE id = ?').get('bug-1');
check('本地较新 → 本地保留', bug1b.title === '本地改的', JSON.stringify(bug1b));

// 6. sync_log：每次同步落一条记录
const logRows = db.prepare('SELECT * FROM sync_log ORDER BY started_at DESC').all();
check('同步后写 sync_log 记录', logRows.length >= 3 && logRows[0].status === 'ok' && logRows[0].pushed != null,
  `rows=${logRows.length} first=${JSON.stringify(logRows[0] || {})}`);

// 7. supabase provider 已注册
check('supabase provider 已注册', sync.listProviders().includes('supabase'), JSON.stringify(sync.listProviders()));

// 8. 资料库派生表不参与同步：远端快照里的 acceptance / requirement / doc 旧行被忽略——
//    权威源是项目里的 Markdown（随 git），拉回旧行会被下一次 sync_library 重建冲掉
const db2 = new DatabaseSync(path.join(tmp, 'proj-key.db'));
ensureSchema(db2);
const entry2 = { db: db2, project: { id: 'proj_sync_key', name: 'sync-key', path: tmp }, dir: tmp };
const insertAcc = (key, id, must, updatedAt) => db2.prepare(
  'INSERT INTO acceptance (key, id, project_id, series, section, must, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
).run(key, id, entry2.project.id, 'A', 's', must, '2026-01-01T00:00:00Z', updatedAt);
insertAcc('A1', 'A1', '本地行', '2026-01-01T00:00:00Z');
insertAcc('A1__2', 'A1', '本地新卡牌行', '2026-01-01T00:00:00Z');
const insertPlan = (id, title, updatedAt) => db2.prepare(
  'INSERT INTO plan (id, project_id, title, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
).run(id, entry2.project.id, title, 'planning', '2026-01-01T00:00:00Z', updatedAt);
insertPlan('plan-a', '计划原始', '2026-01-01T00:00:00Z');
insertPlan('plan-b', '计划B', '2026-01-01T00:00:00Z');
store.set(entry2.project.id, {
  tables: { acceptance: [{ key: 'A1', id: 'A1', project_id: entry2.project.id, series: 'A', section: 's', must: '远端旧行', created_at: '2026-01-01T00:00:00Z', updated_at: '2027-01-01T00:00:00Z' }] },
  cursor: 'k1',
});
r = await sync.syncProject(entry2, { providerName: 'mock' });
const accKeys = db2.prepare('SELECT key FROM acceptance ORDER BY key').all().map((x) => x.key);
check('SYNC_TABLES 不含资料库派生表（doc/acceptance/requirement）',
  !['doc', 'acceptance', 'requirement'].some((t) => sync.SYNC_TABLES.includes(t)) && sync.SYNC_TABLES.includes('plan'),
  JSON.stringify(sync.SYNC_TABLES));
check('远端资料库旧行被忽略：本地 acceptance 不被覆盖、不判冲突、两行都在',
  accKeys.join(',') === 'A1,A1__2' && db2.prepare("SELECT must FROM acceptance WHERE key = 'A1'").get().must === '本地行'
    && sync.countPendingConflicts(entry2) === 0,
  JSON.stringify({ accKeys, conflicts: sync.countPendingConflicts(entry2), errors: r.errors }));
check('tableKey：acceptance/requirement 仍按 key 取主键', sync.tableKey('acceptance') === 'key' && sync.tableKey('requirement') === 'key' && sync.tableKey('plan') === 'id');

// 8.1 老版本遗留的资料库冲突行不阻塞同步：同步一次即清理
db2.prepare(`INSERT INTO sync_merge_conflict (id, project_id, table_name, row_id, local_json, remote_json, resolution, created_at)
  VALUES ('mc-legacy', ?, 'acceptance', 'A1', '{}', '{}', '', '2026-01-01T00:00:00Z')`).run(entry2.project.id);
check('遗留资料库冲突行不计入待合并数', sync.countPendingConflicts(entry2) === 0);
r = await sync.syncProject(entry2, { providerName: 'mock' });
check('同步后遗留资料库冲突行被清理', db2.prepare("SELECT COUNT(*) c FROM sync_merge_conflict WHERE id = 'mc-legacy'").get().c === 0,
  JSON.stringify({ err: r.errors }));

// 9. 三方冲突：双方自基线后都改过且内容不同 → 落冲突；strategy=local 以本地为准
db2.prepare('UPDATE plan SET title = ?, updated_at = ? WHERE id = ?').run('本地版本', '2026-02-02T00:00:00Z', 'plan-a');
store.set(entry2.project.id, {
  tables: { plan: db2.prepare('SELECT * FROM plan').all().map((x) => (x.id === 'plan-a' ? { ...x, title: '远端版本', updated_at: '2026-02-01T00:00:00Z' } : x)) },
  cursor: 'k2',
});
db2.prepare(`INSERT INTO sync_state (project_id, provider, config, cursor, last_sync_at, last_status, last_error, sync_interval_min, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET provider=excluded.provider, last_sync_at=excluded.last_sync_at, updated_at=excluded.updated_at`)
  .run(entry2.project.id, 'mock', '{}', 'k1', '2026-01-15T00:00:00Z', 'ok', '', null, '2026-01-15T00:00:00Z');
r = await sync.syncProject(entry2, { providerName: 'mock' });
check('双方都改且内容不同 → 落 1 条冲突', !r.errors && r.data?.conflicts?.length === 1 && sync.countPendingConflicts(entry2) === 1,
  JSON.stringify(r.data?.conflicts || r.errors));
let res = sync.resolveMergeConflicts(entry2, { strategy: 'local' });
const planA = db2.prepare('SELECT * FROM plan WHERE id = ?').get('plan-a');
const state2 = db2.prepare('SELECT * FROM sync_state WHERE project_id = ?').get(entry2.project.id);
check('strategy=local 写回本地版本并清零状态',
  res.data?.resolved === 1 && res.data?.remaining === 0 && planA.title === '本地版本' && state2.last_status === 'ok' && !state2.last_error,
  JSON.stringify({ res: res.data || res.errors, title: planA.title, state: state2.last_status }));

// 10. strategy=remote：全部以远端为准
db2.prepare('UPDATE plan SET title = ?, updated_at = ? WHERE id = ?').run('本地再改', '2026-03-02T00:00:00Z', 'plan-a');
store.set(entry2.project.id, {
  tables: { plan: db2.prepare('SELECT * FROM plan').all().map((x) => (x.id === 'plan-a' ? { ...x, title: '远端新版', updated_at: '2026-03-03T00:00:00Z' } : x)) },
  cursor: 'k3',
});
db2.prepare('UPDATE sync_state SET last_sync_at = ?, updated_at = ? WHERE project_id = ?').run('2026-02-20T00:00:00Z', '2026-02-20T00:00:00Z', entry2.project.id);
r = await sync.syncProject(entry2, { providerName: 'mock' });
check('再次同步重新落冲突', r.data?.conflicts?.length === 1, JSON.stringify(r.data?.conflicts || r.errors));
res = sync.resolveMergeConflicts(entry2, { strategy: 'remote' });
const planAb = db2.prepare('SELECT * FROM plan WHERE id = ?').get('plan-a');
check('strategy=remote 写回远端版本', res.data?.remaining === 0 && planAb.title === '远端新版',
  JSON.stringify({ res: res.data || res.errors, title: planAb.title }));

// 11. 逐条合并：按冲突 id 单条解决，remaining 递减；row_id 存主键
db2.prepare('UPDATE plan SET title = ?, updated_at = ? WHERE id = ?').run('本地A', '2026-04-02T00:00:00Z', 'plan-a');
db2.prepare('UPDATE plan SET title = ?, updated_at = ? WHERE id = ?').run('本地B', '2026-04-02T00:00:00Z', 'plan-b');
store.set(entry2.project.id, {
  tables: { plan: db2.prepare('SELECT * FROM plan').all().map((x) => ({ ...x, title: `远端${x.id}`, updated_at: '2026-04-01T00:00:00Z' })) },
  cursor: 'k4',
});
db2.prepare('UPDATE sync_state SET last_sync_at = ?, updated_at = ? WHERE project_id = ?').run('2026-03-20T00:00:00Z', '2026-03-20T00:00:00Z', entry2.project.id);
r = await sync.syncProject(entry2, { providerName: 'mock' });
const pendingRows = db2.prepare("SELECT id, row_id FROM sync_merge_conflict WHERE project_id = ? AND resolution = '' ORDER BY row_id").all(entry2.project.id);
check('两条冲突落库且 row_id 为主键', pendingRows.length === 2 && pendingRows.every((x) => ['plan-a', 'plan-b'].includes(x.row_id)), JSON.stringify(pendingRows));
res = sync.resolveMergeConflicts(entry2, { resolutions: [{ id: pendingRows[0].id, choice: 'local' }] });
check('单条解决后 remaining=1', res.data?.resolved === 1 && res.data?.remaining === 1, JSON.stringify(res.data || res.errors));
res = sync.resolveMergeConflicts(entry2, { resolutions: [{ id: pendingRows[1].id, choice: 'remote' }] });
const planAc = db2.prepare('SELECT * FROM plan WHERE id = ?').get('plan-a');
const planBc = db2.prepare('SELECT * FROM plan WHERE id = ?').get('plan-b');
check('逐条解决：local/remote 各取所值，remaining=0',
  res.data?.remaining === 0 && planAc.title === '本地A' && planBc.title === '远端plan-b',
  JSON.stringify({ res: res.data || res.errors, a: planAc.title, b: planBc.title }));

// 12. 大快照分片：按行切块、往返一致、小快照写单行并清理旧分片
const bigRows = Array.from({ length: 6 }, (_, i) => ({ id: `plan-${i}`, config: 'x'.repeat(400 * 1024) }));
const snapshot = { meta: { project_id: 'p' }, tables: { plan: bigRows, bug: [{ id: 'b1' }] } };
const chunks = sync.splitSnapshot(snapshot);
check('大快照切成多块', chunks.length >= 3, `chunks=${chunks.length}`);
check('分片合并与原始 tables 一致', JSON.stringify(sync.joinSnapshotChunks(chunks).tables) === JSON.stringify(snapshot.tables));
const memory = new Map();
const adapter = {
  async put(k, v) { memory.set(k, v); },
  async get(k) { return memory.has(k) ? memory.get(k) : null; },
  async list(prefix) { return [...memory.keys()].filter((k) => k.startsWith(prefix)); },
  async del(keys) { for (const k of keys) memory.delete(k); },
};
const pushedRows = await sync.pushSnapshotBlob(adapter, 'proj_chunk', snapshot);
check('分片推送：行数统计 + 清单标记 chunked',
  pushedRows === 7 && JSON.parse(memory.get('proj_chunk')).__chunked === true
    && [...memory.keys()].some((k) => k.startsWith('proj_chunk::')),
  JSON.stringify([...memory.keys()].slice(0, 3)));
const pulledSnap = await sync.pullSnapshotBlob(adapter, 'proj_chunk');
check('分片拉取还原全部表', JSON.stringify(pulledSnap.tables) === JSON.stringify(snapshot.tables) && pulledSnap.pulled === 7,
  `pulled=${pulledSnap.pulled}`);
const small = { meta: {}, tables: { bug: [{ id: 'b1' }] } };
await sync.pushSnapshotBlob(adapter, 'proj_small', small);
check('小快照仍写单行', JSON.parse(memory.get('proj_small')).tables.bug.length === 1 && !JSON.parse(memory.get('proj_small')).__chunked, memory.get('proj_small'));
await sync.pushSnapshotBlob(adapter, 'proj_chunk', small);
check('改回小快照后清理旧分片', [...memory.keys()].filter((k) => k.startsWith('proj_chunk::')).length === 0,
  JSON.stringify([...memory.keys()].filter((k) => k.startsWith('proj_chunk::'))));

// 13. 定时同步抑制：有未合并冲突 / 间隔未到 / 未配置 → 不排
db2.prepare('UPDATE plan SET title = ?, updated_at = ? WHERE id = ?').run('本地X', '2026-05-02T00:00:00Z', 'plan-a');
store.set(entry2.project.id, {
  tables: { plan: db2.prepare('SELECT * FROM plan').all().map((x) => ({ ...x, title: `远端X${x.id}`, updated_at: '2026-05-01T00:00:00Z' })) },
  cursor: 'k5',
});
db2.prepare('UPDATE sync_state SET last_sync_at = ?, updated_at = ? WHERE project_id = ?').run('2026-04-20T00:00:00Z', '2026-04-20T00:00:00Z', entry2.project.id);
r = await sync.syncProject(entry2, { providerName: 'mock' });
check('定时前存在待合并冲突', sync.countPendingConflicts(entry2) > 0, JSON.stringify(r.data?.conflicts || r.errors));
let st2 = db2.prepare('SELECT * FROM sync_state WHERE project_id = ?').get(entry2.project.id);
check('有冲突 → 不排定时同步', sync.shouldRunScheduled(entry2, { ...st2, sync_interval_min: 60 }) === false, JSON.stringify(st2));
sync.resolveMergeConflicts(entry2, { strategy: 'local' });
st2 = db2.prepare('SELECT * FROM sync_state WHERE project_id = ?').get(entry2.project.id);
check('刚尝试过 → 间隔内不排', sync.shouldRunScheduled(entry2, { ...st2, sync_interval_min: 60 }) === false, String(st2.updated_at));
check('间隔已过且无冲突 → 排', sync.shouldRunScheduled(entry2, { ...st2, sync_interval_min: 60, updated_at: '2020-01-01T00:00:00Z' }) === true);
check('未配置间隔 → 不排', sync.shouldRunScheduled(entry2, { ...st2, sync_interval_min: 0 }) === false);

// 14. 以本地覆盖云端：本地删除的行不会在下次同步被云端旧行合回来
db2.prepare('DELETE FROM plan WHERE id = ?').run('plan-b'); // 模拟本地清理
const localCount = db2.prepare('SELECT COUNT(*) c FROM plan').get().c;
const pushOut = await sync.pushLocalToCloud(entry2, { providerName: 'mock-snapshot' });
const remoteCount = ((snapStore.get(entry2.project.id)?.plan) || []).length;
check('覆盖推送把本地快照写到云端', !pushOut.errors && remoteCount === localCount,
  JSON.stringify({ err: pushOut.errors, remoteCount, localCount }));
r = await sync.syncProject(entry2, { providerName: 'mock-snapshot' });
const afterSyncCount = db2.prepare('SELECT COUNT(*) c FROM plan').get().c;
check('覆盖推送后同步不再把云端旧行合回本地', !r.errors && afterSyncCount === localCount,
  JSON.stringify({ afterSyncCount, localCount, conflicts: r.data?.conflicts?.length }));

db2.close();
db.close();
fs.rmSync(tmp, { recursive: true, force: true });

if (failures.length) { console.error(`FAILED: ${failures.length} 项`); process.exit(1); }
console.log('sync unit ALL PASS');
