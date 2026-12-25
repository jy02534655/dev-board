// tests/longterm/impl/library.mjs — 资料模块功能用例（文档/验收清单回写 Markdown）
import fs from 'node:fs';
import path from 'node:path';
import { isSuccess, errorText } from '../lib/http.mjs';

const data = (r) => r.body?.data;

export const cases = {
  ['LT-LIB-01']: async (ctx) => {
    const relPath = `docs/longterm-func-${ctx.stamp}.md`;
    const abs = path.join(ctx.projectPath, relPath);
    const created = await ctx.api.post('/docs', {
      project_id: ctx.pid, title: 'LT 功能文档-写入校验', category: '测试报告', path: relPath,
      content: '# LT 功能文档\n\n正文第一版。\n',
    });
    ctx.check(isSuccess(created), '创建文档成功', errorText(created));
    ctx.check(fs.existsSync(abs), 'Markdown 源文件已落盘', relPath);
    ctx.check(fs.readFileSync(abs, 'utf8').includes('正文第一版'), '源文件内容正确');

    const list = await ctx.api.get('/docs', { params: { project_id: ctx.pid, q: 'LT 功能文档' } });
    ctx.check(isSuccess(list) && Number(list.body.total) >= 1, '文档检索命中', list.body?.total);
    const docId = data(created).id;
    const detail = await ctx.api.get(`/docs/${docId}`, { params: { project_id: ctx.pid } });
    ctx.check(isSuccess(detail) && String(data(detail).content || '').includes('正文第一版'), '文档详情含全文');

    const upd = await ctx.api.put(`/docs/${docId}`, {
      project_id: ctx.pid, title: 'LT 功能文档-更新', content: '# 更新\n\n正文第二版。\n',
    });
    ctx.check(isSuccess(upd), '更新文档成功', errorText(upd));
    ctx.check(fs.readFileSync(abs, 'utf8').includes('正文第二版'), '源文件已更新为第二版');
    const list2 = await ctx.api.get('/docs', { params: { project_id: ctx.pid, q: 'LT 功能文档-更新' } });
    ctx.check(isSuccess(list2) && Number(list2.body.total) >= 1, '更新后可检索到新标题', list2.body?.total);

    const sync = await ctx.api.post('/library/sync', { project_id: ctx.pid });
    ctx.check(isSuccess(sync), '资料全量同步成功', errorText(sync));
    const syncData = data(sync) || {};
    const syncRow = syncData.results?.[0] || syncData;
    ctx.check(Number(syncRow.doc_count || 0) >= 1, '同步返回文档计数', JSON.stringify(syncData).slice(0, 400));
  },

  ['LT-LIB-02']: async (ctx) => {
    const created = await ctx.api.post('/acceptance', {
      project_id: ctx.pid, id: 'LT-A2', section: '1. 基础验收',
      must: 'LT 功能验收项：卡片头部布局一致', forbid: '禁止操作行缺失',
      method: '自动测试（tests/longterm）', status: '待验证',
    });
    ctx.check(isSuccess(created), '创建验收条目成功', errorText(created));
    const checklist = path.join(ctx.projectPath, 'docs', '验收清单.md');
    const md = fs.readFileSync(checklist, 'utf8');
    ctx.check(md.includes('LT-A2') && md.includes('LT 功能验收项'), '验收清单 Markdown 已回写');

    const list = await ctx.api.get('/acceptance', { params: { project_id: ctx.pid, q: 'LT-A2' } });
    ctx.check(isSuccess(list) && Number(list.body.total) === 1, '验收条目检索命中 1 条', list.body?.total);
    const series = await ctx.api.get('/acceptance/series', { params: { project_id: ctx.pid } });
    ctx.check(isSuccess(series), '验收系列接口成功', errorText(series));
    const gaps = await ctx.api.get('/acceptance/gaps', { params: { project_id: ctx.pid } });
    ctx.check(isSuccess(gaps), '验收编号缺口接口成功', errorText(gaps));

    const upd = await ctx.api.put('/acceptance/LT-A2', { project_id: ctx.pid, must: 'LT 功能验收项：已更新' });
    ctx.check(isSuccess(upd), '更新验收条目成功', errorText(upd));
    const md2 = fs.readFileSync(checklist, 'utf8');
    ctx.check(md2.includes('LT 功能验收项：已更新'), '验收清单已同步更新');
  },
};
