// tests/longterm/impl/category.mjs — 分类管理功能用例（盘点、重命名、删除联动）
import { isSuccess, errorText } from '../lib/http.mjs';

const data = (r) => r.body?.data;
const group = (groups, entity) => (groups || []).find((g) => g.entity === entity);

export const cases = {
  ['LT-CAT-01']: async (ctx) => {
    const r = await ctx.api.get('/categories', { params: { project_id: ctx.pid } });
    ctx.check(isSuccess(r), '分类盘点成功', errorText(r));
    const groups = data(r) || [];
    ctx.check(groups.length >= 3, '返回 plan/bug/doc 三组', groups.map((g) => g.entity).join(','));
    const planGroup = group(groups, 'plan');
    const bugGroup = group(groups, 'bug');
    const docGroup = group(groups, 'doc');
    ctx.check(Boolean(planGroup?.items?.find((x) => x.name === '长测分类' && x.count >= 2)), '计划分类含长测分类×2', JSON.stringify(planGroup?.items));
    ctx.check(Boolean(bugGroup?.items?.find((x) => x.name === '长测界面')), 'Bug 分类含长测界面', JSON.stringify(bugGroup?.items));
    ctx.check(Boolean(docGroup?.items?.find((x) => x.name === '测试报告')), '文档分类含测试报告', JSON.stringify(docGroup?.items));

    const renamed = await ctx.api.put('/categories/rename', {
      project_id: ctx.pid, entity: 'plan', old_name: '长测分类', new_name: '长测分类-改',
    });
    ctx.check(isSuccess(renamed) && Number(data(renamed).updated) >= 2, '重命名计划分类成功', errorText(renamed));
    const plan = await ctx.api.get(`/plans/${ctx.planFilter}`, { params: { project_id: ctx.pid } });
    ctx.check(data(plan)?.category === '长测分类-改', '计划分类已联动更新', data(plan)?.category);
    const cats = await ctx.api.get('/plans/categories', { params: { project_id: ctx.pid } });
    ctx.check((data(cats) || []).includes('长测分类-改') && !(data(cats) || []).includes('长测分类'), '分类清单同步', JSON.stringify(data(cats)));

    const back = await ctx.api.put('/categories/rename', {
      project_id: ctx.pid, entity: 'plan', old_name: '长测分类-改', new_name: '长测分类',
    });
    ctx.check(isSuccess(back), '分类名称恢复成功', errorText(back));

    const badEntity = await ctx.api.put('/categories/rename', {
      project_id: ctx.pid, entity: 'nope', old_name: 'a', new_name: 'b',
    });
    ctx.check(badEntity.status === 400, '非法实体被拒绝（400）', badEntity.status);

    const req = await ctx.api.post('/requirements', {
      project_id: ctx.pid, id: 'REQ-LT-CAT-FUNC-001', kind: 'requirement', section: '补充需求',
      title: 'LT 功能需求-分类用例', status: '有效', basis: '长测分类用例', impl_status: '',
    });
    ctx.check(isSuccess(req), '创建分类用例需求', errorText(req));
    const planCat = await ctx.api.post('/plans', {
      project_id: ctx.pid, title: 'LT 功能计划-待删分类', category: '长测待删分类',
      priority: 'P3', status: 'planning', requirement_ids: ['REQ-LT-CAT-FUNC-001'],
      config: { summary: '分类删除用例', test_cases: [{ id: 'TC-CAT-1', name: '分类' }] },
    });
    ctx.check(isSuccess(planCat), '创建带待删分类的计划', errorText(planCat));
    const planCatId = data(planCat).id;

    const cleared = await ctx.api.del('/categories', { params: { project_id: ctx.pid, entity: 'plan', name: '长测待删分类' } });
    ctx.check(isSuccess(cleared) && Number(data(cleared).cleared) >= 1, '删除分类成功', errorText(cleared));
    const after = await ctx.api.get(`/plans/${planCatId}`, { params: { project_id: ctx.pid } });
    ctx.check(!data(after)?.category, '计划分类字段已清空', data(after)?.category);

    const delPlan = await ctx.api.del(`/plans/${planCatId}`, { params: { project_id: ctx.pid } });
    ctx.check(isSuccess(delPlan), '删除分类用例计划成功', errorText(delPlan));
    const delReq = await ctx.api.del('/requirements/REQ-LT-CAT-FUNC-001', { params: { project_id: ctx.pid } });
    ctx.check(isSuccess(delReq), '删除分类用例需求成功', errorText(delReq));
  },
};
