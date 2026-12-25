// routes/attachment.js — 上传落盘到项目目录 <project>/.dev-board/uploads + 列表 + 下载 + 删除
import { Router } from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import * as m from '../core/managers.js';
import { getProjectDb } from '../core/db.js';

// 扩展名白名单：拒绝 html/htm/svg/xhtml/js/mjs 等可渲染脚本类型，避免附件在 API 源触发存储型 XSS（P0-2）
const ALLOWED_EXT = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp',
  '.txt', '.md', '.log', '.json', '.csv',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.zip', '.7z', '.rar', '.tar', '.gz',
]);
const INLINE_IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp']);
const SECURE_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; sandbox",
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_EXT.has(ext)) {
      const err = new Error(`不允许上传该类型文件（${ext || '无扩展名'}），仅支持图片/文档/压缩包`);
      err.status = 400;
      return cb(err);
    }
    cb(null, true);
  },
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
  const r = m.listAttachments({
    projectId: req.query.project_id,
    ownerType: req.query.owner_type,
    ownerId: req.query.owner_id,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.json({
    success: true,
    data: r.list,
    total: r.total,
    page: r.page,
    page_size: r.page_size,
    total_pages: r.total_pages,
    has_more: r.has_more,
    paginated: r.paginated,
  });
});

// 内联预览（<img src> 用；仅安全图片内联，其余强制下载；附 nosniff + CSP 隔离）
router.get('/:id/file', (req, res) => {
  const r = m.getAttachment(req.params.id, req.query.project_id);
  if (r.errors) return res.status(404).json({ success: false, message: '附件不存在' });
  const att = r.data;
  if (!fs.existsSync(att.path)) return res.status(404).json({ success: false, message: '附件文件已丢失' });
  res.set(SECURE_HEADERS);
  const ext = path.extname(att.path).toLowerCase();
  if (!INLINE_IMAGE_EXT.has(ext)) res.set('Content-Disposition', 'attachment');
  res.sendFile(att.path);
});

router.get('/:id/download', (req, res) => {
  const r = m.getAttachment(req.params.id, req.query.project_id);
  if (r.errors) return res.status(404).json({ success: false, message: '附件不存在' });
  const att = r.data;
  if (!fs.existsSync(att.path)) return res.status(404).json({ success: false, message: '附件文件已丢失' });
  res.set(SECURE_HEADERS);
  res.download(att.path, att.filename);
});

router.delete('/:id', (req, res) => {
  const r = m.deleteAttachment(req.params.id, req.query.project_id || req.body?.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

export default router;
