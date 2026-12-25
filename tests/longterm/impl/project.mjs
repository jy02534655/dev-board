// tests/longterm/impl/project.mjs — 项目模块功能用例
import fs from 'node:fs';
import path from 'node:path';
import { exists, rmrf } from '../lib/util.mjs';
import { isSuccess, errorText } from '../lib/http.mjs';

const data = (r) => r.body?.data;

export const cases = {
  ['LT-PROJ-01']: async (ctx) => {
    const caseDir = path.join(ctx.runDir, `project-case-${ctx.stamp}`);
    rmrf(caseDir);
    fs.mkdirSync(caseDir, { recursive: true });
    const r = await ctx.api.post('/projects', { name: 'LT 项目用例-创建校验', path: caseDir });
    ctx.check(isSuccess(r), '创建项目成功', errorText(r));
    const pid = data(r).id;
    ctx.check(Boolean(pid), '返回项目 id', pid);
    ctx.check(exists(path.join(caseDir, '.dev-board')), '自动创建 .dev-board 目录');
    const agents = path.join(caseDir, 'AGENTS.md');
    ctx.check(exists(agents), '自动写入 AGENTS.md');
    ctx.check(fs.readFileSync(agents, 'utf8').includes('<!-- dev-board:constraints:start -->'), 'AGENTS.md 含通用约束托管块');
    ctx.check(exists(path.join(caseDir, 'docs', '需求台账.md')), '自动创建 docs/需求台账.md 骨架');
    ctx.check(exists(path.join(caseDir, 'docs', '验收清单.md')), '自动创建 docs/验收清单.md 骨架');

    const detail = await ctx.api.get(`/projects/${pid}`);
    ctx.check(isSuccess(detail) && data(detail).planCount === 0, '新项目统计为 0', JSON.stringify(data(detail) || {}));

    const del = await ctx.api.del(`/projects/${pid}`);
    ctx.check(isSuccess(del), '删除项目登记成功', errorText(del));
    ctx.check(exists(path.join(caseDir, '.dev-board')), '删除登记后 .dev-board 目录保留（约定行为）');
    rmrf(caseDir);
    ctx.check(!exists(caseDir), '用例临时项目目录已清理');
  },

  ['LT-PROJ-02']: async (ctx) => {
    const dup = await ctx.api.post('/projects', { name: 'LT 重复路径', path: ctx.projectPath });
    ctx.check(dup.status === 400, '重复路径被拒绝（400）', `${dup.status} ${errorText(dup)}`);
    const missing = path.join(ctx.runDir, `no-such-dir-${ctx.stamp}`);
    rmrf(missing);
    const noDir = await ctx.api.post('/projects', { name: 'LT 不存在目录', path: missing });
    ctx.check(noDir.status === 400, '不存在目录被拒绝（400）', `${noDir.status} ${errorText(noDir)}`);
  },

  ['LT-PROJ-03']: async (ctx) => {
    const before = await ctx.api.get(`/projects/${ctx.pid}`);
    ctx.check(isSuccess(before), '读取临时项目成功', errorText(before));
    const p = data(before);
    ctx.check(p.planCount >= 3, '计划统计 >= 3', p.planCount);
    ctx.check(p.bugCount >= 3, 'Bug 统计 >= 3', p.bugCount);
    ctx.check(p.scriptCount >= 2, '脚本统计 >= 2', p.scriptCount);

    const renamed = `${ctx.projectName}-改`;
    const upd = await ctx.api.put(`/projects/${ctx.pid}`, { name: renamed });
    ctx.check(isSuccess(upd) && data(upd).name === renamed, '更新项目名称成功', errorText(upd));
    const read = await ctx.api.get(`/projects/${ctx.pid}`);
    ctx.check(data(read).name === renamed, '回读到新名称', data(read).name);
    const back = await ctx.api.put(`/projects/${ctx.pid}`, { name: ctx.projectName });
    ctx.check(isSuccess(back) && data(back).name === ctx.projectName, '名称恢复成功', errorText(back));
  },
};
