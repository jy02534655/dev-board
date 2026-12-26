// core/sync.js — 云端同步：SyncManager + 可插拔 SyncProvider
// 协议（v1 快照式）：本地导出 SYNC_TABLES → push → pull → 按 updated_at/created_at 做 LWW 合并写回
// 冲突策略：最后写入胜出（updated_at 比较，缺省回退 created_at）；同步状态持久化在 sync_state
// Provider 首批：http（通用 HTTP 网关，D1 Worker / Fly.io / 自建 VPS 共用协议）、turso（libSQL 嵌入式副本）
import { pAll, pGet, pRun, now, listProjectDbs } from './db.js';

// 参与同步的表（内部表 change_log/approval/trigger_token/script_schedule_state 不参与）
export const SYNC_TABLES = ['plan', 'bug', 'script', 'link', 'test_run', 'attachment', 'doc', 'acceptance', 'requirement'];

const providers = new Map();
export function registerProvider(name, impl) {
  if (!name || !impl) throw new Error('Provider 需要 name 与 impl');
  providers.set(name, impl);
}
export function listProviders() {
  return [...providers.keys()];
}
export function getProvider(name) {
  return providers.get(name) || null;
}

function parseJson(text, fallback) {
  try {
    const v = JSON.parse(text);
  return v === null || v === undefined ? fallback : v;
  } catch { return fallback; }
}

function getState(entry) {
  return pGet(entry, 'SELECT * FROM sync_state WHERE project_id = ?', [entry.project.id]);
}

function saveState(entry, patch) {
  const cur = getState(entry) || {
    project_id: entry.project.id, provider: '', config: '{}', cursor: '',
    last_sync_at: null, last_status: '', last_error: '', sync_interval_min: null, updated_at: now(),
  };
  const next = { ...cur, ...patch, updated_at: now() };
  pRun(entry,
    `INSERT INTO sync_state (project_id, provider, config, cursor, last_sync_at, last_status, last_error, sync_interval_min, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(project_id) DO UPDATE SET provider=excluded.provider, config=excluded.config,
       cursor=excluded.cursor, last_sync_at=excluded.last_sync_at, last_status=excluded.last_status,
       last_error=excluded.last_error, sync_interval_min=excluded.sync_interval_min, updated_at=excluded.updated_at`,
    [next.project_id, next.provider, typeof next.config === 'string' ? next.config : JSON.stringify(next.config || {}),
      next.cursor, next.last_sync_at, next.last_status, next.last_error, next.sync_interval_min ?? null, next.updated_at]);
  return next;
}

// 导出参与同步的表（直接从项目库读，不依赖注册库，便于单测）
export function exportForSync(entry) {
  const tables = {};
  for (const t of SYNC_TABLES) tables[t] = pAll(entry, `SELECT * FROM ${t}`);
  return { data: { meta: { project_id: entry.project.id, exported_at: now() }, tables } };
}

function readTable(entry, table) {
  return pAll(entry, `SELECT * FROM ${table}`);
}

// LWW 合并：同 id 取 updated_at/created_at 较新者；本地独有保留、远端独有合入
function mergeTable(localRows, remoteRows) {
  const map = new Map(localRows.map((r) => [r.id, r]));
  let remoteWins = 0;
  let localWins = 0;
  for (const remote of remoteRows) {
    if (!remote || !remote.id) continue;
    const local = map.get(remote.id);
    if (!local) { map.set(remote.id, remote); continue; }
    const lt = String(local.updated_at || local.created_at || '');
    const rt = String(remote.updated_at || remote.created_at || '');
    if (rt > lt) { map.set(remote.id, remote); remoteWins++; }
    else localWins++;
  }
  return { rows: [...map.values()], remoteWins, localWins };
}

// 冲突感知合并：以 last_sync_at 为基线做三方合并。
// 双方自基线后都改过且内容不同 → 冲突（落 sync_merge_conflict，交给手动合并）；
// 只有一方改过 → LWW 取新者；一方独有 → 合入。
function mergeTableConflicts(entry, localRows, remoteRows, baseTime) {
  const map = new Map(localRows.map((r) => [r.id, r]));
  const conflicts = [];
  let remoteWins = 0;
  let localWins = 0;
  const baseMs = baseTime ? Date.parse(baseTime) || 0 : 0;
  const changedSince = (row) => {
    if (!baseMs) return true; // 首次同步：无基线，全部按"已改"处理（走 LWW，不判冲突）
    const t = Date.parse(row.updated_at || row.created_at || '') || 0;
    return t > baseMs;
  };
  const sameRow = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  for (const remote of remoteRows) {
    if (!remote || !remote.id) continue;
    const local = map.get(remote.id);
    if (!local) { map.set(remote.id, remote); continue; }
    const localChanged = changedSince(local);
    const remoteChanged = changedSince(remote);
    if (localChanged && remoteChanged && !sameRow(local, remote)) {
      conflicts.push({ table: '', row_id: remote.id, local, remote });
      continue; // 冲突行暂不入合并结果，等手动解决
    }
    const lt = String(local.updated_at || local.created_at || '');
    const rt = String(remote.updated_at || remote.created_at || '');
    if (rt > lt) { map.set(remote.id, remote); remoteWins++; }
    else localWins++;
  }
  return { rows: [...map.values()], conflicts, remoteWins, localWins };
}

// 把合并结果写回本地（全表替换式：本地 ∪ 远端，按 LWW 取胜）
function applyMerged(entry, merged) {
  const db = entry.db;
  db.exec('BEGIN');
  try {
    const written = {};
    for (const t of SYNC_TABLES) {
      const rows = merged[t];
      if (!rows || !rows.length) continue;
      db.exec(`DELETE FROM ${t}`);
      for (const row of rows) {
        const cols = Object.keys(row);
        if (!cols.length) continue;
        db.prepare(`INSERT OR REPLACE INTO ${t} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`)
          .run(...cols.map((c) => row[c]));
      }
      written[t] = rows.length;
    }
    db.exec('COMMIT');
    return written;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// 统一同步入口
export async function syncProject(entry, { providerName, onProgress } = {}) {
  const state = getState(entry);
  const name = providerName || state?.provider;
  if (!name || !providers.has(name)) {
    return {
      errors: [{
        field: 'provider',
        message: `未配置同步后端（已注册：${listProviders().join(' / ') || '无'}；先调 PUT /api/sync/config 配置）`,
      }],
    };
  }
  const provider = providers.get(name);
  const config = parseJson(state?.config, {});
  const startedAtMs = Date.now();
  const emit = (stage, extra = {}) => { try { onProgress?.({ stage, ...extra }); } catch { /* 进度回调失败不阻塞同步 */ } };
  const logSync = (status, extra = {}) => {
    try {
      pRun(entry,
        `INSERT INTO sync_log (id, project_id, provider, status, pushed, pulled, duration_ms, error, started_at, finished_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [`log_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, entry.project.id, name,
          status, extra.pushed ?? null, extra.pulled ?? null, Date.now() - startedAtMs,
          String(extra.error || '').slice(0, 500), new Date(startedAtMs).toISOString(), now()]);
    } catch { /* 日志写入失败不阻塞同步结果 */ }
  };
  try {
    // 1. push 本地全量
    emit('export');
    const pushData = exportForSync(entry);
    if (pushData.errors) return pushData;
    const pushRes = await provider.push(entry.project.id, pushData.data, config);
    emit('push', { pushed: pushRes?.pushed ?? null });
    // 2. pull 远端
    const pullRes = await provider.pull(entry.project.id, state?.cursor || '', config);
    emit('pull', { pulled: pullRes?.pulled ?? null });
    const remoteTables = (pullRes && pullRes.tables) || {};
    // 3. 冲突感知合并（三方：以 last_sync_at 为基线）
    const baseTime = state?.last_sync_at || null;
    const merged = {};
    const conflicts = [];
    const stats = { remoteWins: 0, localWins: 0, added: 0 };
    for (const t of SYNC_TABLES) {
      const local = readTable(entry, t);
      const m = mergeTableConflicts(entry, local, remoteTables[t] || [], baseTime);
      merged[t] = m.rows;
      stats.remoteWins += m.remoteWins;
      stats.localWins += m.localWins;
      stats.added += m.rows.length - local.length;
      for (const c of m.conflicts) {
        c.table = t;
        conflicts.push(c);
      }
    }
    emit('merge', { stats, conflicts: conflicts.length });
    // 有冲突：不自动覆盖，落 sync_merge_conflict 交手动合并，返回冲突清单
    if (conflicts.length) {
      entry.db.prepare('DELETE FROM sync_merge_conflict WHERE project_id = ?').run(entry.project.id);
      const ins = entry.db.prepare(
        `INSERT INTO sync_merge_conflict (id, project_id, table_name, row_id, local_json, remote_json, resolution, created_at)
         VALUES (?, ?, ?, ?, ?, ?, '', ?)`);
      for (const c of conflicts) {
        ins.run(`mc_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
          entry.project.id, c.table, c.row_id, JSON.stringify(c.local), JSON.stringify(c.remote), now());
      }
      saveState(entry, { last_status: 'conflict', last_error: `${conflicts.length} 行冲突待手动合并` });
      logSync('conflict', { error: `${conflicts.length} 行冲突待手动合并` });
      emit('conflict', { conflicts: conflicts.length });
      return {
        data: {
          provider: name,
          pushed: pushRes?.pushed ?? null,
          pulled: pullRes?.pulled ?? null,
          conflicts: conflicts.map((c) => ({ table: c.table, row_id: c.row_id, local: c.local, remote: c.remote })),
          state: { provider: name, cursor: (pullRes && pullRes.cursor) || state?.cursor || '', last_sync_at: state?.last_sync_at, last_status: 'conflict' },
        },
      };
    }
    const written = applyMerged(entry, merged);
    emit('apply', { written });
    const nextCursor = (pullRes && pullRes.cursor) || state?.cursor || '';
    const st = saveState(entry, {
      provider: name, cursor: nextCursor, last_sync_at: now(), last_status: 'ok', last_error: '',
    });
    logSync('ok', { pushed: pushRes?.pushed ?? null, pulled: pullRes?.pulled ?? null });
    return {
      data: {
        provider: name,
        pushed: pushRes?.pushed ?? null,
        pulled: pullRes?.pulled ?? null,
        written,
        stats,
        state: { provider: st.provider, cursor: st.cursor, last_sync_at: st.last_sync_at, last_status: st.last_status },
      },
    };
  } catch (err) {
    saveState(entry, { last_status: 'error', last_error: String(err.message || err).slice(0, 500) });
    logSync('error', { error: String(err.message || err).slice(0, 500) });
    return { errors: [{ field: 'provider', message: `同步失败：${String(err.message || err).slice(0, 300)}` }] };
  }
}

// 恢复入口：从云端拉取快照后全量覆盖本地（不经过 LWW 合并）
export async function restoreFromCloud(entry, { providerName } = {}) {
  const state = getState(entry);
  const name = providerName || state?.provider;
  if (!name || !providers.has(name)) {
    return {
      errors: [{
        field: 'provider',
        message: `未配置同步后端（已注册：${listProviders().join(' / ') || '无'}；先调 PUT /api/sync/config 配置）`,
      }],
    };
  }
  const provider = providers.get(name);
  const config = parseJson(state?.config, {});
  const startedAtMs = Date.now();
  const logSync = (status, extra = {}) => {
    try {
      pRun(entry,
        `INSERT INTO sync_log (id, project_id, provider, status, pushed, pulled, duration_ms, error, started_at, finished_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [`log_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, entry.project.id, name,
          status, extra.pushed ?? null, extra.pulled ?? null, Date.now() - startedAtMs,
          String(extra.error || '').slice(0, 500), new Date(startedAtMs).toISOString(), now()]);
    } catch { /* 日志写入失败不阻塞恢复结果 */ }
  };
  try {
    // 1. pull 远端快照
    const pullRes = await provider.pull(entry.project.id, state?.cursor || '', config);
    const remoteTables = (pullRes && pullRes.tables) || {};
    // 2. 全量覆盖本地（不走 LWW，直接用远端数据替换）
    const db = entry.db;
    const written = {};
    db.exec('BEGIN');
    try {
      for (const t of SYNC_TABLES) {
        const rows = remoteTables[t] || [];
        db.exec(`DELETE FROM ${t}`);
        for (const row of rows) {
          const cols = Object.keys(row);
          if (!cols.length) continue;
          db.prepare(`INSERT OR REPLACE INTO ${t} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`)
            .run(...cols.map((c) => row[c]));
        }
        written[t] = rows.length;
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    // 3. 保存状态 + 日志
    const nextCursor = (pullRes && pullRes.cursor) || state?.cursor || '';
    const st = saveState(entry, {
      provider: name, cursor: nextCursor, last_sync_at: now(), last_status: 'ok', last_error: '',
    });
    logSync('ok', { pushed: null, pulled: pullRes?.pulled ?? null });
    return {
      data: {
        provider: name,
        pulled: pullRes?.pulled ?? null,
        written,
        state: { provider: st.provider, cursor: st.cursor, last_sync_at: st.last_sync_at, last_status: st.last_status },
      },
    };
  } catch (err) {
    saveState(entry, { last_status: 'error', last_error: String(err.message || err).slice(0, 500) });
    logSync('error', { error: String(err.message || err).slice(0, 500) });
    return { errors: [{ field: 'provider', message: `恢复失败：${String(err.message || err).slice(0, 300)}` }] };
  }
}

// 手动合并冲突：逐行应用用户选择的版本（local/remote/manual），标记已解决
export function resolveMergeConflicts(entry, { resolutions = [] } = {}) {
  if (!entry) return { errors: [{ field: 'project_id', message: '项目库无法打开' }] };
  if (!Array.isArray(resolutions) || !resolutions.length) {
    return { errors: [{ field: 'resolutions', message: 'resolutions 不能为空' }] };
  }
  const db = entry.db;
  db.exec('BEGIN');
  try {
    const resolvedIds = new Set();
    for (const r of resolutions) {
      const choice = r.choice;
      const row = choice === 'remote' ? r.remote : (choice === 'manual' ? (r.manual || r.local) : r.local);
      if (!row || !row.id) continue;
      const cols = Object.keys(row);
      if (!cols.length) continue;
      db.prepare(`INSERT OR REPLACE INTO ${r.table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`)
        .run(...cols.map((c) => row[c]));
      resolvedIds.add(`${r.table}::${r.row_id}`);
      db.prepare('UPDATE sync_merge_conflict SET resolution = ?, resolved_at = ? WHERE project_id = ? AND table_name = ? AND row_id = ?')
        .run(choice, now(), entry.project.id, r.table, r.row_id);
    }
    db.exec('COMMIT');
    return { data: { resolved: resolvedIds.size } };
  } catch (err) {
    db.exec('ROLLBACK');
    return { errors: [{ field: 'resolve', message: `合并失败：${String(err.message || err).slice(0, 200)}` }] };
  }
}

// 定时同步：间隔到期且已配置的项目自动同步（interval 存 sync_state.sync_interval_min）
export function runScheduledSyncs() {
  let synced = 0;
  for (const entry of listProjectDbs()) {
    try {
      const st = getState(entry);
      const interval = Number(st?.sync_interval_min);
      if (!st?.provider || !Number.isFinite(interval) || interval <= 0) continue;
      const last = st.last_sync_at ? Date.parse(st.last_sync_at) : 0;
      if (last && Date.now() - last < interval * 60 * 1000) continue;
      const out = syncProject(entry, {});
      if (!out.errors) synced += 1;
    } catch (err) {
      console.error(`[sync] 定时同步项目「${entry.project.name}」失败:`, err.message);
    }
  }
  return synced;
}

export function startSyncTick({ intervalMs = 60 * 1000 } = {}) {
  if (!intervalMs || intervalMs <= 0) return null;
  const timer = setInterval(() => {
    try {
      const n = runScheduledSyncs();
      if (n) console.log(`[sync] 定时同步完成 ${n} 个项目`);
    } catch (err) {
      console.error('[sync] 定时同步轮询失败:', err.message);
    }
  }, intervalMs);
  if (timer.unref) timer.unref();
  return timer;
}

// ─── Provider：http（通用 HTTP 网关） ───
// 协议：POST {endpoint} body {project_id, tables} → 远端存储；GET {endpoint}/pull?project_id=&cursor= → {tables, cursor}
// Cloudflare D1 Worker / Fly.io / 自建 VPS 实现同样协议即可复用
registerProvider('http', {
  capabilities: () => ({ auto: false, incremental: false, protocol: 'http-snapshot' }),
  async push(projectId, payload, config = {}) {
    const endpoint = String(config.endpoint || '').trim();
    if (!/^https?:\/\//.test(endpoint)) {
      throw new Error('http provider 需要配置 endpoint（形如 https://your-gateway/sync）');
    }
    const headers = { 'Content-Type': 'application/json' };
    const token = String(config.token || '');
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ project_id: projectId, tables: payload.tables }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`远端拒绝 push：${res.status} ${text.slice(0, 200)}`);
    }
    const body = await res.json().catch(() => ({}));
    return { pushed: body.pushed ?? (payload.tables ? Object.values(payload.tables).reduce((a, r) => a + (Array.isArray(r) ? r.length : 0), 0) : 0) };
  },
  async pull(projectId, cursor, config = {}) {
    const endpoint = String(config.endpoint || '').trim();
    if (!/^https?:\/\//.test(endpoint)) {
      throw new Error('http provider 需要配置 endpoint（形如 https://your-gateway/sync）');
    }
    const url = new URL(endpoint + '/pull');
    url.searchParams.set('project_id', projectId);
    if (cursor) url.searchParams.set('cursor', cursor);
    const headers = {};
    const token = String(config.token || '');
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await fetch(url, { headers });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`远端拒绝 pull：${res.status} ${text.slice(0, 200)}`);
    }
    const body = await res.json().catch(() => ({}));
    return { tables: body.tables || {}, cursor: body.cursor || '', pulled: body.pulled ?? 0 };
  },
});

// ─── Provider：turso（libSQL 嵌入式副本） ───
// 需要 @libsql/client 与账号 token（config.tursoUrl / config.token）；未安装包或未配置时不可用
function tursoFriendlyError(err, config) {
  const msg = String(err?.message || err);
  if (/401|unauthorized/i.test(msg)) {
    return 'Turso 鉴权失败（401）：token 无效或已过期，请到 Turso 控制台重新生成 token 后在同步设置里更新';
  }
  if (!String(config.tursoUrl || '').trim()) return 'Turso 未配置 Database URL（libsql:// 开头）';
  return `Turso 同步失败：${msg.slice(0, 200)}`;
}
registerProvider('turso', {
  capabilities: () => ({ auto: true, incremental: true, protocol: 'libsql-replica' }),
  async push(projectId, payload, config = {}) {
    const { createClient } = await import('@libsql/client');
    const client = createClient({ url: String(config.tursoUrl || ''), authToken: String(config.token || '') });
    try {
      await client.execute(`CREATE TABLE IF NOT EXISTS sync_blob (project_id TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at TEXT NOT NULL)`);
      await client.execute(`INSERT INTO sync_blob (project_id, payload, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(project_id) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at`,
        [projectId, JSON.stringify(payload), now()]);
      const row = await client.execute(`SELECT payload FROM sync_blob WHERE project_id = ?`, [projectId]);
      return { pushed: payload.tables ? Object.values(payload.tables).reduce((a, r) => a + (Array.isArray(r) ? r.length : 0), 0) : 0 };
    } catch (err) {
      throw new Error(tursoFriendlyError(err, config));
    } finally {
      try { await client.close(); } catch { /* ignore */ }
    }
  },
  async pull(projectId, cursor, config = {}) {
    const { createClient } = await import('@libsql/client');
    const client = createClient({ url: String(config.tursoUrl || ''), authToken: String(config.token || '') });
    try {
      const row = await client.execute(`SELECT payload FROM sync_blob WHERE project_id = ?`, [projectId]);
      if (!row.rows?.length) return { tables: {}, cursor: '', pulled: 0 };
      const payload = JSON.parse(row.rows[0][0]);
      return { tables: payload.tables || {}, cursor: '', pulled: payload.tables ? Object.values(payload.tables).reduce((a, r) => a + (Array.isArray(r) ? r.length : 0), 0) : 0 };
    } catch (err) {
      throw new Error(tursoFriendlyError(err, config));
    } finally {
      try { await client.close(); } catch { /* ignore */ }
    }
  },
});

// ─── Provider：cloudflare（Cloudflare D1 REST API） ───
// 协议：D1 REST API POST /query 执行 SQL；数据以 JSON blob 存 sync_blob 表
// 配置：accountId / databaseId / apiToken（D1 API Token，需 D1 权限）
// 免费额度：5 GB 存储 / 500 万行读/天 / 10 万行写/天
async function d1Query(endpoint, headers, sql, params = []) {
  const body = params.length ? { sql, params } : { sql };
  const res = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(body) });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Cloudflare D1 拒绝：${res.status} ${text.slice(0, 200)}`);
  }
  return await res.json();
}

registerProvider('cloudflare', {
  capabilities: () => ({ auto: false, incremental: false, protocol: 'd1-rest' }),
  async push(projectId, payload, config = {}) {
    const { accountId, databaseId, apiToken } = config;
    if (!accountId || !databaseId || !apiToken) {
      throw new Error('cloudflare provider 需要配置 accountId / databaseId / apiToken');
    }
    const endpoint = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`;
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${apiToken}` };
    await d1Query(endpoint, headers, 'CREATE TABLE IF NOT EXISTS sync_blob (project_id TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at TEXT NOT NULL)');
    await d1Query(endpoint, headers,
      'INSERT INTO sync_blob (project_id, payload, updated_at) VALUES (?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at',
      [projectId, JSON.stringify(payload), now()]);
    const count = payload.tables ? Object.values(payload.tables).reduce((a, r) => a + (Array.isArray(r) ? r.length : 0), 0) : 0;
    return { pushed: count };
  },
  async pull(projectId, _cursor, config = {}) {
    const { accountId, databaseId, apiToken } = config;
    if (!accountId || !databaseId || !apiToken) {
      throw new Error('cloudflare provider 需要配置 accountId / databaseId / apiToken');
    }
    const endpoint = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`;
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${apiToken}` };
    const result = await d1Query(endpoint, headers, 'SELECT payload FROM sync_blob WHERE project_id = ?', [projectId]);
    const rows = result?.result?.[0]?.results || [];
    if (!rows.length) return { tables: {}, cursor: '', pulled: 0 };
    const payload = JSON.parse(rows[0].payload);
    const count = payload.tables ? Object.values(payload.tables).reduce((a, r) => a + (Array.isArray(r) ? r.length : 0), 0) : 0;
    return { tables: payload.tables || {}, cursor: '', pulled: count };
  },
});

// ─── Provider：supabase（Supabase PostgREST） ───
// 协议：PostgREST REST API（原生 fetch，零新增依赖）；数据以 JSON blob 存 sync_blob 表
// 配置：supabaseUrl（如 https://xxxxx.supabase.co）/ anonKey（anon public key，RLS 需开放 sync_blob 读写）
// 免费额度：500 MB 数据库 / 出口流量免费
function supabaseFriendlyError(err, config) {
  const msg = String(err?.message || err);
  if (/401|api key/i.test(msg)) {
    return 'Supabase 鉴权失败（401）：anonKey 无效或未启用，请在 Supabase 控制台 Settings → API 复制正确的 anon key';
  }
  if (/404|not found|does not exist/i.test(msg)) {
    return 'Supabase 未找到 sync_blob 表：请先在 Supabase SQL Editor 执行建表 SQL（同步设置里的「建表 SQL」可复制）';
  }
  if (!String(config.supabaseUrl || '').trim()) return 'Supabase 未配置 Project URL';
  return `Supabase 同步失败：${msg.slice(0, 200)}`;
}
registerProvider('supabase', {
  capabilities: () => ({ auto: false, incremental: false, protocol: 'postgrest-snapshot' }),
  async push(projectId, payload, config = {}) {
    const { supabaseUrl, anonKey } = config;
    if (!supabaseUrl || !anonKey) {
      throw new Error('supabase provider 需要配置 supabaseUrl 与 anonKey');
    }
    const base = String(supabaseUrl).replace(/\/+$/, '');
    const url = `${base}/rest/v1/sync_blob`;
    const count = payload.tables ? Object.values(payload.tables).reduce((a, r) => a + (Array.isArray(r) ? r.length : 0), 0) : 0;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
        Prefer: 'resolution=merge-duplicates',
      },
      body: JSON.stringify([{ project_id: projectId, payload: JSON.stringify(payload), updated_at: now() }]),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Supabase 拒绝 push：${res.status} ${text.slice(0, 200)}`);
    }
    return { pushed: count };
  },
  async pull(projectId, _cursor, config = {}) {
    const { supabaseUrl, anonKey } = config;
    if (!supabaseUrl || !anonKey) {
      throw new Error('supabase provider 需要配置 supabaseUrl 与 anonKey');
    }
    const base = String(supabaseUrl).replace(/\/+$/, '');
    const url = `${base}/rest/v1/sync_blob?project_id=eq.${encodeURIComponent(projectId)}&select=payload`;
    const res = await fetch(url, {
      headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Supabase 拒绝 pull：${res.status} ${text.slice(0, 200)}`);
    }
    const rows = await res.json().catch(() => []);
    if (!Array.isArray(rows) || !rows.length) return { tables: {}, cursor: '', pulled: 0 };
    const payload = JSON.parse(rows[0].payload);
    const count = payload.tables ? Object.values(payload.tables).reduce((a, r) => a + (Array.isArray(r) ? r.length : 0), 0) : 0;
    return { tables: payload.tables || {}, cursor: '', pulled: count };
  },
});
