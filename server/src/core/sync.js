// core/sync.js — 云端同步：SyncManager + 可插拔 SyncProvider
// 协议（v1 快照式）：本地导出 SYNC_TABLES → push → pull → 按 updated_at/created_at 做 LWW 合并写回
// 冲突策略：最后写入胜出（updated_at 比较，缺省回退 created_at）；同步状态持久化在 sync_state
// Provider 首批：http（通用 HTTP 网关，D1 Worker / Fly.io / 自建 VPS 共用协议）、turso（libSQL 嵌入式副本）
import { pAll, pGet, pRun, now, listProjectDbs } from './db.js';
import { loadPlanCases, replacePlanCases, stripConfigCases } from './planCases.js';
import { snapshotDb } from './backup.js';

// 参与同步的表（内部表 change_log/approval/trigger_token/script_schedule_state 不参与）
// 资料库派生表（requirement / acceptance / doc）不参与同步：它们的权威源是项目里的 Markdown
// （docs/需求台账.md、docs/验收清单.md、文档 .md，随 git 走），由 tools/sync_legend_library.py 重建。
// 若纳入快照同步，拉回的旧行会被下一次 sync_library 重建冲掉，反而制造假冲突。
export const SYNC_TABLES = ['plan', 'bug', 'script', 'link', 'test_run', 'attachment'];
// 资料库派生表：不进同步、拉回的旧行直接忽略（仅导出展示/兼容用）
export const LIBRARY_DERIVED_TABLES = ['doc', 'acceptance', 'requirement'];
// 老版本快照里可能残留的资料库派生行：合并/恢复/手动合并时一律跳过
export function isSyncedTable(table) {
  return SYNC_TABLES.includes(table);
}

// 按项目同步互斥：定时 tick / 手动 POST / SSE / 恢复 / 覆盖推送不得并发，
// 避免全表写回互相覆盖、并发分片推送互删新分片
const syncLocks = new Map();
function acquireSyncLock(projectId) {
  if (syncLocks.get(projectId)) return false;
  syncLocks.set(projectId, Date.now());
  return true;
}
function releaseSyncLock(projectId) {
  syncLocks.delete(projectId);
}
export function isSyncRunning(projectId) {
  return syncLocks.has(projectId);
}

// 合并身份列：acceptance/requirement 的主键是 key，id 只是展示编号（允许重复，如 A1 与 A1__2），
// 其余表主键是 id。统一按主键合并，避免把不同行判成同一行（旧实现一律按 id，产生假冲突并丢行）。
export const SYNC_TABLE_KEY = { acceptance: 'key', requirement: 'key' };
export function tableKey(table) {
  return SYNC_TABLE_KEY[table] || 'id';
}

// 行内容比较：按列名排序后比较，避免列顺序不同导致误判
function stableRow(row) {
  if (!row) return '';
  return JSON.stringify(Object.keys(row).sort().map((k) => [k, row[k]]));
}

function countRows(tables) {
  return Object.values(tables || {}).reduce((a, r) => a + (Array.isArray(r) ? r.length : 0), 0);
}

// 未解决冲突数（resolution 为空串表示待合并）
export function countPendingConflicts(entry) {
  if (!entry) return 0;
  try {
    // 只数仍参与同步的表：老版本落下的资料库派生表冲突行已无意义，不再阻塞定时同步
    return entry.db.prepare(
      `SELECT COUNT(*) c FROM sync_merge_conflict WHERE project_id = ? AND resolution = '' AND table_name IN (${SYNC_TABLES.map(() => '?').join(',')})`,
    ).get(entry.project.id, ...SYNC_TABLES).c;
  } catch { return 0; }
}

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
// 计划验收用例（plan_test_case 表）在同步线格式里仍拼回 plan.config.test_cases：
// 云端快照与旧版完全兼容，计划作为「一行」整体 LWW/冲突，不会出现按行合并把删掉的用例又合回来。
function hydratePlanRows(entry, planRows) {
  const cases = loadPlanCases(entry);
  return planRows.map((row) => {
    const cfg = parseJson(row.config, {});
    if (!cfg || typeof cfg !== 'object') return row;
    cfg.test_cases = cases[row.id] || [];
    return { ...row, config: JSON.stringify(cfg) };
  });
}

// 写入一条同步行：plan 行的 config.test_cases 拆回 plan_test_case 表（表是唯一权威，config 不冗余存）
// 列白名单与 backup.importProjectData 同源口径：表名限定 SYNC_TABLES，列名取自 PRAGMA table_info，
// 防止被篡改/漂移的云端快照借列名注入 SQL 或让整笔合并事务失败。
const syncedTableCols = new Map();
function assertSyncedRow(entry, table, row) {
  if (!SYNC_TABLES.includes(table)) throw new Error(`同步表不在白名单内：${table}`);
  if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error(`同步行格式非法：${table}`);
  if (!syncedTableCols.has(table)) {
    syncedTableCols.set(table, new Set(entry.db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name)));
  }
  const valid = syncedTableCols.get(table);
  const unknown = Object.keys(row).filter((c) => !valid.has(c));
  if (unknown.length) throw new Error(`同步行含未知列：${table}.${unknown.join(',')}`);
}
function writeSyncedRow(entry, table, row) {
  assertSyncedRow(entry, table, row);
  let toWrite = row;
  if (table === 'plan') {
    const cfg = parseJson(row.config, {});
    if (cfg && typeof cfg === 'object' && 'test_cases' in cfg) {
      const cases = Array.isArray(cfg.test_cases) ? cfg.test_cases : [];
      replacePlanCases(entry, row.id, row.project_id, cases);
      toWrite = { ...row, config: JSON.stringify(stripConfigCases(cfg)) };
    }
  }
  const cols = Object.keys(toWrite);
  if (!cols.length) return;
  entry.db.prepare(`INSERT OR REPLACE INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`)
    .run(...cols.map((c) => toWrite[c]));
}

export function exportForSync(entry) {
  const tables = {};
  for (const t of SYNC_TABLES) {
    const rows = pAll(entry, `SELECT * FROM ${t}`);
    tables[t] = t === 'plan' ? hydratePlanRows(entry, rows) : rows;
  }
  return { data: { meta: { project_id: entry.project.id, exported_at: now() }, tables } };
}

// 冲突感知合并：以 last_sync_at 为基线做三方合并，行身份按表主键（tableKey）。
// 双方自基线后都改过且内容不同 → 冲突（落 sync_merge_conflict，交给手动合并）；
// 只有一方改过 → LWW 取新者；一方独有 → 合入；内容完全一致 → 保留本地。
function mergeTableConflicts(table, localRows, remoteRows, baseTime) {
  const kc = tableKey(table);
  const map = new Map(localRows.filter((r) => r && r[kc]).map((r) => [r[kc], r]));
  const conflicts = [];
  let remoteWins = 0;
  let localWins = 0;
  const baseMs = baseTime ? Date.parse(baseTime) || 0 : 0;
  const changedSince = (row) => {
    if (!baseMs) return true; // 首次同步：无基线，全部按"已改"处理（走 LWW，不判冲突）
    const t = Date.parse(row.updated_at || row.created_at || '') || 0;
    return t > baseMs;
  };
  for (const remote of remoteRows) {
    if (!remote || !remote[kc]) continue;
    const local = map.get(remote[kc]);
    if (!local) { map.set(remote[kc], remote); continue; }
    if (stableRow(local) === stableRow(remote)) { localWins++; continue; }
    const localChanged = changedSince(local);
    const remoteChanged = changedSince(remote);
    if (localChanged && remoteChanged) {
      conflicts.push({ table, row_id: remote[kc], local, remote });
      continue; // 冲突行暂不入合并结果，等手动解决
    }
    const lt = String(local.updated_at || local.created_at || '');
    const rt = String(remote.updated_at || remote.created_at || '');
    if (rt > lt) { map.set(remote[kc], remote); remoteWins++; }
    else localWins++;
  }
  return { rows: [...map.values()], conflicts, remoteWins, localWins };
}

// 把合并结果增量写回本地（按主键 upsert，仅删除「同步开始前存在、合并后消失」的行）
// 同步 await 期间本地新增的行不在 localTables 基线里，不会被全表 DELETE 静默丢弃
function applyMerged(entry, merged, localTables = {}) {
  const db = entry.db;
  db.exec('BEGIN');
  try {
    const written = {};
    for (const t of SYNC_TABLES) {
      const rows = merged[t] || [];
      const kc = tableKey(t);
      const keep = new Set(rows.filter((r) => r && r[kc]).map((r) => r[kc]));
      for (const old of localTables[t] || []) {
        const id = old && old[kc];
        if (id && !keep.has(id)) db.prepare(`DELETE FROM ${t} WHERE ${kc} = ?`).run(id);
      }
      if (!rows.length) { written[t] = 0; continue; }
      for (const row of rows) {
        if (!row || !Object.keys(row).length) continue;
        writeSyncedRow(entry, t, row);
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
  if (!acquireSyncLock(entry.project.id)) {
    return { errors: [{ field: 'project_id', message: '该项目正在同步中，请稍后重试' }] };
  }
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
    // 1. 导出本地全量（作为合并基准；不改库）
    emit('export');
    const localExport = exportForSync(entry);
    if (localExport.errors) return localExport;
    const localTables = localExport.data.tables;
    // 2. 先 pull 远端：先推送会把远端改动覆盖掉，之后拉回来的只是自己刚推的快照，
    //    冲突判定与「以远端为准」都会失真，因此顺序固定为 拉取 → 合并 → 写回 → 推送。
    emit('pull');
    const pullRes = await provider.pull(entry.project.id, state?.cursor || '', config);
    emit('pull', { pulled: pullRes?.pulled ?? null });
    const remoteTables = (pullRes && pullRes.tables) || {};
    // 3. 冲突感知合并（三方：以 last_sync_at 为基线；行身份按表主键）
    const baseTime = state?.last_sync_at || null;
    const merged = {};
    const conflicts = [];
    const stats = { remoteWins: 0, localWins: 0, added: 0 };
    for (const t of SYNC_TABLES) {
      const local = localTables[t] || [];
      const m = mergeTableConflicts(t, local, remoteTables[t] || [], baseTime);
      merged[t] = m.rows;
      stats.remoteWins += m.remoteWins;
      stats.localWins += m.localWins;
      stats.added += m.rows.length - local.length;
      conflicts.push(...m.conflicts);
    }
    emit('merge', { stats, conflicts: conflicts.length });
    // 清掉已不再同步的表（资料库派生表）遗留的待合并行，避免永久卡住待合并计数
    entry.db.prepare(`DELETE FROM sync_merge_conflict WHERE project_id = ? AND table_name NOT IN (${SYNC_TABLES.map(() => '?').join(',')})`)
      .run(entry.project.id, ...SYNC_TABLES);
    // 有冲突：不自动覆盖，落 sync_merge_conflict 交手动合并，返回冲突清单
    if (conflicts.length) {
      // 只清待处理行，保留已解决冲突的留痕；删除与插入同事务，避免中途失败留下半份冲突集
      const db = entry.db;
      db.exec('BEGIN');
      try {
        db.prepare("DELETE FROM sync_merge_conflict WHERE project_id = ? AND resolution = ''").run(entry.project.id);
        const ins = db.prepare(
          `INSERT INTO sync_merge_conflict (id, project_id, table_name, row_id, local_json, remote_json, resolution, created_at)
           VALUES (?, ?, ?, ?, ?, ?, '', ?)`);
        for (const c of conflicts) {
          ins.run(`mc_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
            entry.project.id, c.table, c.row_id, JSON.stringify(c.local), JSON.stringify(c.remote), now());
        }
        db.exec('COMMIT');
      } catch (e) {
        try { db.exec('ROLLBACK'); } catch { /* 无事务可回滚 */ }
        throw e;
      }
      saveState(entry, { last_status: 'conflict', last_error: `${conflicts.length} 行冲突待手动合并` });
      logSync('conflict', { error: `${conflicts.length} 行冲突待手动合并` });
      emit('conflict', { conflicts: conflicts.length });
      return {
        data: {
          provider: name,
          pushed: null,
          pulled: pullRes?.pulled ?? null,
          conflicts: conflicts.map((c) => ({ table: c.table, row_id: c.row_id, local: c.local, remote: c.remote })),
          state: { provider: name, cursor: (pullRes && pullRes.cursor) || state?.cursor || '', last_sync_at: state?.last_sync_at, last_status: 'conflict' },
        },
      };
    }
    // 4. 写回本地（全表替换式：本地 ∪ 远端，按主键与 LWW 取胜）
    emit('apply');
    const written = applyMerged(entry, merged, localTables);
    emit('apply', { written });
    // 5. 推送合并结果，让远端与本地一致（大快照由 provider 分片写入）
    emit('push');
    const pushRes = await provider.push(entry.project.id, { meta: { project_id: entry.project.id, exported_at: now() }, tables: merged }, config);
    emit('push', { pushed: pushRes?.pushed ?? null });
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
  } finally {
    releaseSyncLock(entry.project.id);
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
  if (!acquireSyncLock(entry.project.id)) {
    return { errors: [{ field: 'project_id', message: '该项目正在同步中，请稍后重试' }] };
  }
  try {
    // 1. pull 远端快照
    const pullRes = await provider.pull(entry.project.id, state?.cursor || '', config);
    const remoteTables = (pullRes && pullRes.tables) || {};
    const remoteTotal = SYNC_TABLES.reduce((sum, t) => sum + (Array.isArray(remoteTables[t]) ? remoteTables[t].length : 0), 0);
    const db = entry.db;
    const countLocalRows = () => SYNC_TABLES.reduce((sum, t) => sum + db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c, 0);
    const before = countLocalRows();
    // 云端无快照（换 bucket / provider 配错 / 尚未首同步）时拒绝覆盖，避免误点一次清库
    if (!remoteTotal && before > 0) {
      const msg = `云端快照为空（0 行），本地有 ${before} 行数据，已拒绝恢复以防误清库；请先同步推送或核对 provider 配置`;
      saveState(entry, { last_status: 'error', last_error: msg });
      logSync('error', { error: msg });
      return { errors: [{ field: 'provider', message: msg }] };
    }
    // 覆盖前强制落本地快照，保证任何恢复都可回滚
    const snap = snapshotDb(entry, { keep: 5 });
    // 2. 全量覆盖本地（不走 LWW，直接用远端数据替换）
    const written = {};
    db.exec('BEGIN');
    try {
      for (const t of SYNC_TABLES) {
        const rows = remoteTables[t] || [];
        db.exec(`DELETE FROM ${t}`);
        for (const row of rows) {
          if (!row || !Object.keys(row).length) continue;
          writeSyncedRow(entry, t, row);
        }
        if (t === 'plan') {
          // 全量恢复：远端快照里没有的计划验收用例一并清掉，避免残留
          const keep = new Set(rows.map((r) => r.id));
          for (const r of entry.db.prepare('SELECT DISTINCT plan_id FROM plan_test_case').all()) {
            if (!keep.has(r.plan_id)) pRun(entry, 'DELETE FROM plan_test_case WHERE plan_id = ?', [r.plan_id]);
          }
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
        before,
        after: countLocalRows(),
        snapshot: snap.filename,
        written,
        state: { provider: st.provider, cursor: st.cursor, last_sync_at: st.last_sync_at, last_status: st.last_status },
      },
    };
  } catch (err) {
    saveState(entry, { last_status: 'error', last_error: String(err.message || err).slice(0, 500) });
    logSync('error', { error: String(err.message || err).slice(0, 500) });
    return { errors: [{ field: 'provider', message: `恢复失败：${String(err.message || err).slice(0, 300)}` }] };
  } finally {
    releaseSyncLock(entry.project.id);
  }
}

// 以本地覆盖云端：把本地全量快照直接推上去（不拉取、不合并）。
// 用于本地大改/清理后重建云端基线——否则下次「拉取→合并」会把云端旧行当成远端独有行合回本地。
// 待合并冲突一并按「以本地为准」结清（本地已覆盖云端，冲突不再有意义）。
export async function pushLocalToCloud(entry, { providerName } = {}) {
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
          status, extra.pushed ?? null, null, Date.now() - startedAtMs,
          String(extra.error || '').slice(0, 500), new Date(startedAtMs).toISOString(), now()]);
    } catch { /* 日志写入失败不阻塞推送结果 */ }
  };
  if (!acquireSyncLock(entry.project.id)) {
    return { errors: [{ field: 'project_id', message: '该项目正在同步中，请稍后重试' }] };
  }
  try {
    const local = exportForSync(entry);
    if (local.errors) return local;
    const pushRes = await provider.push(entry.project.id, local.data, config);
    entry.db.prepare("UPDATE sync_merge_conflict SET resolution = 'local', resolved_at = ? WHERE project_id = ? AND resolution = ''")
      .run(now(), entry.project.id);
    const st = saveState(entry, {
      provider: name, cursor: state?.cursor || '', last_sync_at: now(), last_status: 'ok', last_error: '',
    });
    logSync('push', { pushed: pushRes?.pushed ?? null });
    return {
      data: {
        provider: name,
        pushed: pushRes?.pushed ?? null,
        state: { provider: st.provider, cursor: st.cursor, last_sync_at: st.last_sync_at, last_status: st.last_status },
      },
    };
  } catch (err) {
    saveState(entry, { last_status: 'error', last_error: String(err.message || err).slice(0, 500) });
    logSync('error', { error: String(err.message || err).slice(0, 500) });
    return { errors: [{ field: 'provider', message: `覆盖推送失败：${String(err.message || err).slice(0, 300)}` }] };
  } finally {
    releaseSyncLock(entry.project.id);
  }
}

// 手动合并冲突：逐行应用用户选择的版本（local/remote/manual），或按 strategy 批量定版
// resolutions: [{ id, choice, manual? }]（id 为冲突记录 id；兼容 table+row_id 定位）
// strategy: 'local' | 'remote' → 全部待合并冲突一次处理（快速处理）
export function resolveMergeConflicts(entry, { resolutions = [], strategy = '' } = {}) {
  if (!entry) return { errors: [{ field: 'project_id', message: '项目库无法打开' }] };
  const pending = entry.db.prepare(
    "SELECT * FROM sync_merge_conflict WHERE project_id = ? AND resolution = '' ORDER BY created_at",
  ).all(entry.project.id);
  if (!pending.length) return { data: { resolved: 0, remaining: 0 } };
  const targets = [];
  if (strategy === 'local' || strategy === 'remote') {
    for (const c of pending) targets.push({ conflict: c, choice: strategy });
  } else {
    if (!Array.isArray(resolutions) || !resolutions.length) {
      return { errors: [{ field: 'resolutions', message: 'resolutions 或 strategy 至少提供一个' }] };
    }
    const byId = new Map(pending.map((c) => [c.id, c]));
    for (const r of resolutions) {
      const choice = r.choice === 'remote' ? 'remote' : r.choice === 'manual' ? 'manual' : 'local';
      const c = (r.id && byId.get(r.id)) || pending.find((x) => x.table_name === r.table && String(x.row_id) === String(r.row_id));
      if (!c) continue;
      targets.push({ conflict: c, choice, manual: r.manual });
    }
    if (!targets.length) {
      return { errors: [{ field: 'resolutions', message: '没有匹配到待合并冲突（可能已解决，请刷新列表）' }] };
    }
  }
  const db = entry.db;
  const resolvedAt = now();
  // 先校验待写入的行：手动版本必须是带主键的对象，否则整批拒绝，避免"标记已解决却没写库"
  const invalid = targets.filter(({ conflict: c, choice, manual }) => {
    const row = choice === 'remote' ? parseJson(c.remote_json, {})
      : choice === 'manual' ? manual
        : parseJson(c.local_json, {});
    return !row || typeof row !== 'object' || !row[tableKey(c.table_name)];
  });
  if (invalid.length) {
    return {
      errors: [{
        field: 'manual',
        message: `以下冲突的行数据缺少主键，无法写入：${invalid.map((x) => `${x.conflict.table_name}:${x.conflict.row_id}`).join('、')}`,
      }],
    };
  }
  db.exec('BEGIN');
  try {
    for (const { conflict: c, choice, manual } of targets) {
      if (!SYNC_TABLES.includes(c.table_name)) continue;
      const local = parseJson(c.local_json, {});
      const remote = parseJson(c.remote_json, {});
      const row = choice === 'remote' ? remote
        : choice === 'manual' ? (manual && typeof manual === 'object' ? manual : null)
          : local;
      const kc = tableKey(c.table_name);
      if (!row || typeof row !== 'object' || !row[kc]) continue;
      // 合并即一次本地修改：刷新 updated_at，避免下一次 LWW 被更旧的远端版本覆盖
      if (Object.prototype.hasOwnProperty.call(row, 'updated_at')) row.updated_at = resolvedAt;
      writeSyncedRow(entry, c.table_name, row);
      db.prepare('UPDATE sync_merge_conflict SET resolution = ?, resolved_at = ? WHERE id = ?')
        .run(choice, resolvedAt, c.id);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    return { errors: [{ field: 'resolve', message: `合并失败：${String(err.message || err).slice(0, 200)}` }] };
  }
  const remaining = countPendingConflicts(entry);
  // 解决后的本地状态作为新的合并基线：下一次同步不会把刚定版的行又判成冲突
  saveState(entry, remaining
    ? { last_status: 'conflict', last_error: `${remaining} 行冲突待手动合并`, last_sync_at: resolvedAt }
    : { last_status: 'ok', last_error: '', last_sync_at: resolvedAt });
  try {
    pRun(entry,
      `INSERT INTO sync_log (id, project_id, provider, status, pushed, pulled, duration_ms, error, started_at, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [`log_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, entry.project.id,
        entry.db.prepare('SELECT provider FROM sync_state WHERE project_id = ?').get(entry.project.id)?.provider || '',
        'resolved', null, null, 0, '', resolvedAt, resolvedAt]);
  } catch { /* 日志写入失败不阻塞合并结果 */ }
  return { data: { resolved: targets.length, remaining } };
}

// 定时同步是否该跑：已配置间隔 + 无未合并冲突 + 距上次尝试已过间隔
// （间隔按 sync_state.updated_at＝上次尝试时间计算，失败/冲突也会刷新，避免每分钟重试）
export function shouldRunScheduled(entry, state, nowMs = Date.now()) {
  const interval = Number(state?.sync_interval_min);
  if (!state?.provider || !Number.isFinite(interval) || interval <= 0) return false;
  if (countPendingConflicts(entry)) return false;
  const lastAttempt = Date.parse(state.updated_at || state.last_sync_at || '') || 0;
  if (lastAttempt && nowMs - lastAttempt < interval * 60 * 1000) return false;
  return true;
}

export async function runScheduledSyncs() {
  let synced = 0;
  for (const entry of listProjectDbs()) {
    try {
      const st = getState(entry);
      if (!shouldRunScheduled(entry, st)) continue;
      const out = await syncProject(entry, {});
      if (!out.errors) synced += 1;
    } catch (err) {
      console.error(`[sync] 定时同步项目「${entry.project.name}」失败:`, err.message);
    }
  }
  return synced;
}

export function startSyncTick({ intervalMs = 60 * 1000 } = {}) {
  if (!intervalMs || intervalMs <= 0) return null;
  let running = false; // 上一轮还没跑完（大快照分片推送可能超过一个 tick）时不叠加新轮次
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const n = await runScheduledSyncs();
      if (n) console.log(`[sync] 定时同步完成 ${n} 个项目`);
    } catch (err) {
      console.error('[sync] 定时同步轮询失败:', err.message);
    } finally {
      running = false;
    }
  }, intervalMs);
  if (timer.unref) timer.unref();
  return timer;
}

// ─── 大快照分片：整份 payload 塞进 sync_blob 单行时，PostgREST / D1 容易撞 statement timeout ───
// 规则：payload ≤ BLOB_CHUNK_BYTES 仍写单行（兼容旧快照）；超过则按行切块，
// 清单行 project_id=<项目> 记 { __chunked, gen, chunks }，分片行 project_id=<项目>::<gen>::c<i>。
// gen 隔离新旧分片：全部分片写完才切清单，中途失败旧快照仍完整可读。
const BLOB_CHUNK_BYTES = 1024 * 1024;
const CHUNK_SEP = '::';

export function splitSnapshot(payload) {
  const chunks = [];
  let cur = {};
  let bytes = 0;
  const flush = () => {
    if (!Object.keys(cur).length) return;
    chunks.push({ meta: payload?.meta || {}, tables: cur });
    cur = {};
    bytes = 0;
  };
  for (const [table, rows] of Object.entries(payload?.tables || {})) {
    for (const row of rows || []) {
      const size = Buffer.byteLength(JSON.stringify(row), 'utf8') + 2;
      if (bytes + size > BLOB_CHUNK_BYTES) flush();
      if (!cur[table]) cur[table] = [];
      cur[table].push(row);
      bytes += size;
    }
  }
  flush();
  return chunks;
}

export function joinSnapshotChunks(chunks) {
  const tables = {};
  for (const c of chunks || []) {
    for (const [table, rows] of Object.entries(c?.tables || {})) {
      if (!tables[table]) tables[table] = [];
      tables[table].push(...rows);
    }
  }
  return { tables };
}

// 只清理清单所指向的上一代 gen 分片：并发推送各自写独立 gen，不会互删对方刚写的分片
async function pruneOldChunkGen(adapter, projectId, oldGen) {
  if (!oldGen) return;
  const prefix = `${projectId}${CHUNK_SEP}${oldGen}${CHUNK_SEP}`;
  const stale = (await adapter.list(prefix)).filter((k) => k.startsWith(prefix));
  if (stale.length) await adapter.del(stale);
}
async function readChunkGen(adapter, projectId) {
  const text = await adapter.get(projectId);
  if (!text) return null;
  try { const parsed = JSON.parse(text); return parsed?.__chunked ? parsed.gen : null; } catch { return null; }
}

// 导出便于单测：分片写入/读回（adapter 只需实现 put/get/list/del）
export async function pushSnapshotBlob(adapter, projectId, payload) {
  const oldGen = await readChunkGen(adapter, projectId);
  const text = JSON.stringify(payload);
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes <= BLOB_CHUNK_BYTES) {
    await adapter.put(projectId, text);
    await pruneOldChunkGen(adapter, projectId, oldGen);
    return countRows(payload?.tables);
  }
  const gen = `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const chunks = splitSnapshot(payload);
  for (let i = 0; i < chunks.length; i++) {
    const key = `${projectId}${CHUNK_SEP}${gen}${CHUNK_SEP}c${i}`;
    await adapter.put(key, JSON.stringify(chunks[i]));
  }
  await adapter.put(projectId, JSON.stringify({ __chunked: true, gen, chunks: chunks.length, meta: payload?.meta || {}, updated_at: now() }));
  await pruneOldChunkGen(adapter, projectId, oldGen);
  return countRows(payload?.tables);
}

export async function pullSnapshotBlob(adapter, projectId) {
  const text = await adapter.get(projectId);
  if (!text) return { tables: {}, pulled: 0 };
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new Error('云端快照不是合法 JSON，可能被截断；请重新推送，或改用「恢复」重建'); }
  if (!parsed.__chunked) return { tables: parsed.tables || {}, pulled: countRows(parsed.tables) };
  const total = Number(parsed.chunks) || 0;
  const chunks = [];
  for (let i = 0; i < total; i++) {
    const part = await adapter.get(`${projectId}${CHUNK_SEP}${parsed.gen}${CHUNK_SEP}c${i}`);
    if (!part) throw new Error(`云端快照分片缺失（${i + 1}/${total}），请重新推送或从云端恢复`);
    chunks.push(JSON.parse(part));
  }
  const merged = joinSnapshotChunks(chunks);
  return { tables: merged.tables, pulled: countRows(merged.tables) };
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
  if (/no such table/i.test(msg)) {
    return 'Turso 远端未找到 sync_blob 表：首次同步会自动建表，若仍报此错请检查 Database URL 是否指向正确的数据库';
  }
  // fetch failed 是 undici 的笼统网络错误，附上底层 cause 码（ECONNRESET/ETIMEDOUT/ENOTFOUND…）便于定位
  const cause = err?.cause ? (err.cause.code || err.cause.message || String(err.cause)) : '';
  return `Turso 同步失败：${msg.slice(0, 200)}${cause ? `（${cause}）` : ''}`;
}
function tursoAdapter(client) {
  return {
    async put(key, payload) {
      await client.execute(`INSERT INTO sync_blob (project_id, payload, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(project_id) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at`,
        [key, payload, now()]);
    },
    async get(key) {
      const row = await client.execute(`SELECT payload FROM sync_blob WHERE project_id = ?`, [key]);
      return row.rows?.length ? row.rows[0][0] : null;
    },
    async list(prefix) {
      const row = await client.execute(`SELECT project_id FROM sync_blob WHERE project_id LIKE ?`, [`${prefix}%`]);
      return (row.rows || []).map((r) => r[0]);
    },
    async del(keys) {
      for (const key of keys) await client.execute(`DELETE FROM sync_blob WHERE project_id = ?`, [key]);
    },
  };
}
registerProvider('turso', {
  capabilities: () => ({ auto: true, incremental: true, protocol: 'libsql-replica' }),
  async push(projectId, payload, config = {}) {
    const { createClient } = await import('@libsql/client');
    const client = createClient({ url: String(config.tursoUrl || ''), authToken: String(config.token || '') });
    try {
      await client.execute(`CREATE TABLE IF NOT EXISTS sync_blob (project_id TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at TEXT NOT NULL)`);
      const pushed = await pushSnapshotBlob(tursoAdapter(client), projectId, payload);
      return { pushed };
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
      // 同步是「先拉后推」：全新库首次 pull 时表还不存在，先建表（与 push 一致），
      // 否则 SELECT sync_blob 直接报 no such table，首次同步永远进不了 push
      await client.execute(`CREATE TABLE IF NOT EXISTS sync_blob (project_id TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at TEXT NOT NULL)`);
      const { tables, pulled } = await pullSnapshotBlob(tursoAdapter(client), projectId);
      return { tables, cursor: '', pulled };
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

function d1Adapter(endpoint, headers) {
  return {
    async put(key, payload) {
      await d1Query(endpoint, headers,
        'INSERT INTO sync_blob (project_id, payload, updated_at) VALUES (?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at',
        [key, payload, now()]);
    },
    async get(key) {
      const result = await d1Query(endpoint, headers, 'SELECT payload FROM sync_blob WHERE project_id = ?', [key]);
      const rows = result?.result?.[0]?.results || [];
      return rows.length ? rows[0].payload : null;
    },
    async list(prefix) {
      const result = await d1Query(endpoint, headers, 'SELECT project_id FROM sync_blob WHERE project_id LIKE ?', [`${prefix}%`]);
      return (result?.result?.[0]?.results || []).map((r) => r.project_id);
    },
    async del(keys) {
      for (const key of keys) {
        await d1Query(endpoint, headers, 'DELETE FROM sync_blob WHERE project_id = ?', [key]);
      }
    },
  };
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
    const pushed = await pushSnapshotBlob(d1Adapter(endpoint, headers), projectId, payload);
    return { pushed };
  },
  async pull(projectId, _cursor, config = {}) {
    const { accountId, databaseId, apiToken } = config;
    if (!accountId || !databaseId || !apiToken) {
      throw new Error('cloudflare provider 需要配置 accountId / databaseId / apiToken');
    }
    const endpoint = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`;
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${apiToken}` };
    // 与 turso 同理：全新 D1 库首次 pull 前先建表，避免 no such table: sync_blob
    await d1Query(endpoint, headers, 'CREATE TABLE IF NOT EXISTS sync_blob (project_id TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at TEXT NOT NULL)');
    const { tables, pulled } = await pullSnapshotBlob(d1Adapter(endpoint, headers), projectId);
    return { tables, cursor: '', pulled };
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
function supabaseAdapter(base, headers) {
  const tableUrl = `${base}/rest/v1/sync_blob`;
  return {
    async put(key, payload) {
      const res = await fetch(tableUrl, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify([{ project_id: key, payload, updated_at: now() }]),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`Supabase 拒绝 push：${res.status} ${text.slice(0, 200)}`);
      }
    },
    async get(key) {
      const res = await fetch(`${tableUrl}?project_id=eq.${encodeURIComponent(key)}&select=payload`, { headers });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`Supabase 拒绝 pull：${res.status} ${text.slice(0, 200)}`);
      }
      const rows = await res.json().catch(() => []);
      return Array.isArray(rows) && rows.length ? rows[0].payload : null;
    },
    async list(prefix) {
      const res = await fetch(`${tableUrl}?project_id=like.${encodeURIComponent(prefix)}*&select=project_id`, { headers });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`Supabase 拒绝查询分片：${res.status} ${text.slice(0, 200)}`);
      }
      const rows = await res.json().catch(() => []);
      return Array.isArray(rows) ? rows.map((r) => r.project_id) : [];
    },
    async del(keys) {
      if (!keys.length) return;
      const list = keys.map((k) => encodeURIComponent(`"${k}"`)).join(',');
      const res = await fetch(`${tableUrl}?project_id=in.(${list})`, { method: 'DELETE', headers });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`Supabase 拒绝清理旧分片：${res.status} ${text.slice(0, 200)}`);
      }
    },
  };
}
registerProvider('supabase', {
  capabilities: () => ({ auto: false, incremental: false, protocol: 'postgrest-snapshot' }),
  async push(projectId, payload, config = {}) {
    const { supabaseUrl, anonKey } = config;
    if (!supabaseUrl || !anonKey) {
      throw new Error('supabase provider 需要配置 supabaseUrl 与 anonKey');
    }
    const base = String(supabaseUrl).replace(/\/+$/, '');
    const headers = { apikey: anonKey, Authorization: `Bearer ${anonKey}` };
    try {
      const pushed = await pushSnapshotBlob(supabaseAdapter(base, headers), projectId, payload);
      return { pushed };
    } catch (err) {
      throw new Error(supabaseFriendlyError(err, config));
    }
  },
  async pull(projectId, _cursor, config = {}) {
    const { supabaseUrl, anonKey } = config;
    if (!supabaseUrl || !anonKey) {
      throw new Error('supabase provider 需要配置 supabaseUrl 与 anonKey');
    }
    const base = String(supabaseUrl).replace(/\/+$/, '');
    const headers = { apikey: anonKey, Authorization: `Bearer ${anonKey}` };
    try {
      const { tables, pulled } = await pullSnapshotBlob(supabaseAdapter(base, headers), projectId);
      return { tables, cursor: '', pulled };
    } catch (err) {
      throw new Error(supabaseFriendlyError(err, config));
    }
  },
});
