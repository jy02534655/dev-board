// routes/testrun.js — 测试记录：列表 + 一键执行（spawn subprocess）+ 人工验证记录 + SSE/对比/重放/触发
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
    sessionId: req.query.session_id,
    includeOutput: req.query.include_output === '1' || req.query.include_output === 'true',
    sortBy: req.query.sort_by,
    sortOrder: req.query.sort_order,
    page: req.query.page,
    limit: req.query.limit,
  });
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.list, total: r.total, page: r.page, page_size: r.page_size, total_pages: r.total_pages, has_more: r.has_more, paginated: r.paginated });
});
// 手动/人工验证记录：{ bug_id, result: 'passed'|'failed', note?, target_status?, plan_id?, project_id? }
router.post('/manual', (req, res) => {
  const r = m.createManualVerification(req.body || {});
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
// 一键清空测试记录：POST /api/test-runs/clear  body { project_id }
// 存在 running/queued/retrying 记录时拒绝（400），避免删掉运行中的记录
router.post('/clear', (req, res) => {
  const r = m.clearTestRuns(req.body?.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
// 清理旧测试记录（保留策略）：POST /api/test-runs/prune  body { project_id?, keep_per_script?, keep_days?, dry_run? }
router.post('/prune', (req, res) => {
  const b = req.body || {};
  const r = m.pruneTestRuns({
    projectId: b.project_id, keepPerScript: b.keep_per_script, keepDays: b.keep_days, dryRun: b.dry_run === true,
  });
  res.json({ success: true, data: r.data });
});
// 不稳定（flaky）统计：GET /api/test-runs/flaky?project_id=&limit=
router.get('/flaky', (req, res) => {
  const r = m.getFlakyStats({ projectId: req.query.project_id, limit: req.query.limit });
  res.json({ success: true, data: r.data });
});
router.get('/:id', (req, res) => {
  const r = m.getTestRun(req.params.id, req.query.project_id, req.query.include_output === '1' || req.query.include_output === 'true');
  if (r.errors) return res.status(r.ambiguous ? 400 : 404).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});
// 一键执行脚本：异步 spawn，立即返回 run 记录（status=running）；body 可传临时 params / bug_id / plan_id
router.post('/run/:scriptId', (req, res) => {
  // 审计字段只能由服务端内部路径（webhook/schedule/replay）设置，外部调用强制按 manual 记录
  const body = { ...(req.body || {}) };
  delete body.trigger_source;
  delete body.trigger_actor;
  const r = m.runScript(req.params.scriptId, body);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

// SSE 实时日志：GET /api/test-runs/:id/stream
router.get('/:id/stream', (req, res) => {
  const r = m.getTestRun(req.params.id, req.query.project_id);
  if (r.errors) return res.status(r.ambiguous ? 400 : 404).json({ success: false, errors: r.errors });
  const run = r.data;
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();
  const send = (event, data) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const parseSummary = (s) => (typeof s === 'string' ? (() => { try { return JSON.parse(s); } catch { return {}; } })() : (s || {}));
  // meta：当前状态（不含 output）
  send('meta', { run: { id: run.id, status: run.status, attempt: run.attempt, exit_code: run.exit_code }, cursor: 0 });
  // 终态记录：直接回放 end（缓冲不在内存，重启后以 DB 尾部为准）
  if (!['running', 'queued', 'retrying'].includes(run.status)) {
    send('end', { summary: parseSummary(run.summary), output_tail: String(run.output || '').slice(-4096), log_url: `/api/test-runs/${run.id}/log` });
    return res.end();
  }
  // 运行中：轮询状态 + 增量日志（每 800ms，终态发 end）；日志按字节游标增量读
  let cursor = 0;
  const pushLogs = () => {
    try {
      const logRes = m.getExecutionLogChunk(run.id, { fromByte: cursor }, req.query.project_id);
      if (!logRes.errors && logRes.data?.text) send('log', { stream: 'stdout', text: logRes.data.text, seq: cursor });
      if (!logRes.errors && Number.isFinite(logRes.data?.nextByte)) cursor = logRes.data.nextByte;
    } catch { /* 日志读取失败不阻塞状态推送 */ }
  };
  const timer = setInterval(() => {
    const rr = m.getTestRun(run.id, req.query.project_id);
    const cur = rr?.data;
    if (!cur) { clearInterval(timer); return send('end', { summary: {}, output_tail: '', log_url: '' }) || res.end(); }
    pushLogs();
    if (!['running', 'queued', 'retrying'].includes(cur.status)) {
      clearInterval(timer);
      pushLogs();
      send('end', { summary: parseSummary(cur.summary), output_tail: String(cur.output || '').slice(-4096), log_url: `/api/test-runs/${cur.id}/log` });
      res.end();
    } else {
      send('status', { status: cur.status, attempt: cur.attempt, exit_code: cur.exit_code ?? null });
    }
  }, 800);
  // 心跳
  const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch { clearInterval(ping); clearInterval(timer); } }, 15000);
  req.on('close', () => { clearInterval(timer); clearInterval(ping); });
});

// 日志文件全文：GET /api/test-runs/:id/log
router.get('/:id/log', (req, res) => {
  const r = m.getExecutionLogs(req.params.id, { tail: 100000 }, req.query.project_id);
  if (r.errors) return res.status(r.ambiguous ? 400 : 404).json({ success: false, errors: r.errors });
  res.set('Content-Type', 'text/plain; charset=utf-8');
  res.set('X-Content-Type-Options', 'nosniff');
  res.send(r.data.text);
});

// 历史对比：GET /api/test-runs/:id/compare?base=last_success|prev|<runId>
router.get('/:id/compare', (req, res) => {
  const r = m.compareRuns(req.params.id, { base: req.query.base || 'prev' }, req.query.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

// 重放：POST /api/test-runs/:id/replay  body { confirm?: boolean }
router.post('/:id/replay', (req, res) => {
  const r = m.replayRun(req.params.id, { confirm: req.body?.confirm === true, params: req.body?.params }, req.query.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

// 入站触发（P3）：POST /api/test-runs/trigger/:scriptId  body { token, idempotency_key }
router.post('/trigger/:scriptId', (req, res) => {
  const r = m.triggerRun(req.params.scriptId, { token: req.body?.token, idempotencyKey: req.body?.idempotency_key });
  if (r.errors) {
    const f = r.errors[0]?.field;
    const status = f === 'token' ? 401 : f === 'rate_limit' ? 429 : f === 'gate' ? 403 : 400;
    return res.status(status).json({ success: false, errors: r.errors });
  }
  res.json({ success: true, data: r.data });
});

router.post('/trigger-tokens', (req, res) => {
  const r = m.registerTriggerToken(req.body?.project_id, { ttlDays: req.body?.ttl_days });
  if (r?.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: { token: r } });
});

router.post('/trigger-tokens/revoke', (req, res) => {
  const r = m.revokeTriggerToken(req.body?.token, req.body?.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

export default router;
