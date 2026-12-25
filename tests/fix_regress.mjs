// tests/fix_regress.mjs — 评审修复项回归（隔离临时项目，真实库零写入）
// 覆盖：敏感参数脱敏（输出/DB/日志/重放）、通知终态、重试占位与互斥、入站幂等与令牌吊销
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import * as m from '../server/src/core/managers.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'db-fix-'));
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
};
const waitFinal = async (runId, timeout = 15000) => {
  const deadline = Date.now() + timeout;
  let run = m.getTestRun(runId).data;
  while (Date.now() < deadline && ['running', 'queued', 'retrying'].includes(run.status)) {
    await new Promise((r) => setTimeout(r, 100));
    run = m.getTestRun(runId).data;
  }
  return run;
};

const proj = m.createProject({ name: '修复回归', path: tmp });
if (proj.errors) { console.error('建项目失败', proj.errors); process.exit(1); }
const pid = proj.data.id;
// 无论成功/异常退出都注销临时项目，避免注册库残留“修复回归”重复项
const cleanup = () => {
  try { m.deleteProject(pid); } catch { /* ignore */ }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows 文件锁，忽略 */ }
};
process.on('exit', cleanup);

// ── 1. 敏感参数：输出 / DB / 日志 / 重放 ──
const SECRET = 'S3cr3t!Value';
const sec = m.createScript({
  project_id: pid, name: '密钥脚本', type: 'other',
  command: 'node -e "console.log(process.argv.slice(1).join(\' \'))"',
  params: { token: SECRET }, secret_params: ['token'], timeout: 30,
});
if (sec.errors) { console.error('注册密钥脚本失败', sec.errors); process.exit(1); }
const secRun = await waitFinal(m.runScript(sec.data.id).data.id);
const secRow = m.getTestRun(secRun.id).data;
const secLog = fs.existsSync(secRun.log_path) ? fs.readFileSync(secRun.log_path, 'utf8') : '';
ok('敏感参数：运行成功', secRun.status === 'passed', JSON.stringify(secRun).slice(0, 200));
ok('敏感参数：DB 记录脱敏', !JSON.stringify(secRow).includes(SECRET));
ok('敏感参数：日志文件脱敏', !secLog.includes(SECRET), secLog.slice(0, 200));
ok('敏感参数：输出保留遮蔽标记', String(secRow.output || '').includes('***'));
const replayMissing = m.replayRun(secRun.id, { confirm: true });
ok('敏感参数：重放缺少敏感参数被拒绝', !!replayMissing.errors && replayMissing.errors.some((e) => String(e.field).includes('token')));
const replayOk = m.replayRun(secRun.id, { confirm: true, params: { token: SECRET } });
ok('敏感参数：重放补全敏感参数可执行', !replayOk.errors && !!replayOk.data?.id, JSON.stringify(replayOk.errors || {}));
if (replayOk.data?.id) await waitFinal(replayOk.data.id);

// ── 2. 终态通知：failure 不因 passed 触发，failed 携带真实终态 ──
const received = [];
const srv = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => { try { received.push(JSON.parse(body)); } catch { /* ignore */ } res.writeHead(200); res.end('ok'); });
});
await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
const notifyUrl = `http://127.0.0.1:${srv.address().port}/hook`;
const notifyBase = { enabled: true, url: notifyUrl, on: 'failure' };
const passScript = m.createScript({
  project_id: pid, name: '通知-成功', type: 'other', command: 'node -e "process.exit(0)"',
  timeout: 30, notify: notifyBase,
});
const failScript = m.createScript({
  project_id: pid, name: '通知-失败', type: 'other', command: 'node -e "process.exit(2)"',
  timeout: 30, notify: notifyBase,
});
if (passScript.errors || failScript.errors) { console.error('通知脚本注册失败', passScript.errors || failScript.errors); process.exit(1); }
await waitFinal(m.runScript(passScript.data.id).data.id);
await new Promise((r) => setTimeout(r, 400));
ok('通知：成功任务不触发 failure 通知', received.length === 0, JSON.stringify(received));
const failRun = await waitFinal(m.runScript(failScript.data.id).data.id);
await new Promise((r) => setTimeout(r, 500));
const last = received[received.length - 1];
ok('通知：失败任务触发 failure 通知', received.length === 1 && last?.run?.id === failRun.id, JSON.stringify(received));
ok('通知：payload 为最终状态', last?.run?.status === 'failed' && last?.run?.exit_code === 2, JSON.stringify(last?.run || {}));
await new Promise((resolve) => srv.close(resolve));

// ── 3. 重试占位：retrying 期间同脚本跳过、其它脚本排队 ──
const retryScript = m.createScript({
  project_id: pid, name: '重试脚本', type: 'other', command: 'node -e "process.exit(3)"',
  timeout: 30, retry_policy: { max_attempts: 2, backoff_ms: 800, retry_on: [3] },
});
const otherScript = m.createScript({
  project_id: pid, name: '其它脚本', type: 'other', command: 'node -e "console.log(\'other done\')"', timeout: 30,
});
if (retryScript.errors || otherScript.errors) { console.error('重试脚本注册失败', retryScript.errors || otherScript.errors); process.exit(1); }
const retryRun = m.runScript(retryScript.data.id);
if (retryRun.errors) { console.error('重试脚本启动失败', retryRun.errors); process.exit(1); }
// 等到进入 retrying（第一次失败后的退避窗口）
let cur = m.getTestRun(retryRun.data.id).data;
const rDeadline = Date.now() + 5000;
while (Date.now() < rDeadline && cur.status !== 'retrying') {
  await new Promise((r) => setTimeout(r, 30));
  cur = m.getTestRun(retryRun.data.id).data;
}
ok('重试：进入 retrying 状态', cur.status === 'retrying', cur.status);
const dupWhileRetry = m.runScript(retryScript.data.id);
ok('重试：retrying 期间同脚本被跳过', dupWhileRetry.data?.status === 'skipped', JSON.stringify(dupWhileRetry).slice(0, 160));
const otherWhileRetry = m.runScript(otherScript.data.id);
ok('重试：retrying 期间其它脚本排队', otherWhileRetry.data?.status === 'queued', JSON.stringify(otherWhileRetry).slice(0, 160));
const finalRetry = await waitFinal(retryRun.data.id, 10000);
ok('重试：最终 failed 且 attempt=2', finalRetry.status === 'failed' && finalRetry.attempt === 2, `${finalRetry.status}/${finalRetry.attempt}`);
if (otherWhileRetry.data?.id) {
  const otherFinal = await waitFinal(otherWhileRetry.data.id, 10000);
  ok('重试：排队任务在重试结束后执行', otherFinal.status === 'passed', otherFinal.status);
}

// ── 4. 入站触发：幂等键命中不重复执行；吊销后拒绝 ──
const trigScript = m.createScript({
  project_id: pid, name: '触发脚本', type: 'other', command: 'node -e "console.log(\'trig\')"', timeout: 30,
});
const token = m.registerTriggerToken(pid);
const t1 = m.triggerRun(trigScript.data.id, { token, idempotencyKey: 'idem-fix-1' });
const t2 = m.triggerRun(trigScript.data.id, { token, idempotencyKey: 'idem-fix-1' });
ok('触发：首次成功创建执行', !t1.errors && !!t1.data?.id, JSON.stringify(t1.errors || {}));
ok('触发：同幂等键返回同一记录', !t2.errors && t2.data?.id === t1.data?.id, JSON.stringify(t2.errors || t2.data?.id));
if (t1.data?.id) await waitFinal(t1.data.id);
const rev = m.revokeTriggerToken(token, pid);
ok('触发：令牌可吊销', !rev.errors && rev.data?.revoked === true);
const t3 = m.triggerRun(trigScript.data.id, { token, idempotencyKey: 'idem-fix-2' });
ok('触发：吊销后拒绝', !!t3.errors && t3.errors[0]?.field === 'token', JSON.stringify(t3.errors || t3.data));

// ── 5. 调度语义与门控策略 ──
const schedEvery = m.parseSchedule({ kind: 'every', minutes: 30 });
ok('调度：every 未到间隔不重复触发', schedEvery && m.scheduleDue(schedEvery, new Date(2026, 11, 25, 10, 10), '2026-12-25 10:00') === false);
ok('调度：every 到间隔触发', schedEvery && m.scheduleDue(schedEvery, new Date(2026, 11, 25, 10, 30), '2026-12-25 10:00') === true);
const cronA = m.parseSchedule({ kind: 'cron', expr: '5/10 * * * *' });
ok('调度：cron n/step 从 n 起算', !!cronA && m.scheduleDue(cronA, new Date(2026, 11, 25, 10, 25), '') === true);
const cronB = m.parseSchedule({ kind: 'cron', expr: '10-30/5 * * * *' });
ok('调度：cron range/step 按起点对齐', !!cronB && m.scheduleDue(cronB, new Date(2026, 11, 25, 10, 25), '') === true);
ok('调度：非法 daily 被解析拒绝', m.parseSchedule({ kind: 'daily', at: '25:99' }) === null);
ok('调度：非法 cron 被解析拒绝', m.parseSchedule({ kind: 'cron', expr: '61 * * * *' }) === null);
const badSched = m.createScript({ project_id: pid, name: '坏调度', type: 'other', command: 'node -e "0"', schedule: { kind: 'every', minutes: 0 } });
ok('校验：非法 schedule 返回字段级错误', !!badSched.errors && badSched.errors.some((e) => e.field === 'schedule.minutes'), JSON.stringify(badSched.errors || {}));
const gated = m.createScript({ project_id: pid, name: '门控脚本', type: 'other', command: 'node -e "process.exit(0)"', timeout: 30, gate: 'confirm' });
const gatedRun = m.runScript(gated.data.id, { trigger_source: 'schedule', confirm: true, confirm_note: 'auto' });
ok('门控：调度自动触发 gate=confirm 被拒绝', !!gatedRun.errors && gatedRun.errors[0]?.field === 'gate', JSON.stringify(gatedRun.errors || {}));

// 清理（由 exit 钩子统一执行，异常退出也会注销）
cleanup();

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
process.exit(fail ? 1 : 0);
