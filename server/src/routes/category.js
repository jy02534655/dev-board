// routes/category.js — 分类管理：列出 / 重命名 / 删除（批量更新 plan.category / bug.type / doc.category）
import { Router } from 'express';
import * as m from '../core/managers.js';

const router = Router();

// 列出当前项目三组分类（计划 / Bug / 文档）+ 引用计数
router.get('/', (req, res) => {
  const data = m.getCategoryGroups({ projectId: req.query.project_id });
  res.json({ success: true, data });
});

// 重命名分类：PUT /api/categories/rename { project_id, entity, old_name, new_name }
router.put('/rename', (req, res) => {
  const r = m.renameCategory({
    projectId: req.body?.project_id,
    entity: req.body?.entity,
    oldName: req.body?.old_name,
    newName: req.body?.new_name,
  });
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

// 删除分类：DELETE /api/categories?project_id=xxx&entity=plan&name=xxx（清空该分类下实体的分类字段）
router.delete('/', (req, res) => {
  const r = m.deleteCategory({
    projectId: req.query.project_id,
    entity: req.query.entity,
    name: req.query.name,
  });
  if (r.errors) return res.status(400).json({ success: false, errors: r.errors });
  res.json({ success: true, data: r.data });
});

export default router;
