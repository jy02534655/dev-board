// tests/longterm/impl/requirement.mjs — 需求模块功能用例（含需求台账 Markdown 回写）
import fs from 'node:fs';
import path from 'node:path';
import { isSuccess, errorText } from '../lib/http.mjs';

const data = (r) => r.body?.data;
const ledger = (ctx) => path.join(ctx.projectPath, 'docs', '需求台账.md');

export const cases = {
  ['LT-REQ-01']: async (ctx) => {
    const id = 'REQ-LT-FUNC-001';
    const title = 'LT 功能需求-录入校验';
    const created = await ctx.api.post('/requirements', {
      project_id: ctx.pid, id, kind: 'requirement', section: '补充需求',
      title, status: '有效', basis: '长测功能用例', impl_status: '',
    });
    ctx.check(isSuccess(created), '录入需求成功', errorText(created));
    ctx.check(data(created).id === id, '需求编号正确', data(created).id);

    const list = await ctx.api.get('/requirements', { params: { project_id: ctx.pid, q: id } });
    ctx.check(isSuccess(list) && Number(list.body.total) === 1, '按编号检索命中 1 条', list.body?.total);

    const detail = await ctx.api.get(`/requirements/${id}`, { params: { project_id: ctx.pid } });
    ctx.check(isSuccess(detail) && data(detail).title === title, '详情标题正确', data(detail)?.title);

    const md = fs.readFileSync(ledger(ctx), 'utf8');
    ctx.check(md.includes(id) && md.includes(title), '需求台账 Markdown 已回写编号与标题');

    const nextTitle = 'LT 功能需求-已更新';
    const upd = await ctx.api.put(`/requirements/${id}`, { project_id: ctx.pid, title: nextTitle });
    ctx.check(isSuccess(upd) && data(upd).title === nextTitle, '更新需求标题成功', errorText(upd));
    const md2 = fs.readFileSync(ledger(ctx), 'utf8');
    ctx.check(md2.includes(nextTitle), '台账 Markdown 已同步新标题');

    const del = await ctx.api.del(`/requirements/${id}`, { params: { project_id: ctx.pid } });
    ctx.check(isSuccess(del), '删除未关联需求成功', errorText(del));
    const gone = await ctx.api.get(`/requirements/${id}`, { params: { project_id: ctx.pid } });
    ctx.check(gone.status === 404, '删除后详情 404', gone.status);
  },

  ['LT-REQ-02']: async (ctx) => {
    const id = 'REQ-LT-FUNC-002';
    const created = await ctx.api.post('/requirements', {
      project_id: ctx.pid, id, kind: 'requirement', section: '补充需求',
      title: 'LT 功能需求-筛选归档', status: '有效', basis: '长测筛选用例', impl_status: '',
    });
    ctx.check(isSuccess(created), '创建筛选用需求', errorText(created));

    const q = await ctx.api.get('/requirements', { params: { project_id: ctx.pid, q: '筛选归档' } });
    ctx.check(isSuccess(q) && Number(q.body.total) === 1, '模糊搜索命中 1 条', q.body?.total);
    const kind = await ctx.api.get('/requirements', { params: { project_id: ctx.pid, kind: 'requirement' } });
    ctx.check(isSuccess(kind) && Number(kind.body.total) >= 3, '类型筛选返回全部需求', kind.body?.total);
    const unplanned = await ctx.api.get('/requirements', { params: { project_id: ctx.pid, derived: 'unplanned' } });
    ctx.check(isSuccess(unplanned) && Number(unplanned.body.total) >= 1, '派生状态 unplanned 可用', unplanned.body?.total);

    const summary = await ctx.api.get('/requirements/summary', { params: { project_id: ctx.pid } });
    ctx.check(isSuccess(summary), '需求汇总接口成功', errorText(summary));
    const s = data(summary);
    ctx.check(Number(s.total) >= 3, '汇总总数 >= 3', s.total);
    ctx.check(Number(s.derived?.unplanned || 0) >= 1, '汇总含未承接需求', JSON.stringify(s.derived));
    ctx.check(Number(s.gaps?.no_plan || 0) >= 1, '汇总含 no_plan 缺口', JSON.stringify(s.gaps));

    const arch = await ctx.api.post(`/requirements/${id}/archive`, { project_id: ctx.pid, archived: true });
    ctx.check(isSuccess(arch), '归档需求成功', errorText(arch));
    const d1 = await ctx.api.get(`/requirements/${id}`, { params: { project_id: ctx.pid } });
    ctx.check(Boolean(data(d1)?.archived), '归档标记已生效', data(d1)?.archived);
    const unarch = await ctx.api.post(`/requirements/${id}/archive`, { project_id: ctx.pid, archived: false });
    ctx.check(isSuccess(unarch), '取消归档成功', errorText(unarch));

    const upd = await ctx.api.put(`/requirements/${id}`, { project_id: ctx.pid, impl_status: '已实现' });
    ctx.check(isSuccess(upd) && data(upd).impl_status === '已实现', '更新实现状态成功', errorText(upd));

    const del = await ctx.api.del(`/requirements/${id}`, { params: { project_id: ctx.pid } });
    ctx.check(isSuccess(del), '删除筛选用需求成功', errorText(del));
  },

  ['LT-REQ-03']: async (ctx) => {
    const id = 'REQ-LT-FLOW-001';
    const created = await ctx.api.post('/requirements', {
      project_id: ctx.pid, id, kind: 'requirement', section: '补充需求',
      title: 'LT 需求-派生流转', status: '有效', basis: '长测派生状态', impl_status: '',
    });
    ctx.check(isSuccess(created), '创建未承接需求', errorText(created));
    const afterCreate = await ctx.api.get(`/requirements/${id}`, { params: { project_id: ctx.pid } });
    ctx.check(Boolean(data(afterCreate).derived_status), '初始派生状态存在', data(afterCreate).derived_status);

    const plan = await ctx.api.post('/plans', {
      project_id: ctx.pid, title: 'LT 计划-派生流转', category: '长测流转',
      priority: 'P2', status: 'planning', requirement_ids: [id],
      config: { summary: '派生流转', acceptance: '验收', test_cases: [{ id: 'TC-FLOW-1', name: '派生用例' }] },
    });
    ctx.check(isSuccess(plan), '关联计划后派生变 planned', errorText(plan));
    const afterPlan = await ctx.api.get(`/requirements/${id}`, { params: { project_id: ctx.pid } });
    ctx.check(data(afterPlan).derived_status === 'planned', '派生状态变 planned', data(afterPlan).derived_status);

    const inProg = await ctx.api.put(`/plans/${data(plan).id}`, { project_id: ctx.pid, status: 'in_progress' });
    ctx.check(isSuccess(inProg), '计划转 in_progress', errorText(inProg));
    const afterInProg = await ctx.api.get(`/requirements/${id}`, { params: { project_id: ctx.pid } });
    ctx.check(data(afterInProg).derived_status === 'in_progress', '派生状态变 in_progress', data(afterInProg).derived_status);

    const verify = await ctx.api.post(`/plans/${data(plan).id}/verify`, { project_id: ctx.pid, result: 'passed', note: '长测人工验证通过' });
    ctx.check(isSuccess(verify), '人工验证通过', errorText(verify));
    const done = await ctx.api.put(`/plans/${data(plan).id}`, { project_id: ctx.pid, status: 'done' });
    ctx.check(isSuccess(done), '计划完成 done', errorText(done));
    const afterDone = await ctx.api.get(`/requirements/${id}`, { params: { project_id: ctx.pid } });
    ctx.check(data(afterDone).derived_status === 'implemented', '派生状态变 implemented', data(afterDone).derived_status);

    const del = await ctx.api.del(`/plans/${data(plan).id}`, { params: { project_id: ctx.pid } });
    ctx.check(isSuccess(del), '删除流转计划', errorText(del));
    await ctx.api.del(`/requirements/${id}`, { params: { project_id: ctx.pid } });
  },
};
