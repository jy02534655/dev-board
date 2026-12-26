// tests/longterm/impl/bug.mjs — Bug 模块功能用例（字段校验、转需求约束、筛选与删除）
import { isSuccess, errorText } from '../lib/http.mjs';

const data = (r) => r.body?.data;

export const cases = {
  ['LT-BUG-01']: async (ctx) => {
    const created = await ctx.api.post('/bugs', {
      project_id: ctx.pid, plan_id: ctx.planUI, title: 'LT 功能 Bug-字段校验',
      type: '长测界面', severity: 'high', status: 'open', description: '长测功能用例',
      focus: true, focus_reason: '长测重点关注', related_bugs: ['LT-BUG-REL-1'],
    });
    ctx.check(isSuccess(created), '创建 Bug 成功', errorText(created));
    const bug = data(created);
    ctx.check(bug.focus === true, 'focus 字段生效', bug.focus);
    ctx.check(JSON.stringify(bug.related_bugs) === JSON.stringify(['LT-BUG-REL-1']), 'related_bugs 字段生效', JSON.stringify(bug.related_bugs));
    ctx.check(bug.plan_id === ctx.planUI, 'plan_id 关联生效', bug.plan_id);

    const badEnum = await ctx.api.post('/bugs', { project_id: ctx.pid, title: 'LT 非法枚举', status: 'bogus' });
    ctx.check(badEnum.status === 400, '非法枚举被拒绝（400）', badEnum.status);
    const unknown = await ctx.api.post('/bugs', { project_id: ctx.pid, title: 'LT 未知字段', unknown_field: 1 });
    ctx.check(unknown.status === 400, '未知字段被拒绝（400）', unknown.status);

    const noPlan = await ctx.api.post('/bugs', { project_id: ctx.pid, title: 'LT 功能 Bug-转需求校验', status: 'open' });
    ctx.check(isSuccess(noPlan), '创建待转 Bug 成功', errorText(noPlan));
    const noPlanId = data(noPlan).id;
    const badTransfer = await ctx.api.put(`/bugs/${noPlanId}`, { project_id: ctx.pid, status: 'transferred' });
    ctx.check(badTransfer.status === 400, '转需求缺 plan_id 被拒绝（400）', badTransfer.status);

    const okTransfer = await ctx.api.put(`/bugs/${ctx.bugTransfer}`, { project_id: ctx.pid, status: 'transferred', plan_id: ctx.planFilter });
    ctx.check(isSuccess(okTransfer) && data(okTransfer).status === 'transferred', '带 plan_id 转需求成功', errorText(okTransfer));

    const del = await ctx.api.del(`/bugs/${bug.id}`, { params: { project_id: ctx.pid } });
    ctx.check(isSuccess(del), '删除 Bug 成功', errorText(del));
    const gone = await ctx.api.get(`/bugs/${bug.id}`, { params: { project_id: ctx.pid } });
    ctx.check(gone.status === 404, '删除后详情 404', gone.status);
    const delNoPlan = await ctx.api.del(`/bugs/${noPlanId}`, { params: { project_id: ctx.pid } });
    ctx.check(isSuccess(delNoPlan), '清理待转 Bug 成功', errorText(delNoPlan));
  },

  ['LT-BUG-02']: async (ctx) => {
    const q = await ctx.api.get('/bugs', { params: { project_id: ctx.pid, q: 'LT Bug-筛选目标' } });
    ctx.check(isSuccess(q) && Number(q.body.total) === 1, '模糊搜索命中 1 条', q.body?.total);
    const cat = await ctx.api.get('/bugs', { params: { project_id: ctx.pid, category: '长测功能' } });
    ctx.check(isSuccess(cat) && Number(cat.body.total) >= 1, '分类筛选 >= 1 条', cat.body?.total);
    const fixed = await ctx.api.get('/bugs', { params: { project_id: ctx.pid, status: 'fixed' } });
    ctx.check(isSuccess(fixed) && Number(fixed.body.total) >= 1, '状态筛选 >= 1 条', fixed.body?.total);
    const focus = await ctx.api.get('/bugs', { params: { project_id: ctx.pid, q: 'LT Bug-界面基准', focus: 'true' } });
    ctx.check(isSuccess(focus) && Number(focus.body.total) === 1, 'focus 筛选命中 1 条', focus.body?.total);
    const byPlan = await ctx.api.get('/bugs', { params: { project_id: ctx.pid, plan_id: ctx.planUI } });
    ctx.check(isSuccess(byPlan) && Number(byPlan.body.total) === 1, '按计划筛选命中 1 条', byPlan.body?.total);

    const cats = await ctx.api.get('/bugs/categories', { params: { project_id: ctx.pid } });
    const list = data(cats) || [];
    ctx.check(list.includes('长测界面') && list.includes('长测功能'), '分类清单包含长测分类', JSON.stringify(list));

    const del = await ctx.api.post('/bugs', { project_id: ctx.pid, title: 'LT Bug-待删除', type: '长测功能', status: 'open' });
    ctx.check(isSuccess(del), '创建待删除 Bug 成功', errorText(del));
    const id = data(del).id;
    const rm = await ctx.api.del(`/bugs/${id}`, { params: { project_id: ctx.pid } });
    ctx.check(isSuccess(rm), '删除 Bug 成功', errorText(rm));
    const gone = await ctx.api.get(`/bugs/${id}`, { params: { project_id: ctx.pid } });
    ctx.check(gone.status === 404, '删除后详情 404', gone.status);
  },

  ['LT-BUG-03']: async (ctx) => {
    const created = await ctx.api.post('/bugs', {
      project_id: ctx.pid, title: 'LT Bug-状态流转', type: '长测流转', severity: 'normal', status: 'open',
      description: '长测状态流转用例',
    });
    ctx.check(isSuccess(created), '创建 open 状态 Bug', errorText(created));
    const id = data(created).id;
    ctx.check(data(created).status === 'open', '初始状态 open', data(created).status);

    const fixing = await ctx.api.put(`/bugs/${id}`, { project_id: ctx.pid, status: 'in_progress' });
    ctx.check(isSuccess(fixing) && data(fixing).status === 'in_progress', '流转到 in_progress', data(fixing).status);

    const fixed = await ctx.api.put(`/bugs/${id}`, { project_id: ctx.pid, status: 'fixed' });
    ctx.check(isSuccess(fixed) && data(fixed).status === 'fixed', '流转到 fixed', data(fixed).status);

    const verified = await ctx.api.put(`/bugs/${id}`, { project_id: ctx.pid, status: 'verified' });
    ctx.check(isSuccess(verified) && data(verified).status === 'verified', '流转到 verified', data(verified).status);

    const closed = await ctx.api.put(`/bugs/${id}`, { project_id: ctx.pid, status: 'closed' });
    ctx.check(isSuccess(closed) && data(closed).status === 'closed', '流转到 closed', data(closed).status);

    const del = await ctx.api.del(`/bugs/${id}`, { params: { project_id: ctx.pid } });
    ctx.check(isSuccess(del), '删除流转 Bug', errorText(del));
  },
};
