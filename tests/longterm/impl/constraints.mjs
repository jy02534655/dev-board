// tests/longterm/impl/constraints.mjs — 约束管理功能用例（版本盘点、自定义约束、同步 dry-run）
import fs from 'node:fs';
import path from 'node:path';
import { isSuccess, errorText } from '../lib/http.mjs';

const data = (r) => r.body?.data;

export const cases = {
  ['LT-CON-01']: async (ctx) => {
    const status = await ctx.api.get('/projects/constraints-status');
    ctx.check(isSuccess(status), '约束状态盘点成功', errorText(status));
    const s = data(status);
    ctx.check(/^[0-9a-f]{12}$/.test(String(s.version || '')), '返回权威版本 hash', s.version);
    ctx.check((s.section_titles || []).length >= 8, '权威章节 >= 8 节', (s.section_titles || []).length);
    const row = (s.projects || []).find((p) => p.project_id === ctx.pid);
    ctx.check(Boolean(row), '临时项目出现在盘点中', ctx.pid);
    ctx.check(row.status === 'latest' && row.block_version === s.version, '临时项目托管块为最新版本', `${row.status}/${row.block_version}`);

    const custom0 = await ctx.api.get(`/projects/${ctx.pid}/custom-constraints`);
    ctx.check(isSuccess(custom0) && custom0.body.data.has_block === false, '初始无自定义约束块', errorText(custom0));
    const content = '## 长测自定义约束\n- 仅长测临时项目使用，随目录删除。';
    const saved = await ctx.api.put(`/projects/${ctx.pid}/custom-constraints`, { content });
    ctx.check(isSuccess(saved), '保存自定义约束成功', errorText(saved));
    const agents = fs.readFileSync(path.join(ctx.projectPath, 'AGENTS.md'), 'utf8');
    ctx.check(agents.includes('<!-- dev-board:custom-constraints:start -->') && agents.includes('长测自定义约束'), 'AGENTS.md 写入独立托管块');
    const custom1 = await ctx.api.get(`/projects/${ctx.pid}/custom-constraints`);
    ctx.check(isSuccess(custom1) && String(custom1.body.data.content || '').includes('长测自定义约束'), '自定义约束可回读', custom1.body.data.content);

    const badMarker = await ctx.api.put(`/projects/${ctx.pid}/custom-constraints`, {
      content: '<!-- dev-board:constraints:start -->',
    });
    ctx.check(badMarker.status === 400, '自定义约束禁止携带托管块标记（400）', badMarker.status);

    const dry = await ctx.api.post('/projects/sync-constraints', { project_ids: [ctx.pid], dry_run: true });
    ctx.check(isSuccess(dry) && data(dry).dry_run === true && data(dry).total === 1, '同步 dry-run 仅预览', errorText(dry));
    ctx.check(data(dry).results?.[0]?.project_id === ctx.pid, 'dry-run 命中临时项目', JSON.stringify(data(dry).results));

    const real = await ctx.api.post('/projects/sync-constraints', { project_ids: [ctx.pid] });
    ctx.check(isSuccess(real) && data(real).total === 1, '同步临时项目成功', errorText(real));
    ctx.check(['unchanged', 'updated'].includes(data(real).results?.[0]?.action), '同步动作合法', JSON.stringify(data(real).results));
    const agents2 = fs.readFileSync(path.join(ctx.projectPath, 'AGENTS.md'), 'utf8');
    ctx.check(agents2.includes('长测自定义约束'), '通用块同步不覆盖自定义块');
    const custom2 = await ctx.api.get(`/projects/${ctx.pid}/custom-constraints`);
    ctx.check(String(custom2.body.data.content || '').includes('长测自定义约束'), '同步后自定义约束仍可回读');
  },
};
