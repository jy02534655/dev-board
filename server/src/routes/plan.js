// routes/plan.js
import { Router } from 'express';
import * as m from '../core/managers.js';
import { linkPlanRequirements, unlinkPlanFromRequirements } from '../core/closure.js';
import { batchSavePlans } from '../core/batch.js';

const router = Router();

router.get('/', (req, res) => {
  const r = m.listPlans({
    projectId: req.query.project_id,
    q: req.query.q,
    category: req.query.category,
    status: req.query.status,
    priority: req.query.priority,
    gap: req.query.gap,
    summary: req.query.summary === '1' || req.query.summary === 'true',
    sortBy: req.query.sort_by,
    sortOrder: req.query.sort_order,
    page: req.query.page,
    limit: req.query.limit,
  });
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.list, total: r.total, page: r.page, page_size: r.page_size, total_pages: r.total_pages, has_more: r.has_more, paginated: r.paginated });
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
  if (r.errors) return res.status(r.ambiguous ? 400 : 404).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
// 变更留痕（状态流转等）：GET /api/plans/:id/changes
router.get('/:id/changes', (req, res) => {
  const r = m.getChangeLogs({ projectId: req.query.project_id, entity: 'plan', entityKey: req.params.id });
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
// 批量保存计划（带 id 更新 / 不带 id 创建，逐条独立成败）：POST /api/plans/batch { project_id, items: [] }
router.post('/batch', async (req, res) => {
  const body = req.body || {};
  const r = await batchSavePlans({ projectId: body.project_id || req.query.project_id, items: body.items });
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
router.post('/', async (req, res) => {
  const body = req.body || {};
  const r = m.createPlan(body);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  try {
    if (Array.isArray(body.requirement_ids) && body.requirement_ids.length) {
      const linked = await linkPlanRequirements({
        planId: r.data.id,
        requirementIds: body.requirement_ids,
        projectId: r.data.project_id,
      });
      if (linked.errors) {
        m.deletePlan(r.data.id, r.data.project_id);
        return res.status(400).json({ success: false, errors: linked.errors });
      }
    }
  } catch (e) {
    m.deletePlan(r.data.id, r.data.project_id);
    return res.status(400).json({ success: false, errors: [{ field: 'requirement_ids', message: `关联需求写回失败：${e.message || e}` }] });
  }
  const full = m.getPlan(r.data.id, r.data.project_id);
  res.json({ success: true, data: full.data || r.data });
});
router.put('/:id', (req, res) => {
  const r = m.updatePlan(req.params.id, req.body || {});
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
// 计划 ↔ 需求互链：PUT /api/plans/:id/requirements { project_id, requirement_ids: [] }
router.put('/:id/requirements', async (req, res) => {
  const body = req.body || {};
  const projectId = body.project_id || req.query.project_id;
  const plan = m.getPlan(req.params.id, projectId);
  if (plan.errors) return res.status(404).json({ success: false, errors: plan.errors });
  try {
    const r = await linkPlanRequirements({
      planId: req.params.id,
      requirementIds: Array.isArray(body.requirement_ids) ? body.requirement_ids : [],
      projectId,
    });
    if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
    const full = m.getPlan(req.params.id, projectId);
    res.json({ success: true, data: full.data });
  } catch (e) {
    res.status(500).json({ success: false, errors: [{ field: 'server', message: e.message || '互链写回失败' }] });
  }
});
// 计划人工验证：POST /api/plans/:id/verify { result: 'passed'|'failed', note?, project_id? }
router.post('/:id/verify', (req, res) => {
  const r = m.createPlanVerification({ ...(req.body || {}), plan_id: req.params.id });
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
router.delete('/:id', async (req, res) => {
  const projectId = req.query.project_id || req.body?.project_id;
  const planId = req.params.id;
  const r = m.deletePlan(planId, projectId);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  // 计划已删除；顺带把需求台账里对它的引用清掉，避免残留编号把闭环状态算错
  let unlink = null;
  try {
    unlink = await unlinkPlanFromRequirements({ planId, projectId });
  } catch (e) {
    unlink = { errors: [{ field: 'requirement_ids', message: e.message || '互链清理失败' }] };
  }
  res.json({ success: true, data: { ...r.data, unlink: unlink?.data || null, unlink_errors: unlink?.errors || null } });
});

export default router;
