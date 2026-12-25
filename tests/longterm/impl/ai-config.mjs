// tests/longterm/impl/ai-config.mjs — AI 设置功能用例（脱敏、校验、隔离目录保存/切换）
import fs from 'node:fs';
import { isSuccess, errorText } from '../lib/http.mjs';

const data = (r) => r.body?.data;

export const cases = {
  ['LT-AI-01']: async (ctx) => {
    const status = await ctx.api.get('/ai/status');
    ctx.check(isSuccess(status) && data(status).configured === true, 'AI 状态可用（隔离配置已就绪）', errorText(status));

    const cfg = await ctx.api.get('/ai/config');
    ctx.check(isSuccess(cfg), '读取 AI 配置成功', errorText(cfg));
    ctx.check(data(cfg).active === 'lt-model', '当前模型为种子模型', data(cfg).active);
    const seed = (data(cfg).models || []).find((m) => m.id === 'lt-model');
    ctx.check(seed?.api_key === '***', 'API Key 已脱敏', seed?.api_key);

    const bad = await ctx.api.post('/ai/config', { models: 'bad' });
    ctx.check(bad.status === 400, 'models 非数组被拒绝（400）', bad.status);

    const saved = await ctx.api.post('/ai/config', {
      active: 'lt-model-2',
      models: [
        { id: 'lt-model', name: '长测模型', base_url: 'http://127.0.0.1:9', api_key: '***', model: 'lt-model' },
        { id: 'lt-model-2', name: '长测模型2', base_url: 'http://127.0.0.1:9', api_key: 'lt-secret-2', model: 'lt-model-2' },
      ],
    });
    ctx.check(isSuccess(saved) && data(saved).active === 'lt-model-2', '保存隔离配置并切换成功', errorText(saved));
    const cfg2 = await ctx.api.get('/ai/config');
    ctx.check((data(cfg2).models || []).length === 2, '配置含两个模型', (data(cfg2).models || []).length);
    const m2 = (data(cfg2).models || []).find((m) => m.id === 'lt-model-2');
    ctx.check(m2?.api_key === '***', '新模型 Key 也脱敏', m2?.api_key);

    const switched = await ctx.api.post('/ai/config/active', { id: 'lt-model-2' });
    ctx.check(isSuccess(switched), '切换当前模型成功', errorText(switched));
    const st2 = await ctx.api.get('/ai/status');
    ctx.check(data(st2).active === 'lt-model-2', '状态反映新当前模型', data(st2).active);
    const badSwitch = await ctx.api.post('/ai/config/active', { id: 'no-such-model' });
    ctx.check(badSwitch.status === 400, '切换不存在模型被拒绝（400）', badSwitch.status);

    const badExtract = await ctx.api.post('/ai/extract', { entity: 'bug', project_id: ctx.pid, text: '' });
    ctx.check(badExtract.status === 400, 'AI 抽取空文本被拒绝（400，不调用模型）', badExtract.status);

    if (ctx.realAiConfig) {
      const after = fs.existsSync(ctx.realAiConfig) ? fs.statSync(ctx.realAiConfig) : null;
      const before = ctx.realAiConfigBefore;
      if (before && after) {
        ctx.check(before.mtimeMs === after.mtimeMs && before.size === after.size, '真实 server/config/ai-config.json 未被写入', `${before.mtimeMs}/${before.size} → ${after.mtimeMs}/${after.size}`);
      } else if (!before && !after) {
        ctx.check(true, '真实 AI 配置不存在且未被创建');
      } else {
        ctx.fail('真实 AI 配置状态被改变', `${before ? '存在' : '不存在'} → ${after ? '存在' : '不存在'}`);
      }
    } else {
      ctx.note('未提供真实 AI 配置快照，跳过真实配置零写入断言');
    }
  },
};
