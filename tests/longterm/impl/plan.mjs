// tests/longterm/impl/plan.mjs — 计划模块功能用例（含需求关联、配置浅合并、完成门槛）
import { isSuccess, errorText } from '../lib/http.mjs';

const data = (r) => r.body?.data;

export const cases = {
  ['LT-PLAN-01']: async (ctx) => {
    const reqId = 'REQ-LT-PLAN-FUNC-001';
    const req = await ctx.api.post('/requirements', {
      project_id: ctx.pid, id: reqId, kind: 'requirement', section: '补充需求',
      title: 'LT 功能需求-计划关联', status: '有效', basis: '长测计划用例', impl_status: '',
    });
    ctx.check(isSuccess(req), '创建关联需求', errorText(req));

    const created = await ctx.api.post('/plans', {
      project_id: ctx.pid, title: 'LT 功能计划-配置合并', category: '长测功能分类',
      priority: 'P2', status: 'planning', requirement_ids: [reqId],
      config: {
        summary: '初始摘要', acceptance: '验收A',
        checklist: [{ date: '2026-12-26', action: '步骤1' }],
        test_cases: [{ id: 'TC-LT-1', name: '渲染' }],
      },
    });
    ctx.check(isSuccess(created), '创建计划成功', errorText(created));
    const plan = data(created);
    ctx.check((plan.requirement_ids || []).includes(reqId), '计划已关联需求', JSON.stringify(plan.requirement_ids));
    ctx.check((plan.config?.checklist || []).length === 1, 'config.checklist 保留');
    ctx.check((plan.config?.test_cases || []).length === 1, 'config.test_cases 保留');

    const merged = await ctx.api.put(`/plans/${plan.id}`, { project_id: ctx.pid, config: { summary: '更新摘要' } });
    ctx.check(isSuccess(merged), '更新计划配置成功', errorText(merged));
    const m = data(merged);
    ctx.check(m.config?.summary === '更新摘要', '摘要已更新', m.config?.summary);
    ctx.check(m.config?.acceptance === '验收A', 'acceptance 浅合并保留', m.config?.acceptance);
    ctx.check((m.config?.checklist || []).length === 1, 'checklist 浅合并保留');
    ctx.check((m.config?.test_cases || []).length === 1, 'test_cases 浅合并保留');

    const upd = await ctx.api.put(`/plans/${plan.id}`, { project_id: ctx.pid, title: 'LT 功能计划-改名', status: 'in_progress' });
    ctx.check(isSuccess(upd) && data(upd).status === 'in_progress', '更新标题/状态成功', errorText(upd));

    const detail = await ctx.api.get(`/plans/${plan.id}`, { params: { project_id: ctx.pid } });
    ctx.check(isSuccess(detail) && data(detail).title === 'LT 功能计划-改名', '详情回读正确', data(detail)?.title);

    const del = await ctx.api.del(`/plans/${plan.id}`, { params: { project_id: ctx.pid } });
    ctx.check(isSuccess(del), '删除计划成功', errorText(del));
    const delReq = await ctx.api.del(`/requirements/${reqId}`, { params: { project_id: ctx.pid } });
    ctx.check(isSuccess(delReq), '删除关联需求成功', errorText(delReq));
  },

  ['LT-PLAN-02']: async (ctx) => {
    const q = await ctx.api.get('/plans', { params: { project_id: ctx.pid, q: 'LT 计划-筛选目标' } });
    ctx.check(isSuccess(q) && Number(q.body.total) === 1, '模糊搜索命中 1 条', q.body?.total);
    const cat = await ctx.api.get('/plans', { params: { project_id: ctx.pid, category: '长测分类' } });
    ctx.check(isSuccess(cat) && Number(cat.body.total) >= 2, '分类筛选 >= 2 条', cat.body?.total);
    const pri = await ctx.api.get('/plans', { params: { project_id: ctx.pid, priority: 'P2' } });
    ctx.check(isSuccess(pri) && Number(pri.body.total) >= 1, '优先级筛选 >= 1 条', pri.body?.total);
    const st = await ctx.api.get('/plans', { params: { project_id: ctx.pid, status: 'planning' } });
    ctx.check(isSuccess(st) && Number(st.body.total) >= 1, '状态筛选 >= 1 条', st.body?.total);

    const cats = await ctx.api.get('/plans/categories', { params: { project_id: ctx.pid } });
    ctx.check(isSuccess(cats) && (data(cats) || []).includes('长测分类'), '分类清单包含长测分类', JSON.stringify(data(cats)));

    const counts = await ctx.api.get('/plans/status-counts', { params: { project_id: ctx.pid } });
    ctx.check(isSuccess(counts), '状态统计接口成功', errorText(counts));
    const c = data(counts);
    ctx.check(Number(c.total) >= 3, '状态统计总数 >= 3', c.total);
    ctx.check(Number(c.counts?.planning || 0) >= 1, 'planning 计数 >= 1', JSON.stringify(c.counts));
    ctx.check(Number(c.counts?.in_progress || 0) >= 1, 'in_progress 计数 >= 1', JSON.stringify(c.counts));
  },

  ['LT-PLAN-03']: async (ctx) => {
    const gateFail = await ctx.api.put(`/plans/${ctx.planGate}`, { project_id: ctx.pid, status: 'done' });
    ctx.check(gateFail.status === 400, '无通过测试记录时禁止完成（400）', `${gateFail.status} ${errorText(gateFail)}`);
    const fields = (gateFail.body?.errors || []).map((e) => e.field);
    ctx.check(fields.includes('test_runs'), '门槛缺口指向 test_runs', JSON.stringify(fields));

    const failed = await ctx.api.post(`/plans/${ctx.planGate}/verify`, { project_id: ctx.pid, result: 'failed', note: '长测：先记录一次失败验证' });
    ctx.check(isSuccess(failed), '记录失败人工验证成功', errorText(failed));
    const stillFail = await ctx.api.put(`/plans/${ctx.planGate}`, { project_id: ctx.pid, status: 'done' });
    ctx.check(stillFail.status === 400, '失败验证不满足完成门槛', stillFail.status);

    const passed = await ctx.api.post(`/plans/${ctx.planGate}/verify`, { project_id: ctx.pid, result: 'passed', note: '长测：人工验证通过' });
    ctx.check(isSuccess(passed), '记录通过人工验证成功', errorText(passed));
    const done = await ctx.api.put(`/plans/${ctx.planGate}`, { project_id: ctx.pid, status: 'done' });
    ctx.check(isSuccess(done) && data(done).status === 'done', '门槛满足后允许完成', errorText(done));

    const detail = await ctx.api.get(`/plans/${ctx.planGate}`, { params: { project_id: ctx.pid } });
    ctx.check(data(detail)?.status === 'done', '完成状态已落库', data(detail)?.status);
  },

  ['LT-PLAN-04']: async (ctx) => {
    const id = 'LT-PLAN-FLOW-001';
    const reqId = 'REQ-LT-PLAN-FLOW-001';
    await ctx.api.post('/requirements', {
      project_id: ctx.pid, id: reqId, kind: 'requirement', section: '补充需求',
      title: 'LT 计划流转需求', status: '有效', basis: '长测状态流转', impl_status: '',
    });
    const created = await ctx.api.post('/plans', {
      project_id: ctx.pid, title: 'LT 计划-状态流转', category: '长测流转',
      priority: 'P2', status: 'planning', requirement_ids: [reqId],
      config: { summary: '流转测试', acceptance: '验收', test_cases: [{ id: 'TC-FLOW-1', name: '流转用例' }] },
    });
    ctx.check(isSuccess(created), '创建初始计划 planning', errorText(created));
    ctx.check(data(created).status === 'planning', '初始状态 planning', data(created).status);

    const inProg = await ctx.api.put(`/plans/${data(created).id}`, { project_id: ctx.pid, status: 'in_progress' });
    ctx.check(isSuccess(inProg) && data(inProg).status === 'in_progress', '流转到 in_progress', data(inProg).status);

    const arch = await ctx.api.put(`/plans/${data(created).id}`, { project_id: ctx.pid, status: 'archived' });
    ctx.check(isSuccess(arch) && data(arch).status === 'archived', '归档 archived', data(arch).status);

    const restored = await ctx.api.put(`/plans/${data(created).id}`, { project_id: ctx.pid, status: 'planning' });
    ctx.check(isSuccess(restored) && data(restored).status === 'planning', '恢复 planning', data(restored).status);

    const del = await ctx.api.del(`/plans/${data(created).id}`, { params: { project_id: ctx.pid } });
    ctx.check(isSuccess(del), '删除流转计划', errorText(del));
    await ctx.api.del(`/requirements/${reqId}`, { params: { project_id: ctx.pid } });
  },
};
