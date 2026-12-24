// routes/plan.js
import { Router } from 'express';
import * as m from '../core/managers.js';

const router = Router();

router.get('/', (req, res) => {
  const r = m.listPlans({
    projectId: req.query.project_id,
    q: req.query.q,
    category: req.query.category,
    status: req.query.status,
    priority: req.query.priority,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.json({ success: true, data: r.list, total: r.total });
});
// 分类清单（供筛选下拉；必须放在 /:id 之前）
router.get('/categories', (req, res) => {
  res.json({ success: true, data: m.getPlanCategories({ projectId: req.query.project_id }) });
});
// 按状态统计（供状态 tab 标签计数；必须放在 /:id 之前）
router.get('/status-counts', (req, res) => {
  const r = m.getPlanStatusCounts({
    projectId: req.query.project_id,
    q: req.query.q,
    category: req.query.category,
    priority: req.query.priority,
  });
  res.json({ success: true, data: r });
});
router.get('/:id', (req, res) => {
  const r = m.getPlan(req.params.id, req.query.project_id);
  if (r.errors) return res.status(404).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
router.post('/', (req, res) => {
  const r = m.createPlan(req.body || {});
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
router.put('/:id', (req, res) => {
  const r = m.updatePlan(req.params.id, req.body || {});
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
router.delete('/:id', (req, res) => {
  const r = m.deletePlan(req.params.id, req.query.project_id || req.body?.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

export default router;
