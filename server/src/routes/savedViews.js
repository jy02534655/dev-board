// routes/savedViews.js — 列表页保存的筛选视图（按项目 + 页面）
import { Router } from 'express';
import { listSavedViews, createSavedView, deleteSavedView } from '../core/savedViews.js';

const router = Router();

// GET /api/saved-views?project_id=&page=
router.get('/', (req, res) => {
  const r = listSavedViews({ projectId: req.query.project_id, page: req.query.page });
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

// POST /api/saved-views { project_id, page, name, query }
router.post('/', (req, res) => {
  const r = createSavedView(req.body || {});
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

// DELETE /api/saved-views/:id?project_id=
router.delete('/:id', (req, res) => {
  const r = deleteSavedView(req.params.id, req.query.project_id || req.body?.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

export default router;
