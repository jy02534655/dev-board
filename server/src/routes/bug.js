// routes/bug.js
import { Router } from 'express';
import * as m from '../core/managers.js';
import { batchSaveBugs } from '../core/batch.js';

const router = Router();

router.get('/', (req, res) => {
  const r = m.listBugs({
    projectId: req.query.project_id,
    planId: req.query.plan_id,
    q: req.query.q,
    category: req.query.category,
    status: req.query.status,
    severity: req.query.severity,
    focus: req.query.focus,
    archived: req.query.archived,
    summary: req.query.summary === '1' || req.query.summary === 'true',
    sortBy: req.query.sort_by,
    sortOrder: req.query.sort_order,
    page: req.query.page,
    limit: req.query.limit,
  });
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.list, total: r.total, page: r.page, page_size: r.page_size, total_pages: r.total_pages, has_more: r.has_more, paginated: r.paginated });
});
// 分类（type）清单；必须放在 /:id 之前
router.get('/categories', (req, res) => {
  res.json({ success: true, data: m.getBugCategories({ projectId: req.query.project_id }) });
});
// 按状态统计（供状态 tab 标签计数；必须放在 /:id 之前）
router.get('/status-counts', (req, res) => {
  const r = m.getBugStatusCounts({
    projectId: req.query.project_id,
    planId: req.query.plan_id,
    q: req.query.q,
    category: req.query.category,
    severity: req.query.severity,
    focus: req.query.focus,
  });
  res.json({ success: true, data: r });
});
router.get('/:id', (req, res) => {
  const r = m.getBug(req.params.id, req.query.project_id);
  if (r.errors) return res.status(r.ambiguous ? 400 : 404).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
// 变更留痕（状态流转等）：GET /api/bugs/:id/changes
router.get('/:id/changes', (req, res) => {
  const r = m.getChangeLogs({ projectId: req.query.project_id, entity: 'bug', entityKey: req.params.id });
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
// 人工验证：POST /api/bugs/:id/verify { result: 'passed'|'failed', note?, target_status?, plan_id?, client_request_id? }
router.post('/:id/verify', (req, res) => {
  const body = { ...(req.body || {}), bug_id: req.params.id };
  if (!body.project_id && req.query.project_id) body.project_id = req.query.project_id;
  const r = m.createManualVerification(body);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
// 批量保存 Bug（带 id 更新 / 不带 id 创建，逐条独立成败）：POST /api/bugs/batch { project_id, items: [] }
router.post('/batch', (req, res) => {
  const body = req.body || {};
  const r = batchSaveBugs({ projectId: body.project_id || req.query.project_id, items: body.items });
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
router.post('/', (req, res) => {
  const r = m.createBug(req.body || {});
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
router.put('/:id', (req, res) => {
  const r = m.updateBug(req.params.id, req.body || {});
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
router.delete('/:id', (req, res) => {
  const r = m.deleteBug(req.params.id, req.query.project_id || req.body?.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
// 归档 / 取消归档：POST /api/bugs/:id/archive { archived: true|false }
router.post('/:id/archive', (req, res) => {
  const archived = req.body?.archived !== false; // 默认 true
  const r = m.setBugArchived(req.params.id, archived, req.query.project_id || req.body?.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
// 人工核验：POST /api/bugs/:id/check
router.post('/:id/check', (req, res) => {
  const r = m.verifyBug(req.params.id, req.query.project_id || req.body?.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
// AI 意见落库：POST /api/bugs/:id/ai-opinion { opinion }
router.post('/:id/ai-opinion', (req, res) => {
  const r = m.setBugAiOpinion(req.params.id, req.body?.opinion, req.query.project_id || req.body?.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

export default router;
