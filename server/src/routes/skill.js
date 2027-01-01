// routes/skill.js — Skill 管理（仅项目级）：列表 / 安装 / 更新 / 删除 / 元数据 / 文件 / 日志 / SSE 进度
import { Router } from 'express';
import * as skills from '../core/skills.js';
import { getInstallLog, clearInstallLog } from '../core/skillDownload.js';

const router = Router();

const send = (res, r) => {
  if (r.errors) {
    return res.status(r.notFound ? 404 : 400).json({ success: false, errors: r.errors, message: r.errors[0]?.message });
  }
  res.json({ success: true, data: r.data });
};

// ─── 固定路径（必须注册在 /:id 之前）───
// 列表：GET /api/skills?project_id=xxx（只返回该项目已安装 + 磁盘扫描的 Skill）
router.get('/', (req, res) => send(res, skills.listProjectSkills(req.query.project_id)));

router.get('/install-log', (_req, res) => send(res, getInstallLog()));
router.delete('/install-log', (_req, res) => send(res, clearInstallLog()));
router.post('/discover', (req, res) => send(res, skills.discoverSkills({
  projectId: req.body?.projectId ?? req.body?.project_id ?? req.query.project_id,
})));

// ─── 安装 / 更新（异步：先拿 streamId，再连 SSE 拿进度；sync=true 时同步返回结果）───
router.post('/install', async (req, res) => {
  const body = { ...(req.body || {}) };
  if (body.sync === true) {
    const r = await skills.installSkill(body, { onProgress: () => {}, onLog: () => {} });
    return send(res, r);
  }
  const streamId = skills.createPendingInstall(body);
  res.json({ success: true, data: { streamId } });
});

router.post('/update', async (req, res) => {
  const body = { ...(req.body || {}) };
  if (!body.skillId && req.body?.id) body.skillId = req.body.id;
  if (body.sync === true) {
    const r = await skills.updateSkill(body, { onProgress: () => {}, onLog: () => {} });
    return send(res, r);
  }
  const streamId = skills.createPendingInstall(body);
  res.json({ success: true, data: { streamId } });
});

// SSE 安装进度：GET /api/skills/install/sse/:streamId
router.get('/install/sse/:streamId', async (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  let clientConnected = true;
  const sendSSE = (event, data) => {
    if (!clientConnected) return;
    try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch { /* 连接已断 */ }
  };
  req.on('close', () => { clientConnected = false; });
  const onProgress = (p) => sendSSE('progress', p);
  const onLog = (l) => sendSSE('log', { level: l.level || 'INFO', message: l.message });
  try {
    const result = await skills.consumePendingInstall(req.params.streamId, onProgress, onLog);
    if (result.errors) {
      const message = result.errors[0]?.message || '安装失败';
      onLog({ level: 'ERROR', message });
      sendSSE('error', { success: false, message, errorCode: result.errors[0]?.field });
    } else {
      sendSSE('complete', { success: true, data: result.data });
    }
  } catch (err) {
    onLog({ level: 'ERROR', message: err.message });
    sendSSE('error', { success: false, message: err.message });
  } finally {
    try { res.end(); } catch { /* ignore */ }
  }
});

// ─── 单个 Skill 操作 ───
router.get('/:id', (req, res) => {
  const entry = skills.findSkill(req.params.id);
  if (!entry) return res.status(404).json({ success: false, errors: [{ field: 'id', message: 'Skill 不存在' }] });
  res.json({ success: true, data: entry });
});
router.delete('/:id', (req, res) => send(res, skills.removeSkill(req.params.id)));
router.put('/:id/meta', (req, res) => send(res, skills.updateSkillMeta(req.params.id, req.body || {})));
router.put('/:id/sort', (req, res) => send(res, skills.updateSkillSortOrder(
  req.params.id,
  req.body?.sortOrder !== undefined ? req.body.sortOrder : req.body?.sort_order,
)));

// 文件浏览与编辑
router.get('/:id/files', (req, res) => send(res, skills.getSkillFiles(req.params.id)));
router.get('/:id/file', (req, res) => send(res, skills.readSkillFile(req.params.id, req.query.path)));
router.put('/:id/file', (req, res) => send(res, skills.saveSkillFile(req.params.id, req.body?.path, req.body?.content)));
router.delete('/:id/file', (req, res) => send(res, skills.removeSkillFile(req.params.id, req.query.path ?? req.body?.path)));
router.get('/:id/readme', (req, res) => send(res, skills.getSkillReadme(req.params.id)));
router.put('/:id/readme', (req, res) => send(res, skills.saveSkillReadme(req.params.id, req.body?.content)));

export default router;
