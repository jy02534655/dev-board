// index.js — Express 入口：挂载路由 + 统一 JSON 错误处理（默认仅本机访问）
import express from 'express';
import http from 'node:http';
import crypto from 'node:crypto';
import projectRoutes from './routes/project.js';
import planRoutes from './routes/plan.js';
import bugRoutes from './routes/bug.js';
import scriptRoutes from './routes/script.js';
import linkRoutes from './routes/link.js';
import testRunRoutes from './routes/testrun.js';
import attachmentRoutes from './routes/attachment.js';
import fileRoutes from './routes/files.js';
import templateRoutes from './routes/template.js';
import aiRoutes from './routes/ai.js';
import approvalRoutes from './routes/approval.js';
import { docsRouter, acceptanceRouter, requirementsRouter, librarySyncRouter } from './routes/library.js';
import backupRoutes from './routes/backup.js';
import syncRoutes from './routes/sync.js';
import categoryRoutes from './routes/category.js';
import eventsRoutes from './routes/events.js';
import summaryRoutes from './routes/summary.js';
import inboxRoutes from './routes/inbox.js';
import desktopAgentRoutes from './routes/desktopAgent.js';
import { initWs } from './core/wsHub.js';
import { reconcileRunningRuns, getRunStats, getNotifyFailureCount, startScheduleTick } from './core/managers.js';
import { startAutoBackup } from './core/backup.js';
import { startSyncTick } from './core/sync.js';

const app = express();
const PORT = process.env.PORT || 5180;
const HOST = process.env.HOST || '127.0.0.1'; // 默认仅本机可访问
const TOKEN = process.env.DEVBOARD_TOKEN || '';

// 暴露面分级：HOST 非本机时必须显式设置 DEVBOARD_TOKEN，否则拒绝启动
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '::ffff:127.0.0.1']);
const isLoopback = (host) => LOOPBACK_HOSTS.has(String(host || '').toLowerCase());
if (!isLoopback(HOST) && !TOKEN) {
  console.error('[dev-board] 拒绝启动：HOST 非本机地址时必须设置 DEVBOARD_TOKEN 环境变量（读写均需令牌鉴权）。');
  process.exit(1);
}

app.use(express.json({ limit: '10mb' }));

// S0 安全前置：Host 白名单。默认仅本机使用，非回环 Host 头且无 DEVBOARD_TOKEN 时直接 403，
// 防止 DNS 重绑定 / 伪造 Host 头绕过本机边界（回环允许带端口）。
app.use('/api', (req, res, next) => {
  const host = String(req.get('host') || '').split(':')[0].toLowerCase();
  if (host && !LOOPBACK_HOSTS.has(host) && !TOKEN) {
    return res.status(403).json({ success: false, message: '非本机 Host 头被拒绝：本服务仅允许本机访问' });
  }
  next();
});

// 统一鉴权：仅当配置了 DEVBOARD_TOKEN 时启用；本机默认不设令牌，对现有使用零影响
// 读写接口全部保护（仅 /api/health 公开供探活）；支持 Bearer、?token=（供 EventSource/图片/新窗口日志）与 HttpOnly Cookie
if (TOKEN) {
  const tokenBuf = Buffer.from(TOKEN);
  const COOKIE_NAME = 'devboard_token';
  const equalToken = (s) => {
    if (!s) return false;
    const got = Buffer.from(s);
    return got.length === tokenBuf.length && crypto.timingSafeEqual(got, tokenBuf);
  };
  const parseCookie = (header, name) => {
    for (const part of String(header || '').split(';')) {
      const i = part.indexOf('=');
      if (i > 0 && part.slice(0, i).trim() === name) {
        try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return ''; }
      }
    }
    return '';
  };
  app.use('/api', (req, res, next) => {
    if (req.method === 'OPTIONS') return next();
    if (req.method === 'GET' && req.path === '/health') return next();
    const header = String(req.get('authorization') || '');
    const match = /^Bearer\s+(.+)$/i.exec(header);
    const headerToken = match ? match[1].trim() : '';
    const queryToken = typeof req.query.token === 'string' ? req.query.token : '';
    const cookieToken = parseCookie(req.get('cookie'), COOKIE_NAME);
    const ok = equalToken(headerToken) || equalToken(queryToken) || equalToken(cookieToken);
    if (!ok) return res.status(401).json({ success: false, message: '需要有效的访问令牌（Authorization: Bearer <token>）' });
    // 用 Header / 查询参数完成校验后下发 HttpOnly Cookie，供 <img>/EventSource/新窗口日志复用
    if (headerToken || queryToken) {
      res.setHeader('Set-Cookie', `${COOKIE_NAME}=${encodeURIComponent(TOKEN)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000`);
    }
    next();
  });
}

app.get('/api/health', (_req, res) => res.json({ success: true, data: { status: 'ok', ...getRunStats(), notify_failures: getNotifyFailureCount() } }));
app.use('/api/projects', projectRoutes);
app.use('/api/plans', planRoutes);
app.use('/api/bugs', bugRoutes);
app.use('/api/scripts', scriptRoutes);
app.use('/api/links', linkRoutes);
app.use('/api/test-runs', testRunRoutes);
app.use('/api/attachments', attachmentRoutes);
app.use('/api/files', fileRoutes);
app.use('/api/templates', templateRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/approvals', approvalRoutes);
app.use('/api/docs', docsRouter);
app.use('/api/acceptance', acceptanceRouter);
app.use('/api/requirements', requirementsRouter);
app.use('/api/library', librarySyncRouter);
// 备份/恢复：/api/backup、/api/backups、/api/backups/restore、/api/export、/api/import
app.use('/api', backupRoutes);
// 云端同步：/api/sync/providers、/api/sync/state、/api/sync/config、POST /api/sync
app.use('/api/sync', syncRoutes);
// 分类管理：/api/categories（列出 / 重命名 / 删除）
app.use('/api/categories', categoryRoutes);
// 插件化架构：事件出口（SSE）+ 摘要接口（规则汇总 + 未读/已处理状态）
app.use('/api/events', eventsRoutes);
app.use('/api/summary', summaryRoutes);
app.use('/api/inbox', inboxRoutes);
app.use('/api/desktop-agent', desktopAgentRoutes);

// /api 下未匹配路由统一 JSON 404
app.use('/api', (req, res) => {
  res.status(404).json({ success: false, errors: [{ field: 'path', message: `接口不存在：${req.method} ${req.originalUrl}` }] });
});

// 统一错误处理：任何未捕获异常都返回 JSON（不再返回 HTML 500）
app.use((err, _req, res, _next) => {
  // body-parser 的 JSON 语法错误（客户端请求体非法）：返回干净的 400，不刷 [server error] 日志
  if (err?.type === 'entity.parse.failed' || err?.statusCode === 400 || err?.status === 400 || err?.expose === true) {
    return res.status(400).json({
      success: false,
      message: '请求体不是合法 JSON，请检查 payload（键与字符串需用双引号）',
      errors: [{ field: 'body', message: err.message || '请求体非法' }],
    });
  }
  console.error('[server error]', err);
  const status = err.status || 500;
  res.status(status).json({
    success: false,
    message: err.message || '服务器内部错误',
    errors: [{ field: err.field || 'server', message: err.message || '服务器内部错误' }],
  });
});

reconcileRunningRuns();
startScheduleTick();
// 自动备份：默认 30 分钟一次，仅对自上次快照后有写入的项目库生成快照（DEVBOARD_BACKUP_INTERVAL_MS=0 可关闭）
startAutoBackup({
  intervalMs: Number(process.env.DEVBOARD_BACKUP_INTERVAL_MS) || undefined,
  keep: Number(process.env.DEVBOARD_BACKUP_KEEP) || undefined,
});
// 定时同步：每分钟检查已配置且间隔到期的项目（DEVBOARD_SYNC_TICK_MS=0 关闭）
startSyncTick({ intervalMs: Number(process.env.DEVBOARD_SYNC_TICK_MS) || undefined });

const httpServer = http.createServer(app);
initWs(httpServer);
// PORT=0 时由操作系统分配空闲端口，日志打印实际监听端口（供测试脚本解析）
httpServer.listen(PORT, HOST, () => {
  const actualPort = httpServer.address()?.port || PORT;
  console.log(`dev-board server listening on http://${HOST}:${actualPort}`);
});
