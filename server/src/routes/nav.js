// routes/nav.js — 菜单配置（全局，不按项目隔离）：读取 / 保存名称覆盖 / 保存排序 / 重置
import { Router } from 'express';
import * as m from '../core/managers.js';
import { validateNavName, validateNavOrder } from '../core/validation.js';

const router = Router();
const ok = (data) => ({ success: true, data });

// 读取菜单配置（名称覆盖 + 排序）
router.get('/', (req, res) => {
  res.json(ok(m.getNavConfig().data));
});

// 保存单个菜单名称覆盖：PUT /api/nav/names { key, name }
router.put('/names', (req, res) => {
  const errors = validateNavName(req.body || {});
  if (errors.length) return res.status(400).json({ success: false, errors });
  res.json(ok(m.saveNavName(req.body.key, req.body.name).data));
});

// 保存菜单排序：PUT /api/nav/order { order: [...] }
router.put('/order', (req, res) => {
  const errors = validateNavOrder(req.body || {});
  if (errors.length) return res.status(400).json({ success: false, errors });
  res.json(ok(m.saveNavOrder(req.body.order).data));
});

// 重置全部菜单配置
router.delete('/', (req, res) => {
  res.json(ok(m.resetNavConfig().data));
});

export default router;
