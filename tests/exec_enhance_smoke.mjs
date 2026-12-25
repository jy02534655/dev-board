// .temp/exec_enhance_smoke.mjs — 执行闭环增强冒烟（隔离临时项目，真实库零写入）
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import * as m from '../server/src/core/managers.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'db-smoke-'));
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
};

// 1. 建项目 + 注册脚本
const proj = m.createProject({ name: '冒烟项目', path: tmp });
if (proj.errors) { console.error('建项目失败', proj.errors); process.exit(1); }
const pid = proj.data.id;
// 无论成功/异常退出都注销临时项目，避免注册库残留“冒烟项目”重复项
const cleanup = () => {
  try { m.deleteProject(pid); } catch { /* ignore */ }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows 文件锁，忽略 */ }
};
process.on('exit', cleanup);

const script = m.createScript({
  project_id: pid, name: '回显脚本', type: 'other',
  command: 'node -e "console.log(\'hello stdout\'); console.error(\'hello stderr\'); process.exit(0)"',
  timeout: 30,
});
if (script.errors) { console.error('注册脚本失败', script.errors); process.exit(1); }
const sid = script.data.id;
console.log(`项目 ${pid} / 脚本 ${sid}`);

// 2. 执行
const runRes = m.runScript(sid, { trigger_source: 'ui', confirm: true });
if (runRes.errors) { console.error('执行失败', runRes.errors); process.exit(1); }
const runId = runRes.data.id;
console.log(`run ${runId} status=${runRes.data.status}`);

// 3. 等待终态
const deadline = Date.now() + 15000;
let run = runRes.data;
while (Date.now() < deadline) {
  await new Promise((r) => setTimeout(r, 300));
  run = m.getTestRun(runId).data;
  if (!['running', 'queued', 'retrying'].includes(run.status)) break;
}
ok('执行到终态', !['running', 'queued', 'retrying'].includes(run.status), `status=${run.status}`);
ok('退出码 0', run.exit_code === 0, `exit=${run.exit_code}`);
ok('状态 passed', run.status === 'passed', `status=${run.status}`);
ok('duration_ms 已写', run.duration_ms > 0, `dur=${run.duration_ms}`);
ok('trigger_source=ui', run.trigger_source === 'ui', run.trigger_source);
ok('summary 已写', !!run.summary, JSON.stringify(run.summary || {}).slice(0, 80));
ok('log_path 已写', !!run.log_path, run.log_path);
const summaryObj = typeof run.summary === 'string' ? (() => { try { return JSON.parse(run.summary); } catch { return {}; } })() : (run.summary || {});
console.log('  one_liner:', summaryObj.one_liner);

// 4. 列表瘦身：默认无 output
const list = m.listTestRuns({ projectId: pid });
ok('列表默认无 output', list.list.every((r) => r.output === undefined), 'output 泄漏');
const listFull = m.listTestRuns({ projectId: pid, includeOutput: true });
ok('include_output=1 有 output', listFull.list.some((r) => r.output !== undefined));

// 5. getExecution
const exec = m.getExecution(runId);
ok('getExecution 返回 one_liner', !!exec.data?.one_liner, JSON.stringify(exec.data).slice(0, 80));

// 6. getExecutionLogs
const logs = m.getExecutionLogs(runId, { tail: 50 });
ok('日志含 hello stdout', logs.data.text.includes('hello stdout'), logs.data.text.slice(0, 80));

// 7. 失败脚本 + 重试策略
const failScript = m.createScript({
  project_id: pid, name: '失败脚本', type: 'other',
  command: 'node -e "process.exit(3)"', timeout: 30,
  retry_policy: { max_attempts: 2, backoff_ms: 200, retry_on: [3] },
});
const failRun = m.runScript(failScript.data.id, { trigger_source: 'ui', confirm: true });
console.log(`fail run ${failRun.data.id} status=${failRun.data.status}`);
// 等待重试完成（最多 ~3s）
let fr = failRun.data;
for (let i = 0; i < 40; i++) {
  await new Promise((r) => setTimeout(r, 200));
  fr = m.getTestRun(failRun.data.id).data;
  if (!['running', 'queued', 'retrying'].includes(fr.status)) break;
}
ok('重试最终 failed', fr.status === 'failed', `status=${fr.status}`);
ok('重试 attempt=2', fr.attempt === 2, `attempt=${fr.attempt}`);

// 8. 白名单外退出码不重试
const noRetry = m.createScript({
  project_id: pid, name: '不重试脚本', type: 'other',
  command: 'node -e "process.exit(7)"', timeout: 30,
  retry_policy: { max_attempts: 3, backoff_ms: 100, retry_on: [3] },
});
const nrRun = m.runScript(noRetry.data.id, { trigger_source: 'ui', confirm: true });
let nr = nrRun.data;
for (let i = 0; i < 20; i++) {
  await new Promise((r) => setTimeout(r, 150));
  nr = m.getTestRun(nrRun.data.id).data;
  if (!['running', 'queued', 'retrying'].includes(nr.status)) break;
}
ok('白名单外不重试 attempt=1', nr.attempt === 1, `attempt=${nr.attempt}`);
ok('白名单外已到终态', !['running', 'queued', 'retrying'].includes(nr.status), `status=${nr.status}`);

// 9. 对比（先跑第二次，才有 prev 基线）
const run2 = m.runScript(sid, { trigger_source: 'ui', confirm: true });
let r2 = run2.data;
for (let i = 0; i < 40; i++) {
  await new Promise((r) => setTimeout(r, 300));
  r2 = m.getTestRun(run2.data.id).data;
  if (!['running', 'queued', 'retrying'].includes(r2.status)) break;
}
const cmp = m.compareRuns(run2.data.id, { base: 'prev' });
ok('对比有基线', !cmp.errors, JSON.stringify(cmp.errors || {}));
ok('对比 exit_changed', cmp.data?.exit_changed === false, JSON.stringify(cmp.data).slice(0, 80));

// 10. 重放（hash 一致）
const replay = m.replayRun(runId, { confirm: true });
if (replay.errors) ok('重放成功', false, JSON.stringify(replay.errors));
else {
  ok('重放触发', replay.data && !replay.errors, JSON.stringify(replay.data).slice(0, 80));
  // 等重放结束
  if (replay.data?.id) {
    let rp = replay.data;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 300));
      rp = m.getTestRun(replay.data.id).data;
      if (!['running', 'queued', 'retrying'].includes(rp.status)) break;
    }
    ok('重放到终态', !['running', 'queued', 'retrying'].includes(rp.status), `status=${rp.status}`);
  }
}

// 11. 入站触发 token
const token = m.registerTriggerToken(pid);
const trig = m.triggerRun(sid, { token });
ok('入站触发成功', !trig.errors && trig.data, JSON.stringify(trig.errors || trig.data).slice(0, 80));

// 12. 参数 schema + profile
const schemaScript = m.createScript({
  project_id: pid, name: 'schema脚本', type: 'other',
  command: 'node -e "console.log(JSON.stringify(process.argv.slice(1)))"', timeout: 30,
  params: {}, params_schema: [{ name: '--env', type: 'enum', enum: ['test', 'prod'], default: 'test' }],
  profiles: [{ id: 'p1', name: '测试环境', params: { '--env': 'test' }, is_default: true }],
});
const profRun = m.runScript(schemaScript.data.id, { profile: 'p1', confirm: true });
ok('profile 触发', !profRun.errors, JSON.stringify(profRun.errors || {}).slice(0, 80));

// 13. Host/开关相关函数存在性
ok('getNotifyFailureCount 存在', typeof m.getNotifyFailureCount === 'function');
ok('startScheduleTick 存在', typeof m.startScheduleTick === 'function');

// 14. 清理临时项目（交给 exit 钩子统一执行，异常退出也会注销）
cleanup();

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
process.exit(fail ? 1 : 0);
