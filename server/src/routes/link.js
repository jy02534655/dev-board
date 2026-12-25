// routes/link.js
import { Router } from 'express';
import * as m from '../core/managers.js';

const router = Router();

router.get('/', (req, res) => {
  const r = m.listLinks({
    projectId: req.query.project_id,
    scriptId: req.query.script_id,
    sourceType: req.query.source_type,
    sourceId: req.query.source_id,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.json({ success: true, data: r.list, total: r.total, page: r.page, page_size: r.page_size, total_pages: r.total_pages, has_more: r.has_more, paginated: r.paginated });
});
router.post('/', (req, res) => {
  const r = m.createLink(req.body || {});
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
router.delete('/:id', (req, res) => {
  const r = m.deleteLink(req.params.id, req.query.project_id || req.body?.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

export default router;
