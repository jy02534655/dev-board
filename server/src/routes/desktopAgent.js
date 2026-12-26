// routes/desktopAgent.js — 桌面驱动 desktop-agent：目标客户端配置 + 发送即自动投递
import { Router } from 'express';
import { spawn } from 'node:child_process';
import * as cfg from '../core/desktopAgent.js';
import * as m from '../core/managers.js';

const router = Router();

// GET /api/desktop-agent/config — 读取目标客户端窗口标题
router.get('/config', (_req, res) => {
  res.json({ success: true, data: cfg.getDesktopAgentConfig() });
});

// POST /api/desktop-agent/config — 设置目标客户端窗口标题 { target_client }
router.post('/config', (req, res) => {
  const title = String(req.body?.target_client || '').trim();
  if (!title) return res.status(400).json({ success: false, errors: [{ field: 'target_client', message: 'target_client 不能为空' }] });
  const next = cfg.setTargetClient(title);
  res.json({ success: true, data: next });
});

// GET /api/desktop-agent/clients — 枚举当前打开的窗口（进程名 + 窗口名），供下拉直接选
router.get('/clients', (_req, res) => {
  const ps = 'Get-Process | Where-Object { $_.MainWindowTitle -ne "" } | Select-Object Id,ProcessName,MainWindowTitle | ConvertTo-Json -Compress';
  const child = spawn('powershell', ['-NoProfile', '-Command', ps], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err += d; });
  child.on('error', () => res.status(500).json({ success: false, errors: [{ field: 'clients', message: '枚举窗口失败' }] }));
  child.on('close', () => {
    try {
      const raw = String(out).trim();
      const arr = raw ? JSON.parse(raw) : [];
      const list = (Array.isArray(arr) ? arr : [arr])
        .filter((x) => x && x.MainWindowTitle)
        .map((x) => ({ pid: x.Id, process: x.ProcessName, title: String(x.MainWindowTitle) }))
        .filter((x) => x.title);
      res.json({ success: true, data: list });
    } catch {
      res.status(500).json({ success: false, errors: [{ field: 'clients', message: '解析窗口列表失败' }] });
    }
  });
});

// POST /api/desktop-agent/dispatch/:id — 发送即自动投递：认领草稿 → 后台投递到目标客户端 → 回写
// body: { project_id, client, content }；异步 spawn dispatch.mjs，立即返回
router.post('/dispatch/:id', (req, res) => {
  const inboxId = req.params.id;
  const projectId = String(req.body?.project_id || '');
  const client = String(req.body?.client || '').trim();
  const content = String(req.body?.content || '').trim();
  if (!projectId) return res.status(400).json({ success: false, errors: [{ field: 'project_id', message: 'project_id 必填' }] });
  if (!client) return res.status(400).json({ success: false, errors: [{ field: 'client', message: 'client 目标客户端不能为空' }] });
  if (!content) return res.status(400).json({ success: false, errors: [{ field: 'content', message: 'content 不能为空' }] });

  // 认领草稿（校验存在且 pending；已认领/已完成则拒绝，避免重复投递）
  const item = m.claimInbox(inboxId, 'desktop-agent');
  if (item.errors) return res.status(409).json({ success: false, errors: item.errors });

  const script = 'E:/游戏/desktop-agent/dispatch_general.mjs';
  const args = [script, '--client', client, '--prompt', content, '--project', projectId, '--inbox-id', inboxId];
  try {
    const child = spawn('node', args, { cwd: 'E:/游戏/desktop-agent', windowsHide: true, detached: true, stdio: 'ignore' });
    child.on('error', () => { /* 进程启动失败由回写超时兜底 */ });
    child.unref();
  } catch { /* 忽略，dispatch 失败不影响主流程 */ }
  res.json({ success: true, data: { id: inboxId, status: 'dispatching' } });
});

export default router;
