// routes/summary.js — 插件化架构：摘要接口（GET /api/summary + POST refresh/read）
// 规则汇总（未处理 Bug/待审需求/最近测试结果），默认不调 AI；回填 project_summary 带未读/已处理状态
import { Router } from 'express';
import * as agg from '../core/aggregator.js';

const router = Router();

const requireProject = (src, key = 'project_id') => {
  const v = src?.[key] || src?.project || null;
  return v ? String(v) : null;
};

router.get('/', (req, res) => {
  const projectId = req.query.project ? String(req.query.project) : null;
  if (!projectId) return res.status(400).json({ success: false, errors: [{ field: 'project', message: '缺少 project 参数' }] });
  const r = agg.getStoredSummary(projectId);
  if (r.errors) return res.status(404).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

router.post('/refresh', (req, res) => {
  const projectId = requireProject(req.body || {}, 'project_id') || (req.query.project ? String(req.query.project) : null);
  if (!projectId) return res.status(400).json({ success: false, errors: [{ field: 'project_id', message: '缺少 project_id' }] });
  const c = agg.computeSummary(projectId);
  if (c.errors) return res.status(404).json({ success: false, errors: c.errors });
  agg.saveSummary(projectId, c.data);
  res.json({ success: true, data: { summary: c.data, project_id: projectId, unread: true } });
});

router.post('/read', (req, res) => {
  const projectId = requireProject(req.body || {}, 'project_id') || (req.query.project ? String(req.query.project) : null);
  if (!projectId) return res.status(400).json({ success: false, errors: [{ field: 'project_id', message: '缺少 project_id' }] });
  const r = agg.markRead(projectId);
  if (r.errors) return res.status(404).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

export default router;
