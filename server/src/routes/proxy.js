// routes/proxy.js — 代理配置管理（全局）：列表 / 新增 / 更新 / 删除 / 设为默认
import { Router } from 'express';
import { listProxies, addProxy, updateProxy, removeProxy, setDefaultProxy } from '../core/proxies.js';

const router = Router();

const send = (res, r) => {
  if (r.errors) {
    return res.status(r.notFound ? 404 : 400).json({ success: false, errors: r.errors, message: r.errors[0]?.message });
  }
  res.json({ success: true, data: r.data });
};

router.get('/', (_req, res) => send(res, listProxies()));
router.post('/', (req, res) => send(res, addProxy(req.body || {})));
router.put('/:id', (req, res) => send(res, updateProxy(req.params.id, req.body || {})));
router.delete('/:id', (req, res) => send(res, removeProxy(req.params.id)));
router.put('/:id/default', (req, res) => send(res, setDefaultProxy(req.params.id)));

export default router;
