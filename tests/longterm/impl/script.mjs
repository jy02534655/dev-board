// tests/longterm/impl/script.mjs — 测试脚本模块功能用例（注册、关联幂等、执行回写、删除级联）
import { isSuccess, errorText } from '../lib/http.mjs';
import { waitRun } from '../lib/seed.mjs';

const data = (r) => r.body?.data;

export const cases = {
  ['LT-SCR-01']: async (ctx) => {
    const created = await ctx.api.post('/scripts', {
      project_id: ctx.pid, name: 'LT 功能脚本-执行回写', type: 'e2e',
      command: `node -e "console.log('LT_FUNC_OK')"`, timeout: 30,
      description: '长测功能用例：执行与关联',
    });
    ctx.check(isSuccess(created), '注册脚本成功', errorText(created));
    const sid = data(created).id;
    ctx.shared.scriptF = sid;

    const list = await ctx.api.get('/scripts', { params: { project_id: ctx.pid, q: 'LT 功能脚本-执行回写' } });
    ctx.check(isSuccess(list) && Number(list.body.total) === 1, '脚本模糊搜索命中 1 条', list.body?.total);

    const link = await ctx.api.post('/links', {
      project_id: ctx.pid, script_id: sid, source_type: 'bug', source_id: ctx.bugFilter, relation_type: 'regression',
    });
    ctx.check(isSuccess(link), '创建脚本-Bug 关联成功', errorText(link));
    ctx.check(data(link).source_title === 'LT Bug-筛选目标', '关联返回源标题', data(link).source_title);
    ctx.check(data(link).script_name === 'LT 功能脚本-执行回写', '关联返回脚本名', data(link).script_name);

    const dup = await ctx.api.post('/links', {
      project_id: ctx.pid, script_id: sid, source_type: 'bug', source_id: ctx.bugFilter, relation_type: 'regression',
    });
    ctx.check(isSuccess(dup) && data(dup).id === data(link).id, '重复关联幂等（同一条）', data(dup)?.id);

    const bad = await ctx.api.post('/links', {
      project_id: ctx.pid, script_id: sid, source_type: 'bug', source_id: 'no-such-bug', relation_type: 'regression',
    });
    ctx.check(bad.status === 400, '关联不存在对象被拒绝（400）', bad.status);

    const runResp = await ctx.api.post(`/test-runs/run/${sid}`);
    ctx.check(isSuccess(runResp), '触发脚本执行成功', errorText(runResp));
    const run = await waitRun(ctx.api, ctx.pid, data(runResp).id);
    ctx.check(run.status === 'passed' && run.exit_code === 0, '脚本执行通过且退出码 0', `${run.status}/${run.exit_code}`);
    ctx.check(String(run.output || '').includes('LT_FUNC_OK'), '执行输出包含标记', String(run.output || '').slice(0, 200));

    const runs = await ctx.api.get('/test-runs', { params: { project_id: ctx.pid, script_id: sid } });
    ctx.check(isSuccess(runs) && Number(runs.body.total) >= 1, '测试记录按脚本过滤命中', runs.body?.total);
    ctx.check(data(runs)[0]?.script_name === 'LT 功能脚本-执行回写', '记录带脚本名', data(runs)[0]?.script_name);
  },

  ['LT-SCR-02']: async (ctx) => {
    const sid = ctx.shared.scriptF;
    ctx.check(Boolean(sid), '前置用例已创建脚本', sid);
    const links = await ctx.api.get('/links', { params: { project_id: ctx.pid, script_id: sid } });
    ctx.check(isSuccess(links) && Number(links.body.total) >= 1, '删除前存在关联', links.body?.total);
    const runs = await ctx.api.get('/test-runs', { params: { project_id: ctx.pid, script_id: sid } });
    ctx.check(isSuccess(runs) && Number(runs.body.total) >= 1, '删除前存在测试记录', runs.body?.total);

    const del = await ctx.api.del(`/scripts/${sid}`, { params: { project_id: ctx.pid } });
    ctx.check(isSuccess(del), '删除脚本成功', errorText(del));
    const gone = await ctx.api.get(`/scripts/${sid}`, { params: { project_id: ctx.pid } });
    ctx.check(gone.status === 404, '删除后脚本详情 404', gone.status);
    const links2 = await ctx.api.get('/links', { params: { project_id: ctx.pid, script_id: sid } });
    ctx.check(isSuccess(links2) && Number(links2.body.total) === 0, '关联已级联删除', links2.body?.total);
    const runs2 = await ctx.api.get('/test-runs', { params: { project_id: ctx.pid, script_id: sid } });
    ctx.check(isSuccess(runs2) && Number(runs2.body.total) === 0, '测试记录已级联删除', runs2.body?.total);
  },
};
