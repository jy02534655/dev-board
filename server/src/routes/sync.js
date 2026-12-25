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
  res.json({ success: true, data: row ? { ...row, config } : { provider: '', config, cursor: '', last_sync_at: null, last_status: '', last_error: '', sync_interval_min: null } });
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
