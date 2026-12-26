// routes/ai.js — AI 辅助录入 + AI 意见 + 多模型配置
import { Router } from 'express';
import { extractBug, extractRequirement, extractPlan, generateOpinion, generatePlanDraft, generateUpdateDraft, aiConfigured, askChat, askChatStream } from '../core/ai.js';
import * as cfg from '../core/aiConfig.js';
import * as m from '../core/managers.js';

const router = Router();

// GET /api/ai/status — 前端判断 AI 是否可用 + 当前模型摘要
router.get('/status', (_req, res) => {
  const active = cfg.getActiveModel();
  res.json({
    success: true,
    data: {
      configured: aiConfigured(),
      active: active?.id || null,
      activeName: active?.name || null,
      model: active?.model || null,
    },
  });
});

// GET /api/ai/config — 列出模型（api_key 已脱敏）
router.get('/config', (_req, res) => {
  res.json({ success: true, data: { active: cfg.loadConfig().active, models: cfg.listModels() } });
});

// POST /api/ai/config — 保存模型配置（api_key 为 '***' 或空表示保留原值）
router.post('/config', (req, res) => {
  const body = req.body || {};
  if (!Array.isArray(body.models)) return res.status(400).json({ success: false, errors: [{ field: 'models', message: 'models 必须是数组' }] });
  const models = body.models.map((mm) => {
    const existing = cfg.loadConfig().models.find((x) => x.id === mm.id);
    return {
      ...mm,
      id: mm.id || `m${Date.now()}`,
      name: String(mm.name || mm.id || '模型').slice(0, 64),
      base_url: String(mm.base_url || '').trim().replace(/\/+$/, ''),
      api_key: mm.api_key === '***' || mm.api_key === undefined ? (existing?.api_key || '') : String(mm.api_key || '').trim(),
      model: String(mm.model || '').trim(),
      provider: mm.provider === 'anthropic' ? 'anthropic' : 'openai',
    };
  });
  const next = cfg.saveConfig({ active: body.active, models });
  res.json({ success: true, data: { active: next.active, models: cfg.listModels() } });
});

// POST /api/ai/config/active — 切换当前模型
router.post('/config/active', (req, res) => {
  const r = cfg.setActive(req.body?.id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

// POST /api/ai/extract — { entity, project_id, text, history? }
router.post('/extract', async (req, res) => {
  const { entity, project_id, text, history, record_id } = req.body || {};
  if (!entity || !['bug', 'requirement', 'plan'].includes(entity)) {
    return res.status(400).json({ success: false, errors: [{ field: 'entity', message: 'entity 只能是 bug / requirement / plan' }] });
  }
  if (!text || !String(text).trim()) {
    return res.status(400).json({ success: false, errors: [{ field: 'text', message: 'text 不能为空' }] });
  }
  try {
    const r = entity === 'bug'
      ? await extractBug({ projectId: project_id, text, history, recordId: record_id || null })
      : entity === 'plan'
        ? await extractPlan({ projectId: project_id, text, history, recordId: record_id || null })
        : await extractRequirement({ projectId: project_id, text, history, recordId: record_id || null });
    if (!r.ok) return res.status(502).json({ success: false, errors: [{ field: 'ai', message: r.message }] });
    res.json({ success: true, data: r.data, reasoning: r.reasoning || null });
  } catch (e) {
    res.status(500).json({ success: false, errors: [{ field: 'ai', message: e?.message || 'AI 调用失败' }] });
  }
});

// POST /api/ai/opinion — { entity, id, project_id, instruction }
router.post('/opinion', async (req, res) => {
  const { entity, id, project_id, instruction } = req.body || {};
  if (!entity || !['bug', 'plan', 'requirement'].includes(entity)) {
    return res.status(400).json({ success: false, errors: [{ field: 'entity', message: 'entity 只能是 bug / plan / requirement' }] });
  }
  if (!id) return res.status(400).json({ success: false, errors: [{ field: 'id', message: 'id 必填' }] });
  let record;
  try {
    if (entity === 'bug') record = m.getBug(id, project_id)?.data;
    else if (entity === 'plan') record = m.getPlan(id, project_id)?.data;
    else record = m.getRequirement(id, project_id)?.data;
  } catch { record = null; }
  if (!record) return res.status(404).json({ success: false, errors: [{ field: 'id', message: '记录不存在' }] });
  try {
    const r = await generateOpinion({ entity, record, instruction: String(instruction || '') });
    if (!r.ok) return res.status(502).json({ success: false, errors: [{ field: 'ai', message: r.message }] });
    res.json({ success: true, data: { opinion: r.data?.opinion || '' } });
  } catch (e) {
    res.status(500).json({ success: false, errors: [{ field: 'ai', message: e?.message || 'AI 调用失败' }] });
  }
});

// POST /api/ai/plan-draft — { project_id, bug_id, instruction } → AI 基于 Bug 生成计划草稿
router.post('/plan-draft', async (req, res) => {
  const { project_id, bug_id, instruction } = req.body || {};
  if (!bug_id) return res.status(400).json({ success: false, errors: [{ field: 'bug_id', message: 'bug_id 必填' }] });
  const record = m.getBug(bug_id, project_id)?.data;
  if (!record) return res.status(404).json({ success: false, errors: [{ field: 'bug_id', message: 'Bug 不存在' }] });
  try {
    const r = await generatePlanDraft({ record, instruction: String(instruction || '') });
    if (!r.ok) return res.status(502).json({ success: false, errors: [{ field: 'ai', message: r.message }] });
    res.json({ success: true, data: r.data });
  } catch (e) {
    res.status(500).json({ success: false, errors: [{ field: 'ai', message: e?.message || 'AI 调用失败' }] });
  }
});

// POST /api/ai/update-draft — { entity, id, project_id, instruction, history? } → AI 基于当前记录 + 用户意图生成更新字段
router.post('/update-draft', async (req, res) => {
  const { entity, id, project_id, instruction, history } = req.body || {};
  if (!entity || !['bug', 'plan', 'requirement'].includes(entity)) {
    return res.status(400).json({ success: false, errors: [{ field: 'entity', message: 'entity 只能是 bug / plan / requirement' }] });
  }
  if (!id) return res.status(400).json({ success: false, errors: [{ field: 'id', message: 'id 必填' }] });
  let record;
  try {
    if (entity === 'bug') record = m.getBug(id, project_id)?.data;
    else if (entity === 'plan') record = m.getPlan(id, project_id)?.data;
    else record = m.getRequirement(id, project_id)?.data;
  } catch { record = null; }
  if (!record) return res.status(404).json({ success: false, errors: [{ field: 'id', message: '记录不存在' }] });
  try {
    const r = await generateUpdateDraft({ entity, record, instruction: String(instruction || ''), history });
    if (!r.ok) return res.status(502).json({ success: false, errors: [{ field: 'ai', message: r.message }] });
    res.json({ success: true, data: r.data, reasoning: r.reasoning || null });
  } catch (e) {
    res.status(500).json({ success: false, errors: [{ field: 'ai', message: e?.message || 'AI 调用失败' }] });
  }
});

// POST /api/ai/chat — 统一 AI 入口：自由对话（支持 history + project_id 上下文注入）
router.post('/chat', async (req, res) => {
  const { messages, project_id, history } = req.body || {};
  if (!Array.isArray(messages) || !messages.length) {
    return res.status(400).json({ success: false, errors: [{ field: 'messages', message: 'messages 必须是非空数组' }] });
  }
  const text = messages[messages.length - 1]?.content || '';
  if (!String(text).trim()) {
    return res.status(400).json({ success: false, errors: [{ field: 'messages', message: '最后一条消息不能为空' }] });
  }
  try {
    const r = await askChat({ projectId: project_id, text, history: Array.isArray(history) ? history : [] });
    if (!r.ok) return res.status(502).json({ success: false, errors: [{ field: 'ai', message: r.message }] });
    res.json({ success: true, data: { reply: r.data?.reply || '', reasoning: r.reasoning || null } });
  } catch (e) {
    res.status(500).json({ success: false, errors: [{ field: 'ai', message: e?.message || 'AI 调用失败' }] });
  }
});

// POST /api/ai/key/rotate — 密钥轮换：{ model_id, new_key } → 更新 api_key + 记录轮换历史（脱敏）
router.post('/key/rotate', (req, res) => {
  const { model_id, new_key } = req.body || {};
  if (!model_id) return res.status(400).json({ success: false, errors: [{ field: 'model_id', message: 'model_id 必填' }] });
  const r = cfg.rotateKey(model_id, new_key);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

// GET /api/ai/key/rotation — 读取密钥轮换历史（脱敏，不含明文）
router.get('/key/rotation', (_req, res) => {
  res.json({ success: true, data: cfg.getRotationLog() });
});

// POST /api/ai/chat/stream — 流式对话（SSE），逐块返回文本
router.post('/chat/stream', async (req, res) => {
  const { messages, project_id, history, record_id, entity } = req.body || {};
  if (!Array.isArray(messages) || !messages.length) {
    return res.status(400).json({ success: false, errors: [{ field: 'messages', message: 'messages 必须是非空数组' }] });
  }
  const text = messages[messages.length - 1]?.content || '';
  if (!String(text).trim()) {
    return res.status(400).json({ success: false, errors: [{ field: 'messages', message: '最后一条消息不能为空' }] });
  }
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (res.flushHeaders) res.flushHeaders();
  try {
    for await (const chunk of askChatStream({ projectId: project_id, text, history: Array.isArray(history) ? history : [], recordId: record_id || null, entity })) {
      if (chunk.error) { res.write(`data: ${JSON.stringify({ type: 'error', message: chunk.error })}\n\n`); continue; }
      if (chunk.text) res.write(`data: ${JSON.stringify({ type: 'delta', text: chunk.text })}\n\n`);
    }
    res.write(`data: ${JSON.stringify({ type: 'done' })}\n\n`);
  } catch (e) {
    res.write(`data: ${JSON.stringify({ type: 'error', message: e?.message || 'AI 流式调用失败' })}\n\n`);
  } finally { res.end(); }
});

export default router;
