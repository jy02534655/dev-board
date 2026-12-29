// routes/graph.js — 关系图数据（需求 ↔ 计划 ↔ Bug ↔ 脚本）
import { Router } from 'express';
import { getRelationGraph } from '../core/graph.js';

const router = Router();

// GET /api/relations/graph?project_id=
router.get('/graph', (req, res) => {
  const r = getRelationGraph(req.query.project_id);
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

export default router;
