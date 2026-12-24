// routes/testrun.js — 测试记录：列表 + 一键执行（spawn subprocess）+ 人工验证记录
import { Router } from 'express';
import * as m from '../core/managers.js';

const router = Router();

router.get('/', (req, res) => {
  const r = m.listTestRuns({
    projectId: req.query.project_id,
    scriptId: req.query.script_id,
    bugId: req.query.bug_id,
    planId: req.query.plan_id,
    kind: req.query.kind,
    status: req.query.status,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.json({ success: true, data: r.list, total: r.total });
});
// 手动/人工验证记录：{ bug_id, result: 'passed'|'failed', note?, target_status?, plan_id?, project_id? }
router.post('/manual', (req, res) => {
  const r = m.createManualVerification(req.body || {});
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
router.get('/:id', (req, res) => {
  const r = m.getTestRun(req.params.id, req.query.project_id);
  if (r.errors) return res.status(404).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
// 一键执行脚本：异步 spawn，立即返回 run 记录（status=running）；body 可传临时 params / bug_id / plan_id
router.post('/run/:scriptId', (req, res) => {
  const r = m.runScript(req.params.scriptId, req.body || {});
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

export default router;
