// routes/files.js — 只读预览项目内文件（当前限图片），供 Bug 卡片缩略图与快速预览
import { Router } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { getProjectDb } from '../core/db.js';

const router = Router();
// 不含 svg：SVG 可内嵌脚本，作为图片内联预览会构成存储型 XSS（P0-2）
const IMAGE_FILE_RE = /\.(png|jpe?g|gif|webp|bmp)$/i;

router.get('/raw', (req, res) => {
  const projectId = String(req.query.project_id || '');
  const rel = String(req.query.path || '');
  if (!projectId || !rel) return res.status(400).json({ success: false, message: 'project_id 与 path 必填' });
  const entry = getProjectDb(projectId);
  if (!entry) return res.status(400).json({ success: false, message: '项目不存在' });
  const root = path.resolve(entry.project.path);
  const abs = path.resolve(root, rel);
  if (abs !== root && !abs.startsWith(root + path.sep)) return res.status(403).json({ success: false, message: '路径越界' });
  if (!IMAGE_FILE_RE.test(abs)) return res.status(400).json({ success: false, message: '仅支持图片预览' });
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return res.status(404).json({ success: false, message: '文件不存在' });
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Content-Security-Policy', "default-src 'none'; sandbox");
  res.sendFile(abs);
});

export default router;
