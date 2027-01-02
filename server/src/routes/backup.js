// routes/backup.js — 项目库备份与恢复：手动快照 / 快照列表 / 文件恢复 / JSON 导出 / JSON 导入
import { Router } from 'express';
import express from 'express';
import * as b from '../core/backup.js';
import { exportProjectZip, importProjectZip } from '../core/projectZip.js';
import { getProjectDb, regGet } from '../core/db.js';

const router = Router();

function resolveProjectPath(projectId) {
  if (!projectId) return { errors: [{ field: 'project_id', message: 'project_id 为必填项' }] };
  const p = regGet('SELECT * FROM project WHERE id = ?', [projectId]);
  if (!p) return { errors: [{ field: 'project_id', message: '项目不存在' }] };
  return { path: p.path };
}

// 手动生成一次快照：POST /api/backup  body {project_id}
router.post('/backup', (req, res) => {
  const r = resolveProjectPath(req.body?.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  const entry = getProjectDb(req.body.project_id);
  if (!entry) return res.status(400).json({ success: false, errors: [{ field: 'project_id', message: '项目库无法打开' }] });
  const bk = b.backupConfig();
  try {
    const snap = b.snapshotDb(entry, { keep: bk.keep });
    res.json({ success: true, data: { project_id: req.body.project_id, ...snap } });
  } catch (err) {
    res.status(500).json({ success: false, errors: [{ field: 'snapshot', message: `快照失败：${err.message}` }] });
  }
});

// 快照列表：GET /api/backups?project_id=
router.get('/backups', (req, res) => {
  const r = resolveProjectPath(req.query.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: b.listBackups(r.path) });
});

// 从快照文件恢复：POST /api/backups/restore  body {project_id, filename, confirm}
router.post('/backups/restore', (req, res) => {
  const r = resolveProjectPath(req.body?.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  if (req.body?.confirm !== true) {
    return res.status(400).json({ success: false, errors: [{ field: 'confirm', message: '恢复会覆盖当前项目库，需 confirm=true 确认' }] });
  }
  const rr = b.restoreBackup(req.body.project_id, req.body?.filename);
  if (rr.errors) return res.status(400).json({ success: false, errors: rr.errors });
  res.json({ success: true, data: rr.data });
});

// 导出 JSON：GET /api/export?project_id=（不含附件二进制）
router.get('/export', (req, res) => {
  const r = resolveProjectPath(req.query.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  const out = b.exportProjectData(req.query.project_id);
  if (out.errors) return res.status(400).json({ success: false, errors: out.errors });
  res.setHeader('Content-Disposition', `attachment; filename="dev-board-export-${req.query.project_id}.json"`);
  res.json({ success: true, data: out.data });
});

// 导入 JSON：POST /api/import  body {project_id, data, confirm}
router.post('/import', (req, res) => {
  const r = resolveProjectPath(req.body?.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  const out = b.importProjectData(req.body.project_id, req.body?.data, { confirm: req.body?.confirm === true });
  if (out.errors) return res.status(400).json({ success: false, errors: out.errors });
  res.json({ success: true, data: out.data });
});

// 导出项目数据包（zip：数据表 + 附件）：GET /api/export/zip?project_id=
router.get('/export/zip', (req, res) => {
  const r = resolveProjectPath(req.query.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  const out = exportProjectZip(req.query.project_id);
  if (out.errors) return res.status(400).json({ success: false, errors: out.errors });
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(out.data.filename)}`);
  res.setHeader('Content-Length', String(out.data.buffer.length));
  res.send(out.data.buffer);
});

// 导入项目数据包（zip）：POST /api/import/zip?project_id=&confirm=true，body 为 zip 二进制
// 换机恢复：新机器上先用目标路径建一个项目，再把旧机器导出的 zip 导入即可（全量替换目标项目数据）
router.post('/import/zip', express.raw({ type: '*/*', limit: '200mb' }), (req, res) => {
  const projectId = String(req.query.project_id || '');
  if (!projectId) return res.status(400).json({ success: false, errors: [{ field: 'project_id', message: 'project_id 为必填项' }] });
  const r = resolveProjectPath(projectId);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  const body = Buffer.isBuffer(req.body) ? req.body : null;
  const out = importProjectZip(projectId, body, { confirm: String(req.query.confirm) === 'true' });
  if (out.errors) return res.status(400).json({ success: false, errors: out.errors });
  res.json({ success: true, data: out.data });
});

export default router;
