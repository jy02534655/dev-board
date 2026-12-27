// routes/library.js — 资料库：文档（doc）/ 验收清单（acceptance）/ 需求台账（requirement）
// 读取走 managers（只读查询），写入走 libraryWrite（回写源 Markdown + 同步刷新派生表）
import { Router } from 'express';
import * as m from '../core/managers.js';
import * as lw from '../core/libraryWrite.js';
import { cleanupStaleLinks } from '../core/closure.js';

const send = (res, r) => {
  if (r.errors) return res.status(r.notFound ? 404 : 400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
};
const handle = (fn) => async (req, res) => {
  try {
    send(res, await fn(req));
  } catch (e) {
    res.status(500).json({ success: false, errors: [{ field: 'server', message: e.message || '服务器内部错误' }] });
  }
};

export const docsRouter = Router();

docsRouter.get('/', (req, res) => {
  const r = m.listDocs({
    projectId: req.query.project_id,
    q: req.query.q,
    category: req.query.category,
    sortBy: req.query.sort_by,
    sortOrder: req.query.sort_order,
    page: req.query.page,
    limit: req.query.limit,
  });
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.list, total: r.total, page: r.page, page_size: r.page_size, total_pages: r.total_pages, has_more: r.has_more, paginated: r.paginated });
});
docsRouter.get('/categories', (req, res) => {
  res.json({ success: true, data: m.getDocCategories(req.query.project_id).data });
});
docsRouter.get('/:id', (req, res) => {
  const r = m.getDoc(req.params.id, req.query.project_id);
  if (r.errors) return res.status(r.ambiguous ? 400 : 404).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
docsRouter.post('/', handle((req) => lw.createDoc(req.body || {})));
docsRouter.put('/:id', handle((req) => lw.updateDoc(req.params.id, req.body || {})));
// 删除：DELETE /api/docs/:id?project_id=xxx
docsRouter.delete('/:id', handle((req) => lw.deleteDoc(req.params.id, {
  project_id: req.query.project_id || req.body?.project_id,
})));

export const acceptanceRouter = Router();

acceptanceRouter.get('/', (req, res) => {
  const r = m.listAcceptance({
    projectId: req.query.project_id,
    q: req.query.q,
    series: req.query.series,
    coverage: req.query.coverage,
    sortBy: req.query.sort_by,
    sortOrder: req.query.sort_order,
    page: req.query.page,
    limit: req.query.limit,
  });
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.list, total: r.total, page: r.page, page_size: r.page_size, total_pages: r.total_pages, has_more: r.has_more, paginated: r.paginated, coverage_counts: r.coverage_counts || {} });
});
acceptanceRouter.get('/series', (req, res) => {
  res.json({ success: true, data: m.getAcceptanceSeries(req.query.project_id).data });
});
// 验收编号缺口：需求写了编号但验收清单没有（必须在 /:key 之前）
acceptanceRouter.get('/gaps', (req, res) => {
  res.json({ success: true, data: m.getAcceptanceGaps({ projectId: req.query.project_id }).data });
});
acceptanceRouter.get('/:key', (req, res) => {
  const r = m.getAcceptance(req.params.key, req.query.project_id);
  if (r.errors) return res.status(r.ambiguous ? 400 : 404).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
// 变更留痕：GET /api/acceptance/:key/changes
acceptanceRouter.get('/:key/changes', (req, res) => {
  const r = m.getChangeLogs({ projectId: req.query.project_id, entity: 'acceptance', entityKey: req.params.key });
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
acceptanceRouter.post('/', handle((req) => lw.createAcceptance(req.body || {})));
acceptanceRouter.put('/:key', handle((req) => lw.updateAcceptance(req.params.key, req.body || {})));
// 删除：DELETE /api/acceptance/:key?project_id=xxx（回写 docs/验收清单.md 并同步派生表）
acceptanceRouter.delete('/:key', handle((req) => lw.deleteAcceptance(req.params.key, {
  project_id: req.query.project_id || req.body?.project_id,
})));

export const requirementsRouter = Router();

requirementsRouter.get('/', (req, res) => {
  const r = m.listRequirements({
    projectId: req.query.project_id,
    q: req.query.q,
    kind: req.query.kind,
    status: req.query.status,
    gap: req.query.gap,
    derived: req.query.derived,
    sort: req.query.sort,
    sortBy: req.query.sort_by,
    sortOrder: req.query.sort_order,
    summary: req.query.summary === '1' || req.query.summary === 'true',
    page: req.query.page,
    limit: req.query.limit,
  });
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.list, total: r.total, page: r.page, page_size: r.page_size, total_pages: r.total_pages, has_more: r.has_more, paginated: r.paginated });
});
// 统计（派生状态 / 缺口 / 失效引用数）：必须在 /:key 之前
requirementsRouter.get('/summary', (req, res) => {
  const r = m.getRequirementSummary({ projectId: req.query.project_id });
  res.json({ success: true, data: r.data });
});
// 批量归档 / 取消归档：POST /api/requirements/batch-archive { project_id, keys: [], archived }
requirementsRouter.post('/batch-archive', (req, res) => {
  const body = req.body || {};
  const r = m.batchArchiveRequirements({
    projectId: body.project_id || req.query.project_id,
    keys: Array.isArray(body.keys) ? body.keys : [],
    archived: body.archived !== false,
  });
  res.json({ success: true, data: r.data });
});
// 清理需求台账里指向已不存在计划/Bug 的编号：POST /api/requirements/cleanup-links
requirementsRouter.post('/cleanup-links', handle((req) => cleanupStaleLinks({
  projectId: req.body?.project_id || req.query.project_id,
})));
requirementsRouter.get('/:key', (req, res) => {
  const r = m.getRequirement(req.params.key, req.query.project_id);
  if (r.errors) return res.status(r.ambiguous ? 400 : 404).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
// 变更留痕：GET /api/requirements/:key/changes
requirementsRouter.get('/:key/changes', (req, res) => {
  const r = m.getChangeLogs({ projectId: req.query.project_id, entity: 'requirement', entityKey: req.params.key });
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
requirementsRouter.post('/', handle((req) => lw.createRequirement(req.body || {})));
requirementsRouter.put('/:key', handle((req) => lw.updateRequirement(req.params.key, req.body || {})));
// 归档 / 取消归档：POST /api/requirements/:key/archive { archived: true|false }
requirementsRouter.post('/:key/archive', handle((req) => m.setRequirementArchived(req.params.key, req.body?.archived !== false, req.query.project_id)));
// 人工核验：POST /api/requirements/:key/check
requirementsRouter.post('/:key/check', handle((req) => m.verifyRequirement(req.params.key, req.query.project_id)));
// AI 意见落库：POST /api/requirements/:key/ai-opinion { opinion }
requirementsRouter.post('/:key/ai-opinion', handle((req) => m.setRequirementAiOpinion(req.params.key, req.body?.opinion, req.query.project_id)));
// 删除：DELETE /api/requirements/:key
requirementsRouter.delete('/:key', handle((req) => m.deleteRequirement(req.params.key, req.query.project_id)));

// 手工改过源 Markdown 后，可主动触发一次全量同步
export const librarySyncRouter = Router();
librarySyncRouter.post('/sync', handle((req) => lw.syncLibrary({
  projectId: req.body?.project_id || req.query.project_id,
})));
