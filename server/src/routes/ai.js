// routes/ai.js — AI 辅助录入：自由文本 → 结构化字段（只提取，不落库；落库仍走 managers 校验层）
import { Router } from 'express';
import { extractBug, extractRequirement, extractPlan, aiConfigured } from '../core/ai.js';

const router = Router();

// GET /api/ai/status — 前端判断 AI 是否可用
router.get('/status', (_req, res) => {
  res.json({ success: true, data: { configured: aiConfigured() } });
});

// POST /api/ai/extract — { entity: 'bug'|'requirement', project_id, text }
router.post('/extract', async (req, res) => {
  const { entity, project_id, text } = req.body || {};
  if (!entity || !['bug', 'requirement', 'plan'].includes(entity)) {
    return res.status(400).json({ success: false, errors: [{ field: 'entity', message: 'entity 只能是 bug / requirement / plan' }] });
  }
  if (!text || !String(text).trim()) {
    return res.status(400).json({ success: false, errors: [{ field: 'text', message: 'text 不能为空' }] });
  }
  try {
    const r = entity === 'bug'
      ? await extractBug({ projectId: project_id, text })
      : entity === 'plan'
        ? await extractPlan({ projectId: project_id, text })
        : await extractRequirement({ projectId: project_id, text });
    if (!r.ok) return res.status(502).json({ success: false, errors: [{ field: 'ai', message: r.message }] });
    res.json({ success: true, data: r.data });
  } catch (e) {
    res.status(500).json({ success: false, errors: [{ field: 'ai', message: e?.message || 'AI 调用失败' }] });
  }
});

export default router;
