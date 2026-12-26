// tests/longterm/impl/testrun.mjs — 测试记录模块功能用例（列表瘦身、详情、日志、对比）
import { isSuccess, errorText } from '../lib/http.mjs';
import { waitRun } from '../lib/seed.mjs';

const data = (r) => r.body?.data;

export const cases = {
  ['LT-RUN-01']: async (ctx) => {
    const all = await ctx.api.get('/test-runs', { params: { project_id: ctx.pid } });
    ctx.check(isSuccess(all) && Number(all.body.total) >= 1, '测试记录列表非空', all.body?.total);
    ctx.check(data(all).every((x) => !('output' in x)), '列表默认不返回 output（瘦身）', JSON.stringify(Object.keys(data(all)[0] || {})));

    const passed = await ctx.api.get('/test-runs', { params: { project_id: ctx.pid, status: 'passed', kind: 'script' } });
    ctx.check(isSuccess(passed) && Number(passed.body.total) >= 1, '状态+类型筛选命中', passed.body?.total);
    const byScript = await ctx.api.get('/test-runs', { params: { project_id: ctx.pid, script_id: ctx.scriptRun } });
    ctx.check(isSuccess(byScript) && Number(byScript.body.total) >= 1, '按脚本筛选命中', byScript.body?.total);

    const page1 = await ctx.api.get('/test-runs', { params: { project_id: ctx.pid, page: 1, limit: 1 } });
    ctx.check(isSuccess(page1) && data(page1).length === 1 && Number(page1.body.total) >= 1, '分页 limit=1 生效', `${data(page1)?.length}/${page1.body?.total}`);
    ctx.check(page1.body.paginated === true, '分页标记 paginated=true', page1.body?.paginated);

    const runId = ctx.runUI;
    const detail = await ctx.api.get(`/test-runs/${runId}`, { params: { project_id: ctx.pid } });
    ctx.check(isSuccess(detail) && String(data(detail).output || '').includes('LT_RUN_OK'), '详情含完整输出', String(data(detail)?.output || '').slice(0, 120));
    const log = await ctx.api.get(`/test-runs/${runId}/log`, { params: { project_id: ctx.pid } });
    ctx.check(log.status === 200 && log.text.includes('LT_RUN_OK'), '日志文件包含执行输出', `${log.status} ${log.text.slice(0, 80)}`);

    // 再执行一次，构造可对比的上一轮记录
    const runResp = await ctx.api.post(`/test-runs/run/${ctx.scriptRun}`);
    ctx.check(isSuccess(runResp), '再次执行脚本成功', errorText(runResp));
    const second = await waitRun(ctx.api, ctx.pid, data(runResp).id);
    ctx.check(second.status === 'passed', '第二次执行通过', second.status);
    const cmp = await ctx.api.get(`/test-runs/${second.id}/compare`, { params: { project_id: ctx.pid, base: 'prev' } });
    ctx.check(isSuccess(cmp) && data(cmp).base?.id && data(cmp).target?.id, '历史对比返回 base/target', errorText(cmp));
    ctx.check(data(cmp).base.id !== data(cmp).target.id, '对比对象不同轮次', `${data(cmp)?.base?.id} vs ${data(cmp)?.target?.id}`);
  },

  ['LT-RUN-02']: async (ctx) => {
    const script = await ctx.api.post('/scripts', {
      project_id: ctx.pid, name: 'LT 脚本-状态流转', type: 'e2e',
      command: `node -e "console.log('LT_RUN_FLOW_OK')"`, timeout: 30,
      description: '长测：状态流转用例',
    });
    ctx.check(isSuccess(script), '注册状态流转脚本', errorText(script));
    const sid = data(script).id;

    const runResp = await ctx.api.post(`/test-runs/run/${sid}`);
    ctx.check(isSuccess(runResp), '触发执行成功', errorText(runResp));
    const runId = data(runResp).id;

    const running = await ctx.api.get(`/test-runs/${runId}`, { params: { project_id: ctx.pid } });
    ctx.check(isSuccess(running), '执行中可查询', errorText(running));

    const final = await waitRun(ctx.api, ctx.pid, runId);
    ctx.check(final.status === 'passed', '终态 passed', final.status);
    ctx.check(final.exit_code === 0, '退出码 0', final.exit_code);
    ctx.check(Boolean(final.finished_at), 'finished_at 已写入', final.finished_at);
    ctx.check(Number(final.duration_ms) >= 0, 'duration_ms 已写入', final.duration_ms);
    ctx.check(String(final.output || '').includes('LT_RUN_FLOW_OK'), 'output 包含标记', String(final.output || '').slice(0, 200));

    const del = await ctx.api.del(`/scripts/${sid}`, { params: { project_id: ctx.pid } });
    ctx.check(isSuccess(del), '删除状态流转脚本', errorText(del));
  },
};
