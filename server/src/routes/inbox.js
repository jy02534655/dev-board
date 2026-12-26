// routes/inbox.js — 收件箱（插件化架构 B）：对话产生待处理消息，agent 通过 MCP 拉取
import { Router } from 'express';
import * as m from '../core/managers.js';

const router = Router();

router.get('/', (req, res) => {
  const projectId = req.query.project ? String(req.query.project) : null;
  if (!projectId) return res.status(400).json({ success: false, errors: [{ field: 'project', message: '缺少 project 参数' }] });
  const status = req.query.status === 'all' ? '' : (req.query.status || 'pending');
  const r = m.listInbox({ project_id: projectId, status });
  if (r.errors) return res.status(404).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

router.post('/', (req, res) => {
  const { project_id, entity, entity_id, title, content } = req.body || {};
  if (!project_id || !entity) return res.status(400).json({ success: false, errors: [{ field: 'project_id', message: 'project_id 与 entity 必填' }] });
  const r = m.createInboxMessage({ project_id, entity, entity_id, title, content });
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

// POST /api/inbox/claim — 认领（agent/桌面驱动开始处理）
router.post('/claim', (req, res) => {
  const { id, claimed_by } = req.body || {};
  if (!id) return res.status(400).json({ success: false, errors: [{ field: 'id', message: 'id 必填' }] });
  const r = m.claimInbox(id, claimed_by || 'agent');
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

// POST /api/inbox/reply — 回写结果（处理完成）
router.post('/reply', (req, res) => {
  const { id, result } = req.body || {};
  if (!id) return res.status(400).json({ success: false, errors: [{ field: 'id', message: 'id 必填' }] });
  const r = m.replyInbox(id, result);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

export default router;
