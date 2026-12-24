// routes/attachment.js — 上传落盘到项目目录 <project>/.dev-board/uploads + 列表 + 下载 + 删除
import { Router } from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import * as m from '../core/managers.js';
import { getProjectDb } from '../core/db.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB
});

const router = Router();

// 上传：multipart 字段 owner_type / owner_id / project_id（project_id 可省略，按 owner 反查）
router.post('/', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, message: '缺少文件' });
  const { owner_type, owner_id } = req.body || {};
  if (!owner_type || !owner_id) {
    return res.status(400).json({ success: false, errors: [{ field: 'owner_type/owner_id', message: 'owner_type 与 owner_id 必填' }] });
  }
  const projectId = req.body.project_id || m.resolveProjectIdForOwner(owner_type, owner_id);
  if (!projectId) {
    return res.status(400).json({ success: false, errors: [{ field: 'project_id', message: '无法定位所属项目' }] });
  }
  const entry = getProjectDb(projectId);
  if (!entry) {
    return res.status(400).json({ success: false, errors: [{ field: 'project_id', message: '项目不存在' }] });
  }

  const originalName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
  const safe = path.basename(originalName).replace(/[\\/:*?"<>|]/g, '_');
  const filename = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${safe}`;
  const filePath = path.join(entry.uploadsDir, filename);
  fs.writeFileSync(filePath, req.file.buffer);

  const r = m.createAttachment({
    projectId,
    ownerType: owner_type,
    ownerId: owner_id,
    filename: originalName,
    path: filePath,
    size: req.file.size,
  });
  if (r.errors) {
    try { fs.unlinkSync(filePath); } catch { /* 忽略 */ }
    return res.status(400).json({ success: false, errors: r.errors });
  }
  res.json({ success: true, data: r.data });
});

router.get('/', (req, res) => {
  res.json({
    success: true,
    data: m.listAttachments({
      projectId: req.query.project_id,
      ownerType: req.query.owner_type,
      ownerId: req.query.owner_id,
    }),
  });
});

// 内联预览（<img src> 用；不触发下载）
router.get('/:id/file', (req, res) => {
  const r = m.getAttachment(req.params.id, req.query.project_id);
  if (r.errors) return res.status(404).json({ success: false, message: '附件不存在' });
  const att = r.data;
  if (!fs.existsSync(att.path)) return res.status(404).json({ success: false, message: '附件文件已丢失' });
  res.sendFile(att.path);
});

router.get('/:id/download', (req, res) => {
  const r = m.getAttachment(req.params.id, req.query.project_id);
  if (r.errors) return res.status(404).json({ success: false, message: '附件不存在' });
  const att = r.data;
  if (!fs.existsSync(att.path)) return res.status(404).json({ success: false, message: '附件文件已丢失' });
  res.download(att.path, att.filename);
});

router.delete('/:id', (req, res) => {
  const r = m.deleteAttachment(req.params.id, req.query.project_id || req.body?.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

export default router;
