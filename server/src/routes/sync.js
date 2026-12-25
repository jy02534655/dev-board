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
  const rawInterval = req.body?.sync_interval_min;
  let syncIntervalMin = null;
  if (rawInterval !== undefined && rawInterval !== null && rawInterval !== '') {
    const n = Number(rawInterval);
    if (!Number.isInteger(n) || n < 1 || n > 4320) {
      return res.status(400).json({ success: false, errors: [{ field: 'sync_interval_min', message: 'sync_interval_min 须为 1-4320 的整数（分钟）' }] });
    }
    syncIntervalMin = n;
  }
  const cur = entry.db.prepare('SELECT * FROM sync_state WHERE project_id = ?').get(entry.project.id) || {};
  entry.db.prepare(
    `INSERT INTO sync_state (project_id, provider, config, cursor, last_sync_at, last_status, last_error, sync_interval_min, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(project_id) DO UPDATE SET provider=excluded.provider, config=excluded.config, sync_interval_min=excluded.sync_interval_min, updated_at=excluded.updated_at`,
  ).run(entry.project.id, req.body.provider, JSON.stringify(config), cur.cursor || '', cur.last_sync_at || null, 'configured', '', syncIntervalMin, new Date().toISOString());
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

export default router;
