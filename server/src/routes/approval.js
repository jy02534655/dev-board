// routes/approval.js — MCP 高风险写操作人工确认队列（列表 / 批准 / 拒绝）
import { Router } from 'express';
import * as m from '../core/managers.js';

const router = Router();

router.get('/', (req, res) => {
  const r = m.listApprovals(req.query.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.list });
});

// 批准 / 拒绝：POST /api/approvals/:id/decide { approved: true|false }
router.post('/:id/decide', (req, res) => {
  const approved = req.body?.approved === true;
  const r = m.decideApproval(req.params.id, approved, req.body?.project_id || req.query.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

export default router;
