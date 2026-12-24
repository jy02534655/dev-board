// routes/template.js — 录入模板端点：AI 先取模板再填，杜绝自由发挥
import { Router } from 'express';
import { getTemplate } from '../core/schemas.js';

const router = Router();

router.get('/:entity', (req, res) => {
  const tpl = getTemplate(req.params.entity);
  if (!tpl) return res.status(404).json({ success: false, errors: [{ field: 'entity', message: `未知实体：${req.params.entity}，可选 project/plan/bug/script/link/doc/acceptance/requirement` }] });
  res.json({ success: true, data: tpl });
});

export default router;
