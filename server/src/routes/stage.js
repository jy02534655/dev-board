// routes/stage.js — 项目阶段 CRUD + 项目进度报表
import { Router } from 'express';
import * as m from '../core/managers.js';

const router = Router();

router.get('/', (req, res) => {
  const r = m.listStages({
    projectId: req.query.project_id,
    q: req.query.q,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.json({ success: true, data: r.list, total: r.total, page: r.page, page_size: r.page_size, total_pages: r.total_pages, has_more: r.has_more, paginated: r.paginated });
});

router.get('/progress', (req, res) => {
  const r = m.getProjectProgressReport(req.query.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

// 进度报告导出（Markdown）：GET /api/stages/progress/report?project_id=
router.get('/progress/report', (req, res) => {
  const r = m.exportProgressReportMarkdown(req.query.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
router.get('/:id', (req, res) => {
  const r = m.getStage(req.params.id, req.query.project_id || req.body?.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

router.post('/', (req, res) => {
  const r = m.createStage(req.body || {});
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

router.put('/:id', (req, res) => {
  const r = m.updateStage(req.params.id, req.body || {});
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

router.delete('/:id', (req, res) => {
  const r = m.deleteStage(req.params.id, req.query.project_id || req.body?.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

export default router;