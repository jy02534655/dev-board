// routes/events.js — 插件化架构：事件出口（GET /api/events SSE）
// 订阅 change_log，把数据变更事件（entity_type/entity_id/project_id/client_id）实时推给插件/本地桥接
import { Router } from 'express';
import { getProjectDb, listProjectDbs } from '../core/db.js';

const router = Router();

router.get('/', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (res.flushHeaders) res.flushHeaders();

  const projectId = req.query.project ? String(req.query.project) : null;
  const entry = projectId ? getProjectDb(projectId) : null;
  if (projectId && !entry) {
    res.write(`data: ${JSON.stringify({ success: false, message: '项目不存在' })}\n\n`);
    res.end();
    return;
  }
  let cursor = req.query.since && String(req.query.since) ? String(req.query.since) : '';

  const send = (ev) => res.write(`data: ${JSON.stringify(ev)}\n\n`);
  send({ type: 'connected', project_id: projectId || '', cursor });

  const timer = setInterval(() => {
    try {
      let rows = [];
      if (entry) {
        rows = entry.db.prepare('SELECT * FROM change_log WHERE id > ? ORDER BY id LIMIT 50').all(cursor);
      } else {
        for (const e of listProjectDbs()) {
          rows = rows.concat(e.db.prepare('SELECT * FROM change_log WHERE id > ? ORDER BY id LIMIT 50').all(cursor));
        }
        rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      }
      for (const r of rows) {
        send({
          entity_type: r.entity,
          entity_key: r.entity_key,
          entity_id: r.entity_id,
          project_id: r.project_id,
          action: r.action,
          changes: JSON.parse(r.changes || '[]'),
          operator: r.operator,
          created_at: r.created_at,
          id: r.id,
        });
        cursor = r.id;
      }
    } catch { /* 轮询异常忽略，避免断连 */ }
  }, 1000);

  const ping = setInterval(() => res.write(': ping\n\n'), 15000);
  req.on('close', () => {
    clearInterval(timer);
    clearInterval(ping);
  });
});

export default router;
