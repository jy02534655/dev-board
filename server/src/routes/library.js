// routes/library.js — 资料库：文档（doc）/ 验收清单（acceptance）/ 需求台账（requirement），只读
import { Router } from 'express';
import * as m from '../core/managers.js';

export const docsRouter = Router();

docsRouter.get('/', (req, res) => {
  const r = m.listDocs({
    projectId: req.query.project_id,
    q: req.query.q,
    category: req.query.category,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.json({ success: true, data: r.list, total: r.total });
});
docsRouter.get('/categories', (req, res) => {
  res.json({ success: true, data: m.getDocCategories(req.query.project_id).data });
});
docsRouter.get('/:id', (req, res) => {
  const r = m.getDoc(req.params.id, req.query.project_id);
  if (r.errors) return res.status(404).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

export const acceptanceRouter = Router();

acceptanceRouter.get('/', (req, res) => {
  const r = m.listAcceptance({
    projectId: req.query.project_id,
    q: req.query.q,
    series: req.query.series,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.json({ success: true, data: r.list, total: r.total });
});
acceptanceRouter.get('/series', (req, res) => {
  res.json({ success: true, data: m.getAcceptanceSeries(req.query.project_id).data });
});
acceptanceRouter.get('/:key', (req, res) => {
  const r = m.getAcceptance(req.params.key, req.query.project_id);
  if (r.errors) return res.status(404).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

export const requirementsRouter = Router();

requirementsRouter.get('/', (req, res) => {
  const r = m.listRequirements({
    projectId: req.query.project_id,
    q: req.query.q,
    kind: req.query.kind,
    status: req.query.status,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.json({ success: true, data: r.list, total: r.total });
});
requirementsRouter.get('/:key', (req, res) => {
  const r = m.getRequirement(req.params.key, req.query.project_id);
  if (r.errors) return res.status(404).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
