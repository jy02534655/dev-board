// routes/testcase.js — 测试用例 CRUD（挂在用例组下）
import { Router } from 'express';
import * as m from '../core/managers.js';

const router = Router();

router.get('/', (req, res) => {
  const r = m.listTestCases({
    projectId: req.query.project_id,
    groupId: req.query.group_id,
    q: req.query.q,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.json({ success: true, data: r.list, total: r.total, page: r.page, page_size: r.page_size, total_pages: r.total_pages, has_more: r.has_more, paginated: r.paginated });
});
router.get('/:id', (req, res) => {
  const r = m.getTestCase(req.params.id, req.query.project_id || req.body?.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
router.post('/', (req, res) => {
  const r = m.createTestCase(req.body || {});
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
router.put('/:id', (req, res) => {
  const r = m.updateTestCase(req.params.id, req.body || {});
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
router.delete('/:id', (req, res) => {
  const r = m.deleteTestCase(req.params.id, req.query.project_id || req.body?.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

export default router;
