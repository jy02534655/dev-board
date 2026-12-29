// tests/fix_regress.mjs — 评审修复项回归（隔离临时项目，真实库零写入）
// 覆盖：敏感参数脱敏（输出/DB/日志/重放）、通知终态、重试占位与互斥、入站幂等与令牌吊销
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import * as m from '../server/src/core/managers.js';
import * as lw from '../server/src/core/libraryWrite.js';
import { DatabaseSync } from 'node:sqlite';
import { getProjectDb, pRun, ensureSchema } from '../server/src/core/db.js';
import { linkPlanRequirements } from '../server/src/core/closure.js';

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
const extraProjects = [];
const extraTmp = [];
// 无论成功/异常退出都注销临时项目，避免注册库残留“修复回归”重复项
const cleanup = () => {
  for (const id of [pid, ...extraProjects]) {
    try { m.deleteProject(id); } catch { /* ignore */ }
  }
  for (const dir of [tmp, ...extraTmp]) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* Windows 文件锁，忽略 */ }
  }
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
const secRow = m.getTestRun(secRun.id, undefined, true).data;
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
// SSRF 防护：默认拒绝内网 / 回环 webhook（保存时校验层同步拒绝）；本机回环测试服务器走主机白名单显式放行
const savedAllowHosts = process.env.DEVBOARD_NOTIFY_ALLOW_HOSTS;
const savedAllowPrivate = process.env.DEVBOARD_NOTIFY_ALLOW_PRIVATE;
delete process.env.DEVBOARD_NOTIFY_ALLOW_HOSTS;
delete process.env.DEVBOARD_NOTIFY_ALLOW_PRIVATE;
const blockedNotify = m.createScript({
  project_id: pid, name: '通知-内网被拒', type: 'other', command: 'node -e "process.exit(0)"',
  timeout: 30, notify: notifyBase,
});
ok('通知：默认拒绝内网 / 回环 webhook 地址（SSRF 防护）',
  !!blockedNotify.errors && blockedNotify.errors[0]?.field === 'notify.url' && !blockedNotify.data,
  JSON.stringify(blockedNotify.errors || blockedNotify.data || {}).slice(0, 200));
const blockedMeta = m.createScript({
  project_id: pid, name: '通知-元数据被拒', type: 'other', command: 'node -e "process.exit(0)"',
  timeout: 30, notify: { enabled: true, url: 'http://169.254.169.254/latest/meta-data/', on: 'failure' },
});
ok('通知：拒绝云元数据地址（169.254.169.254）',
  !!blockedMeta.errors && blockedMeta.errors[0]?.field === 'notify.url',
  JSON.stringify(blockedMeta.errors || blockedMeta.data || {}).slice(0, 200));
process.env.DEVBOARD_NOTIFY_ALLOW_HOSTS = '127.0.0.1';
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

// 通知：302 重定向不跟随（防公网地址 302 跳到内网目标）
const redirectSrv = http.createServer((req, res) => { res.writeHead(302, { location: notifyUrl }); res.end(); });
await new Promise((resolve) => redirectSrv.listen(0, '127.0.0.1', resolve));
const redirectScript = m.createScript({
  project_id: pid, name: '通知-重定向', type: 'other', command: 'node -e "process.exit(2)"', timeout: 30,
  notify: { enabled: true, url: `http://127.0.0.1:${redirectSrv.address().port}/r`, on: 'failure' },
});
if (redirectScript.errors) { console.error('重定向通知脚本注册失败', redirectScript.errors); process.exit(1); }
const beforeRedirect = received.length;
await waitFinal(m.runScript(redirectScript.data.id).data.id);
await new Promise((r) => setTimeout(r, 1200));
ok('通知：302 重定向不跟随（目标地址收不到请求）', received.length === beforeRedirect, `${beforeRedirect} -> ${received.length}`);
await new Promise((resolve) => redirectSrv.close(resolve));

// 恢复放行配置，避免影响后续用例
if (savedAllowHosts === undefined) delete process.env.DEVBOARD_NOTIFY_ALLOW_HOSTS;
else process.env.DEVBOARD_NOTIFY_ALLOW_HOSTS = savedAllowHosts;
if (savedAllowPrivate === undefined) delete process.env.DEVBOARD_NOTIFY_ALLOW_PRIVATE;
else process.env.DEVBOARD_NOTIFY_ALLOW_PRIVATE = savedAllowPrivate;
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
// 门控：MCP 发起的 gate=confirm 执行不进直接执行，而是入人工确认队列，批准后才真正跑
const runAppr = m.createApproval({ projectId: pid, entity: 'script', action: 'run', targetId: gated.data.id, payload: { confirm: true, confirm_note: '人工复核后执行' }, reason: '回归' });
ok('门控：run 动作可入确认队列', !runAppr.errors && runAppr.data?.status === 'pending', JSON.stringify(runAppr.errors || {}));
const runDecide = m.decideApproval(runAppr.data.id, true, pid);
ok('门控：确认队列批准后真正执行脚本', !runDecide.errors && !!runDecide.data?.result?.id && runDecide.data?.status === 'approved', JSON.stringify(runDecide.errors || runDecide.data || {}));
const gatedRunFinal = await waitFinal(runDecide.data?.result?.id);
ok('门控：批准执行的运行记录为 passed', gatedRunFinal?.status === 'passed', JSON.stringify({ status: gatedRunFinal?.status, exit: gatedRunFinal?.exit_code }));
const runApprReject = m.createApproval({ projectId: pid, entity: 'script', action: 'run', targetId: gated.data.id, payload: { confirm: true, confirm_note: 'x' }, reason: '回归-拒绝' });
const rejectRunsBefore = m.listTestRuns({ projectId: pid, scriptId: gated.data.id }).total;
const runRejectRes = m.decideApproval(runApprReject.data.id, false, pid);
const rejectRunsAfter = m.listTestRuns({ projectId: pid, scriptId: gated.data.id }).total;
ok('门控：拒绝的确认请求不产生执行', !runRejectRes.errors && runRejectRes.data?.status === 'rejected' && rejectRunsAfter === rejectRunsBefore, JSON.stringify({ res: runRejectRes.data || runRejectRes.errors, before: rejectRunsBefore, after: rejectRunsAfter }));
ok('门控：拒绝后确认队列状态为 rejected', m.listApprovals(pid).list.find((a) => a.id === runApprReject.data.id)?.status === 'rejected');

// ── 6. 需求闭环关联：删除保护 + 需求详情/计划列表/Bug 列表/测试记录的关联字段 ──
const reqA = await lw.createRequirement({ project_id: pid, id: 'FIX-REQ-001', title: '闭环关联需求', kind: 'requirement', basis: '回归' });
ok('需求：创建成功', !reqA.errors && reqA.data?.id === 'FIX-REQ-001', JSON.stringify(reqA.errors || {}));
const planA = m.createPlan({
  project_id: pid, title: '闭环关联计划', status: 'planning', requirement_ids: ['FIX-REQ-001'],
  config: { test_cases: [{ id: 'TC-1', name: '用例一', detail: '步骤：打开页面' }] },
});
ok('计划：创建成功', !planA.errors && !!planA.data?.id, JSON.stringify(planA.errors || {}));
const linked = await linkPlanRequirements({ planId: planA.data.id, requirementIds: ['FIX-REQ-001'], projectId: pid });
ok('计划：需求互链写回', !linked.errors, JSON.stringify(linked.errors || {}));
const ver = m.createPlanVerification({ plan_id: planA.data.id, result: 'passed', note: '回归验证', project_id: pid });
ok('计划：人工验证写入测试记录', !ver.errors && ver.data?.run?.status === 'passed', JSON.stringify(ver.errors || {}));
const donePlan = m.updatePlan(planA.data.id, { status: 'done' });
ok('计划：门槛通过后可标记完成', !donePlan.errors && donePlan.data?.status === 'done', JSON.stringify(donePlan.errors || {}));
const planChanges = m.getChangeLogs({ projectId: pid, entity: 'plan', entityKey: planA.data.id }).data || [];
ok('计划状态流转留痕：planning→done 记入 change_log',
  planChanges.some((c) => c.action === 'status' && c.changes?.[0]?.old === 'planning' && c.changes?.[0]?.new === 'done'), JSON.stringify(planChanges));
ok('计划状态流转留痕：需求/验收的变更记录不受影响（entity 隔离）',
  m.getChangeLogs({ projectId: pid, entity: 'requirement', entityKey: 'FIX-REQ-001' }).data?.every((c) => c.entity === 'requirement') === true);

const reqDetail = m.getRequirement('FIX-REQ-001', pid).data;
ok('需求详情：带出测试用例（含所属计划）', (reqDetail.test_cases || []).length === 1 && reqDetail.test_cases[0].plan_id === planA.data.id, JSON.stringify(reqDetail.test_cases || []));
ok('需求详情：带出测试记录', (reqDetail.test_runs || []).some((r) => r.plan_id === planA.data.id), JSON.stringify(reqDetail.test_runs || []));
ok('需求详情：派生为已实现', reqDetail.derived_status === 'implemented', reqDetail.derived_status);

const delLinked = m.deleteRequirement('FIX-REQ-001', pid);
ok('需求：已关联计划时禁止删除并提示归档', !!delLinked.errors && /归档/.test(String(delLinked.errors[0]?.message || '')), JSON.stringify(delLinked.errors || {}));

const bugA = m.createBug({ project_id: pid, title: '关联计划 Bug', severity: 'normal', status: 'open', plan_id: planA.data.id });
ok('Bug：创建成功', !bugA.errors && !!bugA.data?.id, JSON.stringify(bugA.errors || {}));
const bugFixedRes = m.updateBug(bugA.data.id, { status: 'fixed' });
ok('Bug：状态更新成功', !bugFixedRes.errors && bugFixedRes.data?.status === 'fixed', JSON.stringify(bugFixedRes.errors || {}));
const bugChanges = m.getChangeLogs({ projectId: pid, entity: 'bug', entityKey: bugA.data.id }).data || [];
ok('Bug 状态流转留痕：open→fixed 记入 change_log',
  bugChanges.some((c) => c.action === 'status' && c.changes?.[0]?.old === 'open' && c.changes?.[0]?.new === 'fixed'), JSON.stringify(bugChanges));
const bugList = m.listBugs({ projectId: pid, q: '关联计划 Bug' });
ok('Bug 列表：带出关联计划标题与状态', bugList.list[0]?.linked_plan?.title === '闭环关联计划' && bugList.list[0]?.linked_plan?.status === 'done', JSON.stringify(bugList.list[0]?.linked_plan || {}));

const planList = m.listPlans({ projectId: pid, q: '闭环关联计划' });
ok('计划列表：带出关联需求编号', (planList.list[0]?.requirement_ids || []).includes('FIX-REQ-001'), JSON.stringify(planList.list[0]?.requirement_ids || []));
const runList = m.listTestRuns({ projectId: pid, planId: planA.data.id });
ok('测试记录：带出关联需求编号', (runList.list[0]?.requirement_ids || []).includes('FIX-REQ-001'), JSON.stringify(runList.list[0]?.requirement_ids || []));
ok('测试记录：带出关联计划标题', runList.list[0]?.plan_title === '闭环关联计划', runList.list[0]?.plan_title);

const reqFree = await lw.createRequirement({ project_id: pid, id: 'FIX-REQ-002', title: '未承接需求', kind: 'requirement', basis: '回归' });
ok('需求：未关联需求创建成功', !reqFree.errors, JSON.stringify(reqFree.errors || {}));
const delFree = m.deleteRequirement('FIX-REQ-002', pid);
ok('需求：未关联计划时可删除', !delFree.errors, JSON.stringify(delFree.errors || {}));

// ── 7. 删除计划不破坏 transferred 不变量（P0-2） ──
const planB = m.createPlan({ project_id: pid, title: '删计划转需求回归', status: 'planning', requirement_ids: ['FIX-REQ-001'], config: { test_cases: ['TC-DEL-1'] } });
ok('P0-2：创建承接计划', !planB.errors && !!planB.data?.id, JSON.stringify(planB.errors || {}));
// 计划创建门槛（REQ-PLANTC-001）：缺测试用例的建计划请求必须被拒绝
const planNoTc = m.createPlan({ project_id: pid, title: '缺用例计划', status: 'planning', requirement_ids: ['FIX-REQ-001'] });
ok('创建计划缺测试用例被拒(config.test_cases)', !!planNoTc.errors && planNoTc.errors.some((e) => e.field === 'config.test_cases'), JSON.stringify(planNoTc.errors || {}));
const bugTrans = m.createBug({ project_id: pid, plan_id: planB.data.id, title: '转需求 Bug', status: 'transferred', severity: 'normal' });
ok('P0-2：创建 transferred Bug', !bugTrans.errors && !!bugTrans.data?.id, JSON.stringify(bugTrans.errors || {}));
const delPlanB = m.deletePlan(planB.data.id, pid);
ok('P0-2：删除计划返回受影响 Bug', !delPlanB.errors && (delPlanB.data?.released_bugs || []).includes(bugTrans.data.id), JSON.stringify(delPlanB));
const bugAfterDel = m.getBug(bugTrans.data.id, pid).data;
ok('P0-2：transferred Bug 回落 open 且 plan_id 置空', bugAfterDel.status === 'open' && bugAfterDel.plan_id === null, JSON.stringify({ status: bugAfterDel.status, plan_id: bugAfterDel.plan_id }));
const updAfterDel = m.updateBug(bugTrans.data.id, { title: '转需求 Bug 改标题' });
ok('P0-2：删计划后 Bug 可正常更新', !updAfterDel.errors && updAfterDel.data?.title === '转需求 Bug 改标题', JSON.stringify(updAfterDel.errors || {}));
const reTrans = m.updateBug(bugTrans.data.id, { status: 'transferred' });
ok('P0-2：重新改成 transferred 无 plan_id 仍被拒', !!reTrans.errors && reTrans.errors[0]?.field === 'plan_id', JSON.stringify(reTrans));

// 存量异常数据（transferred 且 plan_id 为空）：非状态字段部分更新不应被冻结
const entryB = getProjectDb(pid);
const legacyBugId = 'bug_legacy_transferred_null';
pRun(entryB, "INSERT INTO bug (id, project_id, title, status, severity, created_at) VALUES (?, ?, ?, 'transferred', 'normal', ?)", [legacyBugId, pid, '存量异常Bug', new Date().toISOString()]);
const legacyUpd = m.updateBug(legacyBugId, { title: '存量异常Bug 已改' });
ok('P0-2：存量 transferred+NULL 部分更新不被冻结', !legacyUpd.errors && legacyUpd.data?.title === '存量异常Bug 已改', JSON.stringify(legacyUpd.errors || {}));
const legacyClear = m.updateBug(legacyBugId, { plan_id: null });
ok('P0-2：存量 transferred+NULL 显式清空 plan_id 仍被拒', !!legacyClear.errors && legacyClear.errors[0]?.field === 'plan_id', JSON.stringify(legacyClear));

// ── 8. doc.id 稳定（P1-2）：自定义 id 经全量同步 / 改 path 后保持 ──
const customDocId = 'custom-doc-p12';
const docCreate = await lw.createDoc({
  project_id: pid, id: customDocId, title: 'P1-2 自定义文档', path: 'docs/custom-p12.md', content: 'v1',
});
ok('P1-2：自定义 id 文档创建成功', !docCreate.errors && docCreate.data?.id === customDocId, JSON.stringify(docCreate.errors || docCreate.data || {}));
const sync1 = await lw.syncLibrary({ projectId: pid });
const docAfterSync1 = m.getDoc(customDocId, pid);
ok('P1-2：全量同步后自定义 doc id 保留', !sync1.errors && !docAfterSync1.errors && docAfterSync1.data?.path === 'docs/custom-p12.md', JSON.stringify({ sync: sync1.errors || sync1.data, doc: docAfterSync1.errors || docAfterSync1.data?.id }));
const docMoved = await lw.updateDoc(customDocId, { project_id: pid, path: 'docs/custom-p12-moved.md', content: 'v2' });
const sync2 = await lw.syncLibrary({ projectId: pid });
const docAfterMove = m.getDoc(customDocId, pid);
ok('P1-2：改 path 后全量同步仍保留原 doc id', !docMoved.errors && !sync2.errors && !docAfterMove.errors && docAfterMove.data?.path === 'docs/custom-p12-moved.md' && docAfterMove.data?.content.includes('v2'), JSON.stringify({ move: docMoved.errors || docMoved.data?.path, sync: sync2.errors || sync2.data, doc: docAfterMove.errors || docAfterMove.data?.path }));

// ── 9. 跨项目主键冲突读取报歧义（P1-3） ──
const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'db-fix-p13-'));
extraTmp.push(tmp2);
const proj2 = m.createProject({ name: '跨项目冲突回归', path: tmp2 });
if (proj2.errors) { console.error('建第二项目失败', proj2.errors); process.exit(1); }
const pid2 = proj2.data.id;
extraProjects.push(pid2);
const doc2 = await lw.createDoc({ project_id: pid2, id: customDocId, title: '第二项目同 id 文档', path: 'docs/custom-p12-other.md', content: 'other' });
ok('P1-3：第二项目创建同 id 文档', !doc2.errors && doc2.data?.id === customDocId, JSON.stringify(doc2.errors || doc2.data || {}));
const ambDoc = m.getDoc(customDocId);
ok('P1-3：省略 project_id 命中多个文档返回歧义错误', !!ambDoc.errors && ambDoc.ambiguous === true && ambDoc.errors[0]?.field === 'project_id' && !ambDoc.data, JSON.stringify(ambDoc));
const scopedDoc1 = m.getDoc(customDocId, pid);
const scopedDoc2 = m.getDoc(customDocId, pid2);
ok('P1-3：指定 project_id 后各读各项目文档', !scopedDoc1.errors && !scopedDoc2.errors && scopedDoc1.data?.project_id === pid && scopedDoc2.data?.project_id === pid2, JSON.stringify({ p1: scopedDoc1.errors || scopedDoc1.data?.project_id, p2: scopedDoc2.errors || scopedDoc2.data?.project_id }));
const accA1 = await lw.createAcceptance({ project_id: pid, id: 'A900', section: '1. 基础验收', must: 'P1-3 验收一' });
const accA2 = await lw.createAcceptance({ project_id: pid2, id: 'A900', section: '1. 基础验收', must: 'P1-3 验收二' });
ok('P1-3：两项目创建同编号验收条目', !accA1.errors && !accA2.errors && accA1.data?.key === accA2.data?.key, JSON.stringify({ a1: accA1.errors || accA1.data?.key, a2: accA2.errors || accA2.data?.key }));
const ambAcc = m.getAcceptance(accA1.data.key);
ok('P1-3：省略 project_id 命中多个验收条目返回歧义错误', !!ambAcc.errors && ambAcc.ambiguous === true, JSON.stringify(ambAcc));
const scopedAcc1 = m.getAcceptance(accA1.data.key, pid);
const scopedAcc2 = m.getAcceptance(accA2.data.key, pid2);
ok('P1-3：指定 project_id 后各读各项目验收条目', !scopedAcc1.errors && !scopedAcc2.errors && scopedAcc1.data?.must === 'P1-3 验收一' && scopedAcc2.data?.must === 'P1-3 验收二', JSON.stringify({ p1: scopedAcc1.errors || scopedAcc1.data?.must, p2: scopedAcc2.errors || scopedAcc2.data?.must }));

// ── 10. 编号冲突默认报错，allow_duplicate_key 保留旧后缀行为（P2-1） ──
const dupReq1 = await lw.createRequirement({ project_id: pid, id: 'DUP-REQ-1', title: '重复编号需求1', kind: 'requirement', basis: '回归' });
ok('P2-1：需求首次创建成功', !dupReq1.errors && dupReq1.data?.key === 'DUP-REQ-1', JSON.stringify(dupReq1.errors || dupReq1.data?.key));
const dupReq2 = await lw.createRequirement({ project_id: pid, id: 'DUP-REQ-1', title: '重复编号需求2', kind: 'requirement', basis: '回归' });
ok('P2-1：同项目重复需求编号默认报错', !!dupReq2.errors && dupReq2.errors[0]?.field === 'id' && String(dupReq2.errors[0]?.message).includes('编号 DUP-REQ-1 已存在'), JSON.stringify(dupReq2));
const dupReqAllow = await lw.createRequirement({ project_id: pid, id: 'DUP-REQ-1', title: '重复编号需求3', kind: 'requirement', basis: '回归', allow_duplicate_key: true });
ok('P2-1：需求 allow_duplicate_key=true 沿用 __2 后缀', !dupReqAllow.errors && dupReqAllow.data?.key === 'DUP-REQ-1__2', JSON.stringify(dupReqAllow.errors || dupReqAllow.data?.key));
const dupAcc1 = await lw.createAcceptance({ project_id: pid, id: 'A910', section: '1. 基础验收', must: '重复编号验收1' });
ok('P2-1：验收首次创建成功', !dupAcc1.errors && dupAcc1.data?.key === 'A910', JSON.stringify(dupAcc1.errors || dupAcc1.data?.key));
const dupAcc2 = await lw.createAcceptance({ project_id: pid, id: 'A910', section: '1. 基础验收', must: '重复编号验收2' });
ok('P2-1：同项目重复验收编号默认报错', !!dupAcc2.errors && dupAcc2.errors[0]?.field === 'id' && String(dupAcc2.errors[0]?.message).includes('编号 A910 已存在'), JSON.stringify(dupAcc2));
const dupAccAllow = await lw.createAcceptance({ project_id: pid, id: 'A910', section: '1. 基础验收', must: '重复编号验收3', allow_duplicate_key: true });
ok('P2-1：验收 allow_duplicate_key=true 沿用 __2 后缀', !dupAccAllow.errors && dupAccAllow.data?.key === 'A910__2', JSON.stringify(dupAccAllow.errors || dupAccAllow.data?.key));

// ── 11. Bug 归档默认过滤 + 显示全部开关 + 计数不含归档（P2-2） ──
const archBug1 = m.createBug({ project_id: pid, title: 'P2-2归档筛选 Bug1', type: '归档测试', status: 'open', severity: 'normal' });
const archBug2 = m.createBug({ project_id: pid, title: 'P2-2归档筛选 Bug2', type: '归档测试', status: 'open', severity: 'normal' });
ok('P2-2：创建两只测试 Bug', !archBug1.errors && !archBug2.errors, JSON.stringify({ b1: archBug1.errors || archBug1.data?.id, b2: archBug2.errors || archBug2.data?.id }));
const archRes = m.setBugArchived(archBug1.data.id, true, pid);
ok('P2-2：归档其中一只 Bug', !archRes.errors && archRes.data?.archived === true, JSON.stringify(archRes.errors || archRes.data?.archived));
const defaultList = m.listBugs({ projectId: pid, q: 'P2-2归档筛选' });
ok('P2-2：默认列表不含已归档 Bug', defaultList.total === 1 && defaultList.list.length === 1 && defaultList.list[0].id === archBug2.data.id && defaultList.list.every((b) => !b.archived), JSON.stringify({ total: defaultList.total, ids: defaultList.list.map((b) => b.id) }));
const allList = m.listBugs({ projectId: pid, q: 'P2-2归档筛选', archived: 'all' });
ok('P2-2：archived=all 时列表包含已归档 Bug', allList.total === 2 && allList.list.some((b) => b.id === archBug1.data.id && b.archived) && allList.list.some((b) => b.id === archBug2.data.id && !b.archived), JSON.stringify({ total: allList.total, archived: allList.list.filter((b) => b.archived).length }));
const onlyArchList = m.listBugs({ projectId: pid, q: 'P2-2归档筛选', archived: true });
ok('P2-2：archived=true 只返回已归档 Bug', onlyArchList.total === 1 && onlyArchList.list[0].id === archBug1.data.id && onlyArchList.list[0].archived === true, JSON.stringify({ total: onlyArchList.total }));
const archCounts = m.getBugStatusCounts({ projectId: pid, q: 'P2-2归档筛选' });
ok('P2-2：状态计数只统计未归档 Bug', archCounts.total === 1 && archCounts.counts.open === 1 && archCounts.archived === 1, JSON.stringify(archCounts));

// ── 12. 新建 requirement 时序：created_at ≤ updated_at（P2-4） ──
const timeReq = await lw.createRequirement({ project_id: pid, id: 'P2-4-TIME', title: '时序断言需求', kind: 'requirement', basis: '回归' });
const timeRow = m.getRequirement('P2-4-TIME', pid).data;
ok('P2-4：新建 requirement created_at ≤ updated_at', !timeReq.errors && !!timeRow && Date.parse(timeRow.created_at) <= Date.parse(timeRow.updated_at), JSON.stringify({ created_at: timeRow?.created_at, updated_at: timeRow?.updated_at }));

// ── 13. 新项目骨架需求章节对齐默认落点「补充需求」（P2-5） ──
const ledgerNow = fs.readFileSync(path.join(tmp, 'docs', '需求台账.md'), 'utf8');
const defaultHeadingCount = (ledgerNow.match(/^## 补充需求\s*$/gm) || []).length;
ok('P2-5：新项目骨架命中默认需求落点且不重复建章节', defaultHeadingCount === 1 && !/^## 需求\s*$/m.test(ledgerNow), JSON.stringify({ defaultHeadingCount }));

// ── 14. 老库 test_run 重建迁移：建表列清单与 INSERT 列清单一致（评审 bug_76634acb） ──
{
  const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'db-fix-migtestrun-'));
  extraTmp.push(legacyDir);
  const legacyFile = path.join(legacyDir, 'legacy.db');
  const legacy = new DatabaseSync(legacyFile);
  legacy.exec(`
CREATE TABLE test_run (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  script_id TEXT NOT NULL,
  bug_id TEXT,
  status TEXT NOT NULL DEFAULT 'running',
  exit_code INTEGER,
  output TEXT NOT NULL DEFAULT '',
  duration_ms INTEGER,
  attempt INTEGER,
  summary TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  client_request_id TEXT
);`);
  legacy.exec(`INSERT INTO test_run (id, project_id, script_id, bug_id, status, exit_code, output, duration_ms, attempt, summary, started_at, finished_at) VALUES
    ('r1', 'p1', 's1', 'b1', 'passed', 0, 'hello', 12, 2, 'old summary', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:05.000Z'),
    ('r2', 'p1', 's1', NULL, 'failed', 1, 'bad', NULL, NULL, NULL, '2026-12-01T00:00:01.000Z', NULL)`);
  legacy.close();

  const db2 = new DatabaseSync(legacyFile);
  let migErr = null;
  try { ensureSchema(db2); } catch (e) { migErr = e; }
  ok('迁移：老库 test_run 重建不报错（no such column）', !migErr, migErr?.message || '');
  const cols = db2.prepare('PRAGMA table_info(test_run)').all().map((c) => c.name);
  const fresh = new DatabaseSync(':memory:');
  ensureSchema(fresh);
  const freshCols = fresh.prepare('PRAGMA table_info(test_run)').all().map((c) => c.name);
  fresh.close();
  ok('迁移：重建后的 test_run 列清单与新库完全一致', cols.join(',') === freshCols.join(','), JSON.stringify({ cols: cols.join(','), fresh: freshCols.join(',') }));
  const rows = db2.prepare('SELECT * FROM test_run ORDER BY id').all();
  const r1 = rows[0] || {};
  const r2 = rows[1] || {};
  ok('迁移：旧数据保留且新列取默认值', rows.length === 2 && r1.id === 'r1' && r1.status === 'passed' && r1.output === 'hello'
    && r1.duration_ms === 12 && r1.attempt === 2 && r1.summary === 'old summary' && r1.kind === 'script'
    && r1.params_json === '{}' && r1.env_fingerprint === '{}' && r1.trigger_source === 'manual' && r1.max_attempts === 1,
  JSON.stringify(rows));
  ok('迁移：旧表 NULL 的 NOT NULL 列回落默认值', r2.id === 'r2' && r2.attempt === 1 && r2.summary === '' && r2.duration_ms === null, JSON.stringify(r2));
  const idx = db2.prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='test_run'").all().map((r) => r.name);
  ok('迁移：重建后 test_run 索引补回（含 client_request_id）', idx.includes('idx_run_project') && idx.includes('idx_run_client_req'), idx.join(','));
  let againErr = null;
  try { ensureSchema(db2); } catch (e) { againErr = e; }
  ok('迁移：重复 ensureSchema 幂等', !againErr && db2.prepare('SELECT COUNT(*) c FROM test_run').get().c === 2, againErr?.message || '');
  db2.close();
}

// ── 15. .cmd/.bat 元字符黑名单补换行符（评审 bug_cc5f3594） ──
{
  const batScript = m.createScript({ project_id: pid, name: '批处理参数回归', type: 'other', command: 'tools\\check.bat', timeout: 30 });
  ok('批处理脚本：注册成功', !batScript.errors && !!batScript.data?.id, JSON.stringify(batScript.errors || {}));
  const lfArg = m.runScript(batScript.data.id, { params: { msg: 'ok\necho INJECTED' } });
  ok('批处理脚本：参数含 LF 被拒绝并提示换行', !!lfArg.errors && lfArg.errors[0]?.field === 'command' && /换行/.test(String(lfArg.errors[0]?.message || '')), JSON.stringify(lfArg.errors || {}));
  const crArg = m.runScript(batScript.data.id, { params: { msg: 'ok\recho INJECTED' } });
  ok('批处理脚本：参数含 CR 被拒绝', !!crArg.errors && crArg.errors[0]?.field === 'command', JSON.stringify(crArg.errors || {}));
  const metaArg = m.runScript(batScript.data.id, { params: { msg: 'a&b' } });
  ok('批处理脚本：原有 & 元字符仍被拒绝', !!metaArg.errors && metaArg.errors[0]?.field === 'command', JSON.stringify(metaArg.errors || {}));
  if (process.platform === 'win32') {
    fs.writeFileSync(path.join(tmp, 'fix-regress-check.bat'), '@echo off\r\necho ok %*\r\n');
    const batOk = m.createScript({ project_id: pid, name: '批处理正常参数', type: 'other', command: 'fix-regress-check.bat', timeout: 30 });
    const okRun = batOk.errors ? { errors: batOk.errors } : m.runScript(batOk.data.id, { params: { msg: 'hello' } });
    const okFinal = okRun.errors ? null : await waitFinal(okRun.data.id);
    const okOut = okFinal ? String(m.getTestRun(okFinal.id, undefined, true).data?.output || '') : '';
    ok('批处理脚本：正常参数（无换行/元字符）可执行通过', !okRun.errors && okFinal?.status === 'passed' && okOut.includes('ok msg=hello'),
      JSON.stringify({ err: okRun.errors || null, status: okFinal?.status, out: okOut.slice(0, 160) }));
  }
}

// 清理（由 exit 钩子统一执行，异常退出也会注销）
cleanup();

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
process.exit(fail ? 1 : 0);
