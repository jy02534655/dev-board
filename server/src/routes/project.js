// routes/project.js — 项目登记（注册库）；项目业务数据在各项目目录 .dev-board/ 下
import { Router } from 'express';
import * as m from '../core/managers.js';
import { initProjectConstraints, syncConstraintsToRegisteredProjects, getConstraintsStatus, readCustomConstraints, writeCustomConstraints } from '../core/constraints.js';
import { validateCustomConstraints } from '../core/validation.js';

const router = Router();

router.get('/', (req, res) => {
  const r = m.listProjects({
    sortBy: req.query.sort_by,
    sortOrder: req.query.sort_order,
    page: req.query.page,
    limit: req.query.limit,
  });
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.list, total: r.total, page: r.page, page_size: r.page_size, total_pages: r.total_pages, has_more: r.has_more, paginated: r.paginated });
});
// 约束托管块状态盘点：权威版本 + 各项目 AGENTS.md 托管块版本对照（只读，不写盘；约束管理模块用）
// 注意：必须注册在 GET /:id 之前，否则单段路径会被 /:id 吞掉
router.get('/constraints-status', (_req, res) => {
  const r = getConstraintsStatus();
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

router.get('/:id', (req, res) => {
  const r = m.getProject(req.params.id);
  if (r.errors) return res.status(404).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

// 项目自定义约束读取（独立托管块 dev-board:custom-constraints，不与通用块混同）
router.get('/:id/custom-constraints', (req, res) => {
  const p = m.getProject(req.params.id);
  if (p.errors) return res.status(404).json({ success: false, errors: p.errors });
  const r = readCustomConstraints(p.data.path);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

// 项目自定义约束保存（写入独立托管块；经 validateCustomConstraints 校验）
router.put('/:id/custom-constraints', (req, res) => {
  const p = m.getProject(req.params.id);
  if (p.errors) return res.status(404).json({ success: false, errors: p.errors });
  const errs = validateCustomConstraints(req.body || {});
  if (errs.length) return res.status(400).json({ success: false, errors: errs });
  const r = writeCustomConstraints(p.data.path, req.body?.content);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
router.post('/', (req, res) => {
  const r = m.createProject(req.body || {});
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
router.put('/:id', (req, res) => {
  const r = m.updateProject(req.params.id, req.body || {});
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
router.delete('/:id', (req, res) => {
  const r = m.deleteProject(req.params.id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
// 手动触发约束初始化（项目已注册但 AGENTS.md 缺约束章节时使用）
router.post('/:id/init-constraints', (req, res) => {
  const project = m.getProject(req.params.id);
  if (project.errors) return res.status(404).json({ success: false, errors: project.errors });
  const r = initProjectConstraints(project.data.path);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

// 把最新通用约束同步到已登记项目（不传 project_ids 则同步全部适用项目；dry_run 只预览）
router.post('/sync-constraints', (req, res) => {
  const r = syncConstraintsToRegisteredProjects({
    projectIds: req.body?.project_ids,
    dryRun: req.body?.dry_run === true,
  });
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

export default router;
