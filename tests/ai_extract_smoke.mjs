// tests/ai_extract_smoke.mjs — AI 抽取意图分流与 JSON 容错冒烟（stub fetch，不访问真实模型）
// 覆盖：纯文本回复降级为对话回答 / intent=chat 不出字段 / intent=intake 解析字段 / Markdown 围栏恢复
process.env.DEVBOARD_AI_BASE_URL = 'http://stub.local/v1';
process.env.DEVBOARD_AI_API_KEY = 'stub-key';
process.env.DEVBOARD_AI_MODEL = 'stub-model';

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// 必须在写入 stub 环境变量后再动态导入 ai.js（ESM 静态 import 会先于本模块体求值）
const { askStructured, extractRequirement, extractBug } = await import('../server/src/core/ai.js');
const m = await import('../server/src/core/managers.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
};

// 用真实模型配置绕过：直接给 aiConfig 一个已配置模型（env 已设置，resolve() 走 env 回退即可）
let stubContent = '';
global.fetch = async () => ({
  ok: true,
  json: async () => ({ choices: [{ message: { content: stubContent } }] }),
});

// 1. 纯文本回复（用户提问场景，弱模型不给 JSON）→ 降级为对话回答，不报错
stubContent = '目前共有 11 条需求，其中 7 条未关联计划，主要原因是这些需求还在评审阶段，尚未制定开发计划。';
const r1 = await extractRequirement({ projectId: null, text: '现在为什么很多需求没有关联计划' });
ok('纯文本回复不报错', r1.ok === true, JSON.stringify(r1).slice(0, 160));
ok('纯文本降级为对话回答', r1.ok && r1.data?.intent === 'chat' && r1.data?.ready === false && String(r1.data?.response || '').includes('未关联计划'), JSON.stringify(r1.data || {}).slice(0, 160));

// 2. intent=chat 的合法 JSON → 不带字段
stubContent = JSON.stringify({ intent: 'chat', response: '当前共有 3 条计划在进行中。', ready: false });
const r2 = await extractRequirement({ projectId: null, text: '现在有多少计划在进行？' });
ok('intent=chat 正常解析', r2.ok && r2.data?.intent === 'chat' && r2.data?.ready === false && !('title' in (r2.data || {})), JSON.stringify(r2.data || {}).slice(0, 160));

// 3. intent=intake ready=true → 字段齐全
stubContent = JSON.stringify({
  intent: 'intake', response: '已理解，这是登录功能的崩溃问题。', ready: true,
  title: '登录后崩溃', type: '界面', severity: 'high',
  description: '点击登录按钮后客户端崩溃', steps: '输入账号密码→点击登录', expected: '进入主界面', actual: '客户端闪退',
});
const r3 = await extractBug({ projectId: null, text: '登录界面点击登录按钮后客户端崩溃，预期进入主界面' });
ok('intake 意图解析字段', r3.ok && r3.data?.intent === 'intake' && r3.data?.ready === true && r3.data?.title === '登录后崩溃', JSON.stringify(r3.data || {}).slice(0, 160));

// 4. Markdown 围栏包裹的 JSON → 恢复
stubContent = '```json\n{"intent":"intake","response":"理解了","ready":false}\n```';
const r4 = await extractBug({ projectId: null, text: '描述一个问题' });
ok('围栏 JSON 可恢复', r4.ok && r4.data?.intent === 'intake' && r4.data?.ready === false, JSON.stringify(r4.data || {}).slice(0, 120));

// 5. allowTextFallback=false（意见/更新草稿等旧路径）保持原报错行为
stubContent = '这段是纯文本意见';
const r5 = await askStructured({ system: 's', user: 'u', schemaHint: '{"opinion":"string"}', allowTextFallback: false });
ok('旧路径解析失败仍报错', r5.ok === false && String(r5.message || '').includes('无法解析为 JSON'), JSON.stringify(r5).slice(0, 120));

// 6. 详情页问答：当前记录上下文注入（隔离临时项目）
let capturedBody = null;
global.fetch = async (_url, opts = {}) => {
  try { capturedBody = JSON.parse(opts.body || '{}'); } catch { capturedBody = null; }
  return { ok: true, json: async () => ({ choices: [{ message: { content: stubContent } }] }) };
};
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'db-aictx-'));
const proj = m.createProject({ name: 'AI上下文冒烟', path: tmpDir });
if (proj.errors) { console.error('建项目失败', proj.errors); process.exit(1); }
const bug = m.createBug({
  project_id: proj.data.id, title: '登录后崩溃', type: '界面', severity: 'high',
  status: 'open', description: '点击登录按钮后客户端闪退',
});
if (bug.errors) { console.error('建 Bug 失败', bug.errors); process.exit(1); }
stubContent = JSON.stringify({ intent: 'chat', response: '该 Bug 当前无关联计划。', ready: false });
const r6 = await extractBug({ projectId: proj.data.id, text: '这个 Bug 关联的计划是什么状态？', recordId: bug.data.id });
ok('记录问答不报错', r6.ok === true, JSON.stringify(r6).slice(0, 160));
const sentText = JSON.stringify(capturedBody?.messages || []);
ok('注入当前记录上下文', sentText.includes('【当前记录') && sentText.includes('登录后崩溃') && sentText.includes('这个 Bug 关联的计划是什么状态？'), sentText.slice(-300));
ok('记录上下文含详情页提示', sentText.includes('详情页对话'), sentText.slice(-300));
try { m.deleteProject(proj.data.id); } catch { /* ignore */ }
try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* Windows 文件锁，忽略 */ }

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
process.exit(fail ? 1 : 0);
