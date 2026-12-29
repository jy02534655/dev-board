// routes/sync.js — 云端同步：配置 / 状态 / 一键同步 / Provider 清单
import { Router } from 'express';
import * as sync from '../core/sync.js';
import { getProjectDb, regGet } from '../core/db.js';

const router = Router();

function resolveProject(projectId) {
  if (!projectId) return { errors: [{ field: 'project_id', message: 'project_id 为必填项' }] };
  const p = regGet('SELECT * FROM project WHERE id = ?', [projectId]);
  if (!p) return { errors: [{ field: 'project_id', message: '项目不存在' }] };
  return { path: p.path };
}

// Provider 清单与能力
router.get('/providers', (_req, res) => {
  res.json({ success: true, data: sync.listProviders().map((name) => ({ name, capabilities: sync.getProvider(name)?.capabilities?.() || {} })) });
});

// 同步状态
router.get('/state', (req, res) => {
  const r = resolveProject(req.query.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  const entry = getProjectDb(req.query.project_id);
  if (!entry) return res.status(400).json({ success: false, errors: [{ field: 'project_id', message: '项目库无法打开' }] });
  const row = entry.db.prepare('SELECT provider, config, cursor, last_sync_at, last_status, last_error, sync_interval_min, updated_at FROM sync_state WHERE project_id = ?').get(entry.project.id);
  // token 脱敏后再返回前端（密钥只存本地 .dev-board/，不回显明文）
  let config = row?.config || '{}';
  try {
    const cfg = JSON.parse(config);
    if (cfg && typeof cfg === 'object') {
      if (cfg.token) cfg.token = '***';
      if (cfg.apiToken) cfg.apiToken = '***';
      if (cfg.anonKey) cfg.anonKey = '***';
    }
    config = JSON.stringify(cfg);
  } catch { /* 坏 JSON 原样返回 */ }
  const pendingConflicts = sync.countPendingConflicts(entry);
  res.json({
    success: true,
    data: row
      ? { ...row, config, pending_conflicts: pendingConflicts }
      : { provider: '', config, cursor: '', last_sync_at: null, last_status: '', last_error: '', sync_interval_min: null, pending_conflicts: pendingConflicts },
  });
});

// 保存同步配置（token 等密钥存本地 .dev-board/，该目录已 gitignored）
router.put('/config', (req, res) => {
  const r = resolveProject(req.body?.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  if (!sync.getProvider(req.body?.provider)) {
    return res.status(400).json({ success: false, errors: [{ field: 'provider', message: `未知 provider（可用：${sync.listProviders().join(' / ')}）` }] });
  }
  const entry = getProjectDb(req.body.project_id);
  if (!entry) return res.status(400).json({ success: false, errors: [{ field: 'project_id', message: '项目库无法打开' }] });
  const config = req.body?.config && typeof req.body.config === 'object' ? req.body.config : {};
  // token/apiToken 留空表示"不修改已保存密钥"——从旧 config 中保留，避免覆盖丢失
  const cur = entry.db.prepare('SELECT * FROM sync_state WHERE project_id = ?').get(entry.project.id) || {};
  let oldConfig = {};
  try { oldConfig = JSON.parse(cur.config || '{}'); } catch { /* 坏 JSON 忽略 */ }
  const mergedConfig = { ...oldConfig, ...config };
  // 新 config 未显式传入 token/apiToken 时，保留旧值（前端脱敏后留空 = 不修改）
  if (!('token' in config) && oldConfig.token) mergedConfig.token = oldConfig.token;
  if (!('apiToken' in config) && oldConfig.apiToken) mergedConfig.apiToken = oldConfig.apiToken;
  if (!('anonKey' in config) && oldConfig.anonKey) mergedConfig.anonKey = oldConfig.anonKey;
  const rawInterval = req.body?.sync_interval_min;
  let syncIntervalMin = null;
  if (rawInterval !== undefined && rawInterval !== null && rawInterval !== '') {
    const n = Number(rawInterval);
    if (!Number.isInteger(n) || n < 1 || n > 4320) {
      return res.status(400).json({ success: false, errors: [{ field: 'sync_interval_min', message: 'sync_interval_min 须为 1-4320 的整数（分钟）' }] });
    }
    syncIntervalMin = n;
  }
  entry.db.prepare(
    `INSERT INTO sync_state (project_id, provider, config, cursor, last_sync_at, last_status, last_error, sync_interval_min, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(project_id) DO UPDATE SET provider=excluded.provider, config=excluded.config, sync_interval_min=excluded.sync_interval_min, updated_at=excluded.updated_at`,
  ).run(entry.project.id, req.body.provider, JSON.stringify(mergedConfig), cur.cursor || '', cur.last_sync_at || null, 'configured', '', syncIntervalMin, new Date().toISOString());
  res.json({ success: true, data: { provider: req.body.provider, sync_interval_min: syncIntervalMin } });
});

// 一键同步：POST /api/sync  body {project_id, provider?}
router.post('/', async (req, res) => {
  const r = resolveProject(req.body?.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  const entry = getProjectDb(req.body.project_id);
  if (!entry) return res.status(400).json({ success: false, errors: [{ field: 'project_id', message: '项目库无法打开' }] });
  const out = await sync.syncProject(entry, { providerName: req.body?.provider });
  if (out.errors) return res.status(400).json({ success: false, errors: out.errors });
  res.json({ success: true, data: out.data });
});

// 流式同步进度：POST /api/sync/stream  body {project_id, provider?}  → SSE 分阶段进度
router.post('/stream', async (req, res) => {
  const r = resolveProject(req.body?.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  const entry = getProjectDb(req.body.project_id);
  if (!entry) return res.status(400).json({ success: false, errors: [{ field: 'project_id', message: '项目库无法打开' }] });
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();
  const send = (event, data) => { try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch { /* ignore */ } };
  const finished = new Promise((resolve) => {
    sync.syncProject(entry, {
      providerName: req.body?.provider,
      onProgress: (p) => send('progress', p),
    }).then((out) => {
      if (out.errors) send('error', { message: out.errors.map((e) => e.message).join('；') });
      else send('done', out.data);
      resolve();
    }).catch((err) => { send('error', { message: String(err?.message || err) }); resolve(); });
  });
  req.on('close', () => { /* 客户端断开：sync 仍会跑完，结果丢弃 */ });
  await finished;
  try { res.end(); } catch { /* ignore */ }
});

// 待手动合并的冲突：GET /api/sync/conflicts?project_id=&status=pending|resolved|all
router.get('/conflicts', (req, res) => {
  const r = resolveProject(req.query.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  const entry = getProjectDb(req.query.project_id);
  if (!entry) return res.status(400).json({ success: false, errors: [{ field: 'project_id', message: '项目库无法打开' }] });
  const status = String(req.query.status || 'pending');
  // 资料库派生表（requirement/acceptance/doc）已不参与同步，历史冲突行不再展示
  const synced = `table_name IN (${sync.SYNC_TABLES.map(() => '?').join(',')})`;
  const where = status === 'all' ? `project_id = ? AND ${synced}`
    : status === 'resolved' ? `project_id = ? AND resolution <> '' AND ${synced}`
      : `project_id = ? AND resolution = '' AND ${synced}`;
  const rows = entry.db.prepare(
    `SELECT id, table_name, row_id, local_json, remote_json, resolution, resolved_at, created_at FROM sync_merge_conflict WHERE ${where} ORDER BY created_at DESC`,
  ).all(entry.project.id, ...sync.SYNC_TABLES);
  const data = rows.map((x) => ({
    id: x.id, table: x.table_name, row_id: x.row_id,
    local: JSON.parse(x.local_json || '{}'),
    remote: JSON.parse(x.remote_json || '{}'),
    resolution: x.resolution, resolved_at: x.resolved_at, created_at: x.created_at,
  }));
  res.json({ success: true, data });
});

// 手动合并冲突：POST /api/sync/resolve
//   body {project_id, resolutions:[{id, choice:'local'|'remote'|'manual', manual?}]} 逐条合并
//   body {project_id, strategy:'local'|'remote'} 快速处理（全部以本地/远程为准）
router.post('/resolve', (req, res) => {
  const r = resolveProject(req.body?.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  const entry = getProjectDb(req.body.project_id);
  if (!entry) return res.status(400).json({ success: false, errors: [{ field: 'project_id', message: '项目库无法打开' }] });
  const out = sync.resolveMergeConflicts(entry, { resolutions: req.body?.resolutions || [], strategy: req.body?.strategy || '' });
  if (out.errors) return res.status(400).json({ success: false, errors: out.errors });
  res.json({ success: true, data: out.data });
});

// 以本地覆盖云端：POST /api/sync/push  body {project_id, provider?, confirm}
// 不拉取、不合并，直接推本地全量快照（本地大改/清理后重建云端基线用），需 confirm=true
router.post('/push', async (req, res) => {
  const r = resolveProject(req.body?.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  if (req.body?.confirm !== true) {
    return res.status(400).json({ success: false, errors: [{ field: 'confirm', message: '覆盖推送需 confirm=true 确认（云端快照将被本地全量覆盖）' }] });
  }
  const entry = getProjectDb(req.body.project_id);
  if (!entry) return res.status(400).json({ success: false, errors: [{ field: 'project_id', message: '项目库无法打开' }] });
  const out = await sync.pushLocalToCloud(entry, { providerName: req.body?.provider });
  if (out.errors) return res.status(400).json({ success: false, errors: out.errors });
  res.json({ success: true, data: out.data });
});

// 恢复：POST /api/sync/restore  body {project_id, provider?, confirm}
// 从云端拉取快照后全量覆盖本地（不经过 LWW 合并），需 confirm=true 才执行
router.post('/restore', async (req, res) => {
  const r = resolveProject(req.body?.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  if (req.body?.confirm !== true) {
    return res.status(400).json({ success: false, errors: [{ field: 'confirm', message: '恢复操作需 confirm=true 确认（本地数据将被云端快照全量覆盖）' }] });
  }
  const entry = getProjectDb(req.body.project_id);
  if (!entry) return res.status(400).json({ success: false, errors: [{ field: 'project_id', message: '项目库无法打开' }] });
  const out = await sync.restoreFromCloud(entry, { providerName: req.body?.provider });
  if (out.errors) return res.status(400).json({ success: false, errors: out.errors });
  res.json({ success: true, data: out.data });
});

// 同步记录列表（分页，时间倒序）：GET /api/sync/log?project_id=&page=&limit=
router.get('/log', (req, res) => {
  const r = resolveProject(req.query.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  const entry = getProjectDb(req.query.project_id);
  if (!entry) return res.status(400).json({ success: false, errors: [{ field: 'project_id', message: '项目库无法打开' }] });
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
  const total = entry.db.prepare('SELECT COUNT(*) c FROM sync_log WHERE project_id = ?').get(entry.project.id).c;
  const rows = entry.db.prepare(
    'SELECT id, provider, status, pushed, pulled, duration_ms, error, started_at, finished_at FROM sync_log WHERE project_id = ? ORDER BY started_at DESC, id DESC LIMIT ? OFFSET ?',
  ).all(entry.project.id, limit, (page - 1) * limit);
  res.json({ success: true, data: rows, total, page, page_size: limit, total_pages: Math.ceil(total / limit) || 0, has_more: page * limit < total });
});

// 清除同步记录：DELETE /api/sync/log?project_id=
router.delete('/log', (req, res) => {
  const r = resolveProject(req.query.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  const entry = getProjectDb(req.query.project_id);
  if (!entry) return res.status(400).json({ success: false, errors: [{ field: 'project_id', message: '项目库无法打开' }] });
  const info = entry.db.prepare('DELETE FROM sync_log WHERE project_id = ?').run(entry.project.id);
  res.json({ success: true, data: { deleted: info.changes } });
});

export default router;
