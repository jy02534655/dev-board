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

// 目录浏览（供项目路径选择器等场景）：只读列出子目录，不返回文件内容，单次最多 500 条
const BROWSE_MAX = 500;

router.get('/drives', (_req, res) => {
  const drives = [];
  for (let c = 65; c <= 90; c++) {
    const drive = String.fromCharCode(c) + ':\\';
    try {
      if (fs.existsSync(drive) && fs.statSync(drive).isDirectory()) drives.push(drive);
    } catch { /* 忽略无权限或不可访问的盘符 */ }
  }
  res.json({ success: true, data: drives });
});

router.get('/browse', (req, res) => {
  const dir = String(req.query.path || '');
  if (!dir) return res.status(400).json({ success: false, message: 'path 必填' });
  let abs;
  try { abs = path.resolve(dir); } catch { return res.status(400).json({ success: false, message: '路径非法' }); }
  let st;
  try { st = fs.statSync(abs); } catch { return res.status(404).json({ success: false, message: '目录不存在或无法访问' }); }
  if (!st.isDirectory()) return res.status(400).json({ success: false, message: '不是目录' });
  let entries;
  try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return res.status(403).json({ success: false, message: '无法读取目录（权限不足）' }); }
  const dirs = entries
    .filter((e) => e.isDirectory())
    .map((e) => ({ name: e.name, path: path.join(abs, e.name), isDirectory: true }))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
  res.json({ success: true, data: dirs.slice(0, BROWSE_MAX) });
});

export default router;
