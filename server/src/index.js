// index.js — Express 入口：挂载路由 + 统一 JSON 错误处理（默认仅本机访问）
import express from 'express';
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
import { reconcileRunningRuns, getRunStats } from './core/managers.js';

const app = express();
const PORT = process.env.PORT || 5180;
const HOST = process.env.HOST || '127.0.0.1'; // 默认仅本机可访问
const TOKEN = process.env.DEVBOARD_TOKEN || '';

// 暴露面分级：HOST 非本机时必须显式设置 DEVBOARD_TOKEN，否则拒绝启动
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '::ffff:127.0.0.1']);
const isLoopback = (host) => LOOPBACK_HOSTS.has(String(host || '').toLowerCase());
if (!isLoopback(HOST) && !TOKEN) {
  console.error('[dev-board] 拒绝启动：HOST 非本机地址时必须设置 DEVBOARD_TOKEN 环境变量（写操作需要 Bearer 鉴权）。');
  process.exit(1);
}

app.use(express.json({ limit: '10mb' }));

// 写操作鉴权：仅当配置了 DEVBOARD_TOKEN 时启用；本机默认不设令牌，对现有使用零影响
if (TOKEN) {
  const tokenBuf = Buffer.from(TOKEN);
  app.use('/api', (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
    const header = String(req.get('authorization') || '');
    const match = /^Bearer\s+(.+)$/i.exec(header);
    const got = match ? Buffer.from(match[1].trim()) : null;
    if (!got || got.length !== tokenBuf.length || !crypto.timingSafeEqual(got, tokenBuf)) {
      return res.status(401).json({ success: false, message: '写操作需要有效的 Bearer 令牌' });
    }
    next();
  });
}

app.get('/api/health', (_req, res) => res.json({ success: true, data: { status: 'ok', ...getRunStats() } }));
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

app.listen(PORT, HOST, () => {
  console.log(`dev-board server listening on http://${HOST}:${PORT}`);
});
