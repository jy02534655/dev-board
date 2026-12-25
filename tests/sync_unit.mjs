// tests/sync_unit.mjs — 同步协议单元测试（mock Provider + LWW 合并 + 状态持久化）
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
      const map = new Map((tables[t] || []).map((r) => [r.id, r]));
      for (const r of rows) {
        const ex = map.get(r.id);
        if (!ex) { map.set(r.id, r); continue; }
        const et = String(ex.updated_at || ex.created_at || '');
        const rt = String(r.updated_at || r.created_at || '');
        if (rt > et) map.set(r.id, r); // 网关侧同样 LWW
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
check('sync_state 记录 provider/cursor/状态', state1.provider === 'mock' && state1.cursor === 'mock-cursor-1' && state1.last_status === 'ok', JSON.stringify(state1));

// 3. 远端独有行拉回本地
store.set(entry.project.id, {
  tables: { bug: db.prepare('SELECT * FROM bug').all().concat([{ id: 'bug-2', project_id: entry.project.id, title: '远端新增', type: '地图', severity: 'low', status: 'open', created_at: '2026-01-02T00:00:00Z', updated_at: '2026-01-02T00:00:00Z' }]) },
  cursor: 'mock-cursor-2',
});
r = await sync.syncProject(entry, { providerName: 'mock' });
const bug2 = db.prepare('SELECT * FROM bug WHERE id = ?').get('bug-2');
check('远端独有行合入本地', !!bug2 && bug2.title === '远端新增', JSON.stringify(bug2));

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

db.close();
fs.rmSync(tmp, { recursive: true, force: true });

if (failures.length) { console.error(`FAILED: ${failures.length} 项`); process.exit(1); }
console.log('sync unit ALL PASS');
