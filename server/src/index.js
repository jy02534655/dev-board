// index.js — Express 入口：挂载路由 + 统一 JSON 错误处理（仅本机访问）
import express from 'express';
import projectRoutes from './routes/project.js';
import planRoutes from './routes/plan.js';
import bugRoutes from './routes/bug.js';
import scriptRoutes from './routes/script.js';
import linkRoutes from './routes/link.js';
import testRunRoutes from './routes/testrun.js';
import attachmentRoutes from './routes/attachment.js';
import fileRoutes from './routes/files.js';
import templateRoutes from './routes/template.js';
import { docsRouter, acceptanceRouter, requirementsRouter, librarySyncRouter } from './routes/library.js';
import { reconcileRunningRuns } from './core/managers.js';

const app = express();
const PORT = process.env.PORT || 5180;
const HOST = process.env.HOST || '127.0.0.1'; // 默认仅本机可访问

app.use(express.json({ limit: '10mb' }));

app.get('/api/health', (_req, res) => res.json({ success: true, data: { status: 'ok' } }));
app.use('/api/projects', projectRoutes);
app.use('/api/plans', planRoutes);
app.use('/api/bugs', bugRoutes);
app.use('/api/scripts', scriptRoutes);
app.use('/api/links', linkRoutes);
app.use('/api/test-runs', testRunRoutes);
app.use('/api/attachments', attachmentRoutes);
app.use('/api/files', fileRoutes);
app.use('/api/templates', templateRoutes);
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
