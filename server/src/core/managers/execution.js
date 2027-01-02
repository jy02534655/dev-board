import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { listProjectDbs, pAll, pGet, pRun, now } from '../db.js';
import { validateScriptRunOptions, isValidCronExpr } from '../validation.js';
import { checkNotifyUrl, fetchPinned } from '../netGuard.js';
import { parseJson, locError, locate, requireEntry, findByIdempotencyKey, dirExists } from '../shared.js';
import { normalizeRun } from './common.js';
import { createTestRun, finishTestRun } from './testrun.js';

// ─── 脚本执行（spawn subprocess：无 shell 注入、超时杀进程树、字节截断） ───
const MAX_OUTPUT_BYTES = 200 * 1024;
const MAX_LOG_BYTES = 5 * 1024 * 1024;

// 把命令字符串切成 argv（支持单/双引号包裹），避免整串交给 shell
function tokenizeCommand(cmd) {
  const tokens = [];
  let cur = '';
  let quote = null;
  let has = false;
  for (const ch of String(cmd || '').trim()) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      has = true;
    } else if (/\s/.test(ch)) {
      if (cur || has) { tokens.push(cur); cur = ''; has = false; }
    } else {
      cur += ch;
    }
  }
  if (cur || has) tokens.push(cur);
  return tokens;
}

function isCmdFile(cmd) {
  return /\.(cmd|bat)$/i.test(String(cmd || '').trim());
}

// Windows .cmd/.bat 必须经 cmd.exe /d /c 执行，cmd 会二次解析元字符；
// 命中即拒绝，避免 command 或参数值注入额外命令（P0-1）
// 换行符（CR / LF）同样是 cmd 的命令分隔符（批处理一行一条命令），一起拒绝（评审 bug_cc5f3594）
const CMD_META_RE = /[\r\n&|<>^%!()]/;
const CMD_META_LABEL = { '\r': '\\r', '\n': '\\n' };
function findCmdMeta(text) {
  const m = CMD_META_RE.exec(String(text ?? ''));
  return m ? m[0] : null;
}
function cmdMetaLabel(ch) {
  return CMD_META_LABEL[ch] || ch;
}

// 确认门控与敏感参数遮蔽：仅影响日志/历史展示，子进程仍收到真实参数值
const SECRET_NAME_RE = /token|secret|password|passwd|api[_-]?key|pwd/i;
function resolveSecretKeys(params, declared = []) {
  const set = new Set(Array.isArray(declared) ? declared : []);
  for (const k of Object.keys(params)) if (SECRET_NAME_RE.test(k)) set.add(k);
  return set;
}
function maskParamArgs(params, secretKeys) {
  return Object.entries(params).map(([k, v]) => `${k}=${secretKeys.has(k) ? '***' : v}`);
}
function maskSecretsInText(text, secretValues) {
  let out = String(text ?? '');
  // 长值优先替换，避免短值是长值子串时留下残余；不再跳过短密钥
  const vals = [...new Set((secretValues || []).map((v) => String(v ?? '')).filter(Boolean))]
    .sort((a, b) => b.length - a.length);
  for (const s of vals) out = out.split(s).join('***');
  return out;
}
// 入库/输出用的脚本快照：敏感参数值一律替换为 ***（执行仍用原始 params）
function redactSnapshot(snapshot, secretKeys) {
  if (!snapshot) return snapshot;
  const copy = JSON.parse(JSON.stringify(snapshot));
  if (copy.params) {
    for (const k of secretKeys || []) if (Object.prototype.hasOwnProperty.call(copy.params, k)) copy.params[k] = '***';
  }
  return copy;
}
function redactParams(params, secretKeys) {
  const out = {};
  for (const [k, v] of Object.entries(params || {})) out[k] = secretKeys?.has(k) ? '***' : v;
  return out;
}

// ─── 执行闭环增强：env 指纹 / 摘要 / 日志文件 / 版本 hash ───
// 探测结果缓存（评审观察 2026-12-29：每次执行 spawn 3~5 个子命令，开销偏大）：
// - npm / python 版本几乎不变 → 进程内缓存，默认 5 分钟；
// - git_head / git_dirty 变化相对快 → 短缓存，默认 5 秒（连续执行间足够省掉重复探测，又能及时反映脏工作区）；
// 环境变量 DEVBOARD_ENV_PROBE_TTL_MS / DEVBOARD_ENV_GIT_TTL_MS 可覆盖，设 0 关闭缓存（每次都重新探测）。
const ENV_PROBE_TTL_DEFAULT = 5 * 60 * 1000;
const ENV_GIT_TTL_DEFAULT = 5 * 1000;
const envProbeCache = new Map(); // key -> { at, value }
const envProbeStats = { tool: 0, git: 0, hits: 0 };

function probeTtlMs(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}
function cachedProbe(key, ttlMs, kind, fn) {
  const hit = envProbeCache.get(key);
  if (hit && ttlMs > 0 && Date.now() - hit.at < ttlMs) { envProbeStats.hits += 1; return hit.value; }
  envProbeStats[kind] += 1;
  const value = fn();
  envProbeCache.set(key, { at: Date.now(), value });
  return value;
}
// 单测用：清空探测缓存 / 查看探测次数（tool = npm|python，git = rev-parse + status 一次算一次）
export function clearEnvProbeCache() { envProbeCache.clear(); }
export function getEnvProbeStats() { return { ...envProbeStats }; }
export function resetEnvProbeStats() { envProbeStats.tool = 0; envProbeStats.git = 0; envProbeStats.hits = 0; }

// 环境指纹：node/npm/python/git_head/git_dirty/os，git 不可用时不阻塞
export function collectEnvFingerprint(entry) {
  const toolTtl = probeTtlMs('DEVBOARD_ENV_PROBE_TTL_MS', ENV_PROBE_TTL_DEFAULT);
  const gitTtl = probeTtlMs('DEVBOARD_ENV_GIT_TTL_MS', ENV_GIT_TTL_DEFAULT);
  const fp = { os: `${process.platform}-${process.arch}` };
  try { fp.node = process.version; } catch { /* ignore */ }
  const npm = cachedProbe('tool:npm', toolTtl, 'tool', () => {
    try {
      const r = spawnSync('npm', ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
      return r.status === 0 ? String(r.stdout || '').trim() : undefined;
    } catch { return undefined; /* ignore */ }
  });
  if (npm) fp.npm = npm;
  const py = cachedProbe('tool:python', toolTtl, 'tool', () => {
    try {
      const r = spawnSync('python', ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
      return r.status === 0 ? String(r.stdout || r.stderr || '').trim() : undefined;
    } catch { return undefined; /* ignore */ }
  });
  if (py) fp.python = py;
  const repoPath = entry?.project?.path || '';
  if (repoPath) {
    const git = cachedProbe(`git:${repoPath}`, gitTtl, 'git', () => {
      try {
        const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repoPath, encoding: 'utf8', windowsHide: true, timeout: 5000 });
        if (head.status !== 0) return null;
        const dirty = spawnSync('git', ['status', '--porcelain'], { cwd: repoPath, encoding: 'utf8', windowsHide: true, timeout: 5000 });
        return { head: String(head.stdout || '').trim(), dirty: dirty.status === 0 && String(dirty.stdout || '').trim().length > 0 };
      } catch { return null; /* git 不可用时不阻塞 */ }
    });
    if (git) { fp.git_head = git.head; fp.git_dirty = git.dirty; }
  }
  return fp;
}

// 脚本版本 hash：name|type|command|params|timeout|gate，用于快照漂移检测与重放确认
function scriptVersionHash(script) {
  const payload = JSON.stringify({
    name: script.name, type: script.type, command: script.command,
    params: parseJson(script.params, {}), timeout: script.timeout, gate: script.gate || 'none',
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

// 结构化摘要（人与 AI 共用）：终态统一生成一次，存 test_run.summary
function buildSummary(run, entry) {
  const output = String(run.output || '');
  const stdoutLines = output.split('\n').filter((l) => l.trim() && !l.startsWith('[script-snapshot]')).length;
  const script = run.script_id ? pGet(entry, 'SELECT id, name FROM script WHERE id = ?', [run.script_id]) : null;
  const plan = run.plan_id ? pGet(entry, 'SELECT id, title FROM plan WHERE id = ?', [run.plan_id]) : null;
  const statusLabel = { passed: '成功', failed: '失败', error: '错误', skipped: '已跳过' }[run.status] || run.status;
  const oneLiner = `脚本「${script?.name || run.script_id || '未知'}」${run.plan_id && plan ? `（计划「${plan.title}」）` : ''}执行${statusLabel}，耗时 ${((run.duration_ms || 0) / 1000).toFixed(1)}s，退出码 ${run.exit_code ?? 'null'}，stdout ${stdoutLines} 行`;
  return {
    run_id: run.id,
    script: script ? { id: script.id, name: script.name } : { id: run.script_id || null, name: '' },
    project: { id: entry.project.id, name: entry.project.name },
    status: run.status,
    exit_code: run.exit_code ?? null,
    duration_ms: run.duration_ms ?? null,
    started_at: run.started_at,
    finished_at: run.finished_at,
    attempt: run.attempt ?? 1,
    max_attempts: run.max_attempts ?? 1,
    trigger_source: run.trigger_source || 'manual',
    stdout_lines: stdoutLines,
    output_bytes: Buffer.byteLength(output, 'utf8'),
    truncated: output.includes('[输出已截断'),
    log_url: run.log_path ? `/api/test-runs/${run.id}/log` : '',
    one_liner: oneLiner,
  };
}

// 日志文件：.dev-board/logs/<runId>.log，spawn 时追加；启动清理 30 天前/最近 200 个
function runLogPath(entry, runId) {
  return path.join(entry.logsDir || path.join(entry.dir, 'logs'), `${runId}.log`);
}
// Profile 解析（P3）：按名称或 id 匹配脚本 profiles，is_default 兜底；只读不跨项目
function resolveProfile(script, profileRef) {
  if (!profileRef) return null;
  const profiles = parseJson(script.profiles, []);
  const hit = profiles.find((p) => p.id === profileRef || p.name === profileRef) || profiles.find((p) => p.is_default);
  return hit || null;
}

// 失败通知（P1）：通用 JSON Webhook，只允许 http/https，不发参数值与环境变量值；全程异步不阻塞终态
// 出站地址防护（SSRF）：发送前异步校验（内网 / 回环 / 保留地址、域名解析到内网一律拦截），不跟 3xx 重定向
const notifyFailureCount = { count: 0 };
function sendRunNotify(entry, script, runRow, summary, output) {
  const cfg = parseJson(script.notify, {});
  if (!cfg || cfg.enabled !== true) return;
  const on = cfg.on || 'failure';
  if (on === 'failure' && runRow.status === 'passed') return;
  if (on === 'change') {
    // 状态与上次不同才发：取同脚本上一条终态
    const prev = pAll(entry, "SELECT status FROM test_run WHERE script_id = ? AND status IN ('passed','failed','error') AND id <> ? ORDER BY started_at DESC LIMIT 1", [script.id, runRow.id]);
    if (prev.length && prev[0].status === runRow.status) return;
  }
  const url = String(cfg.url || '');
  if (!/^https?:\/\//i.test(url)) return; // 只允许 http/https
  const tail = String(output || '').slice(-4096);
  const payload = {
    event: 'run.finished',
    project: { id: entry.project.id, name: entry.project.name },
    script: { id: script.id, name: script.name },
    run: {
      id: runRow.id, status: runRow.status, exit_code: runRow.exit_code ?? null,
      duration_ms: runRow.duration_ms ?? null, attempt: runRow.attempt ?? 1,
      trigger_source: runRow.trigger_source || 'manual',
    },
    summary: summary?.one_liner || '',
    tail,
    links: { detail: `/test-runs?run=${runRow.id}` },
  };
  const send = (attempt, addresses) => {
    const timeoutMs = Math.min(30000, Math.max(1000, Number(cfg.timeout_ms) || 5000));
    fetchPinned(url, addresses, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(cfg.headers || {}) },
      body: JSON.stringify(payload),
      timeoutMs,
    }).then((res) => {
      if (res.status >= 300 && res.status < 400) {
        const e = new Error(`通知地址返回重定向 HTTP ${res.status}，按 SSRF 防护不跟随`);
        e.nonRetry = true;
        throw e;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    }).catch((err) => {
      if (!err.nonRetry && attempt < 2) { setTimeout(() => send(attempt + 1, addresses), [1000, 3000][attempt]); return; }
      notifyFailureCount.count += 1;
      appendNotifyLog(entry, `通知发送失败（${attempt + 1} 次）：${err.message}`);
    });
  };
  checkNotifyUrl(url).then((guard) => {
    if (!guard.ok) {
      notifyFailureCount.count += 1;
      appendNotifyLog(entry, `通知已拦截：${guard.reason}`);
      return;
    }
    send(0, guard.addresses);
  }).catch((err) => {
    notifyFailureCount.count += 1;
    appendNotifyLog(entry, `通知地址校验失败：${err.message}`);
  });
}
function appendNotifyLog(entry, line) {
  try {
    const p = path.join(entry.logsDir || path.join(entry.dir, 'logs'), 'notify.log');
    fs.appendFileSync(p, `[${now()}] ${line}\n`);
  } catch { /* ignore */ }
}
export function getNotifyFailureCount() { return notifyFailureCount.count; }

function killTree(child) {
  try {
    if (process.platform === 'win32' && child.pid) {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    } else {
      child.kill('SIGKILL');
    }
  } catch { /* 进程可能已退出 */ }
}

function writebackBugStatus(entry, scriptId, status, extraBugId = null) {
  // 回写关联 Bug（含本次显式指定的 bugId）：pass → open 变 in_progress（人工验证前不自动 closed）
  if (status !== 'passed') return;
  const links = pAll(entry, "SELECT source_id FROM link WHERE script_id = ? AND source_type = 'bug'", [scriptId]);
  const bugIds = new Set(links.map((l) => l.source_id));
  if (extraBugId) bugIds.add(extraBugId);
  for (const bugId of bugIds) {
    const bug = pGet(entry, 'SELECT id, status FROM bug WHERE id = ?', [bugId]);
    if (bug && bug.status === 'open') {
      pRun(entry, 'UPDATE bug SET status = ?, updated_at = ? WHERE id = ?', ['in_progress', now(), bug.id]);
    }
  }
}

// ─── 运行互斥与排队（硬约束：门禁互斥、调试排队） ───
// 1) 同一脚本已在 running/queued：默认跳过（mode='skip'），mode='wait' 才排队等待；
// 2) 同项目串行：默认同时只跑 1 个脚本（DEVBOARD_RUN_CONCURRENCY 可调，不建议 >1），其余 FIFO 排队，
//    避免多会话同时起 Godot/E2E/构建把机器卡死。
const RUN_CONCURRENCY = Math.max(1, parseInt(process.env.DEVBOARD_RUN_CONCURRENCY, 10) || 1);
const RUN_QUEUE_TIMEOUT_SEC = Math.max(1, parseInt(process.env.DEVBOARD_RUN_QUEUE_TIMEOUT, 10) || 1800);
export const runSlots = new Map(); // projectId -> { active: number, queue: job[] }

function runSlot(projectId) {
  let slot = runSlots.get(projectId);
  if (!slot) { slot = { active: 0, queue: [] }; runSlots.set(projectId, slot); }
  return slot;
}

// 运行锁（跨实例保护）：项目有在执行/排队的运行时，写入 <project>/.dev-board/runs.lock（PID + 心跳）。
// 其他实例启动时的 reconcileRunningRuns 看到存活 PID 且心跳新鲜就跳过该项目，
// 避免把别的实例的在途运行误标为「服务重启中断」。
const runLockHeartbeats = new Map(); // projectId -> timer
const RUN_LOCK_HEARTBEAT_MS = 30_000;
const RUN_LOCK_STALE_MS = 10 * 60_000;
const runLockPathOf = (entry) => path.join(entry.dir, 'runs.lock');
function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}
function acquireRunLock(entry) {
  try {
    fs.mkdirSync(entry.dir, { recursive: true });
    fs.writeFileSync(runLockPathOf(entry), JSON.stringify({ pid: process.pid, at: new Date().toISOString() }), 'utf-8');
  } catch { /* 锁写失败不阻塞执行 */ }
  if (!runLockHeartbeats.has(entry.project.id)) {
    const timer = setInterval(() => acquireRunLock(entry), RUN_LOCK_HEARTBEAT_MS);
    if (timer.unref) timer.unref();
    runLockHeartbeats.set(entry.project.id, timer);
  }
}
export function clearRunLockTimer(projectId) {
  const timer = runLockHeartbeats.get(projectId);
  if (timer) { clearInterval(timer); runLockHeartbeats.delete(projectId); }
}
function releaseRunLock(entry) {
  clearRunLockTimer(entry.project.id);
  try { fs.rmSync(runLockPathOf(entry), { force: true }); } catch { /* ignore */ }
}
// 项目已无活动/排队任务时释放运行锁与心跳；供排队超时等异常出口调用
export function releaseRunLockIfIdle(entry) {
  const slot = runSlots.get(entry.project.id);
  if (!slot || (slot.active === 0 && slot.queue.length === 0)) releaseRunLock(entry);
}
function runLockHeldByLiveInstance(entry) {
  try {
    const raw = JSON.parse(fs.readFileSync(runLockPathOf(entry), 'utf-8'));
    return !!raw?.pid && raw.pid !== process.pid && pidAlive(raw.pid)
      && (Date.now() - new Date(raw.at).getTime()) < RUN_LOCK_STALE_MS;
  } catch { return false; }
}

function busyRuns(entry, scriptId = null) {
  // retrying 也属于持有串行锁的活跃执行，必须纳入同脚本去重与互斥判断
  const where = ['project_id = ?', "status IN ('running', 'queued', 'retrying')"];
  const params = [entry.project.id];
  if (scriptId) { where.push('script_id = ?'); params.push(scriptId); }
  return pAll(entry, `SELECT id, script_id, status FROM test_run WHERE ${where.join(' AND ')} ORDER BY started_at`, params);
}

function skipRun(entry, { scriptId, bugId, planId, cmdHeader, reason, scriptSnapshot = null, sessionId = '' }) {
  const run = createTestRun(entry, { scriptId, bugId, planId, kind: 'script', status: 'skipped', scriptSnapshot, sessionId });
  try {
    const snap = scriptSnapshot ? `[script-snapshot] ${JSON.stringify(scriptSnapshot)}\n` : '';
    const output = `${snap}${cmdHeader}\n[已跳过] ${reason}`;
    const summary = buildSummary({ ...run, output }, entry);
    pRun(entry, 'UPDATE test_run SET exit_code = NULL, output = ?, finished_at = ?, summary = ? WHERE id = ?',
      [output, now(), JSON.stringify(summary), run.id]);
  } catch (err) {
    console.error('[runScript] 跳过记录落库失败:', err.message);
  }
  return pGet(entry, 'SELECT * FROM test_run WHERE id = ?', [run.id]);
}

function closeRunQuiet(entry, runId, payload) {
  try { finishTestRun(entry, runId, payload); } catch (err) { console.error('[runScript] 落库失败:', err.message); }
}

function pumpQueue(projectId) {
  const slot = runSlots.get(projectId);
  if (!slot) return;
  while (slot.active < RUN_CONCURRENCY && slot.queue.length) {
    const job = slot.queue.shift();
    if (job.timer) { clearTimeout(job.timer); job.timer = null; }
    startJob(job);
  }
}

function enqueueJob(job) {
  const slot = runSlot(job.projectId);
  job.queuedAt = Date.now();
  job.timer = setTimeout(() => {
    const idx = slot.queue.indexOf(job);
    if (idx === -1) return;
    slot.queue.splice(idx, 1);
    closeRunQuiet(job.entry, job.runId, {
      status: 'skipped',
      exitCode: null,
      output: `${job.cmdHeader}\n[已跳过] 排队超过 ${RUN_QUEUE_TIMEOUT_SEC}s 仍未轮到（前面的任务仍在运行），本次放弃`,
    });
    // 排队超时也可能清空项目最后一条在途任务，必须同步释放运行锁与心跳
    releaseRunLockIfIdle(job.entry);
  }, RUN_QUEUE_TIMEOUT_SEC * 1000);
  if (job.timer.unref) job.timer.unref();
  slot.queue.push(job);
}

function startJob(job, { retained = false } = {}) {
  const { entry, project, script, tokens, paramArgs, scriptId, bugId, cmdHeader, runId, projectId } = job;
  const slot = runSlot(projectId);
  // retained=true：重试等待期间已保留占位，不重复加锁
  if (!retained) slot.active += 1;
  if (job.queuedAt) {
    const waited = Math.max(1, Math.round((Date.now() - job.queuedAt) / 1000));
    job.note = `${job.note || ''}[排队 ${waited}s 后开始执行]\n`;
  }
  const startedAtMs = Date.now();
  try {
    pRun(entry, 'UPDATE test_run SET status = ?, started_at = ? WHERE id = ?', ['running', now(), runId]);
  } catch (err) {
    console.error('[runScript] 排队转运行落库失败:', err.message);
  }

  // 日志文件：完整输出落 .dev-board/logs/<runId>.log，DB 只存摘要+尾部
  const logPath = runLogPath(entry, runId);
  job.logPath = logPath;
  let logStream = null;
  let logClosed = false;
  let logPending = '';
  let logBytes = 0;
  const logDecoder = new StringDecoder('utf8');
  const secretValuesForLog = job.secretValues || [];
  const writeLog = (text, force = false) => {
    if (!logStream || logClosed || !text) return;
    logPending += text;
    let out = '';
    if (force) {
      out = logPending;
      logPending = '';
    } else {
      const idx = logPending.lastIndexOf('\n');
      if (idx === -1) {
        if (logPending.length < 65536) return;
        out = logPending;
        logPending = '';
      } else {
        out = logPending.slice(0, idx + 1);
        logPending = logPending.slice(idx + 1);
      }
    }
    if (!out) return;
    const masked = maskSecretsInText(out, secretValuesForLog);
    const buf = Buffer.from(masked, 'utf8');
    if (logBytes >= MAX_LOG_BYTES) return;
    if (logBytes + buf.length > MAX_LOG_BYTES) {
      const remain = MAX_LOG_BYTES - logBytes;
      try { logStream.write(buf.subarray(0, remain)); logStream.write('\n...[日志超过 5MB 已截断]\n'); } catch { /* ignore */ }
      logBytes = MAX_LOG_BYTES;
      return;
    }
    logBytes += buf.length;
    try { logStream.write(buf); } catch { /* ignore */ }
  };
  const closeLog = () => {
    if (logClosed) return;
    writeLog(logDecoder.end(), true);
    logClosed = true;
    if (logStream) { try { logStream.end(); } catch { /* ignore */ } }
  };
  try {
    logStream = fs.createWriteStream(logPath, { flags: 'a' });
    try { logBytes = fs.statSync(logPath).size; } catch { logBytes = 0; }
    writeLog(`${cmdHeader}\n${job.note || ''}`);
  } catch (err) {
    console.error('[runScript] 日志文件打开失败:', err.message);
  }

  let child;
  try {
    if (isCmdFile(tokens[0])) {
      child = spawn('cmd.exe', ['/d', '/c', ...tokens, ...paramArgs], { cwd: project.path, windowsHide: true, shell: false });
    } else {
      child = spawn(tokens[0], [...tokens.slice(1), ...paramArgs], { cwd: project.path, windowsHide: true, shell: false });
    }
  } catch (err) {
    closeRunQuiet(entry, runId, { status: 'error', exitCode: null, output: `${cmdHeader}\n启动失败：${err.message}`, durationMs: Date.now() - startedAtMs, logPath });
    closeLog();
    slot.active = Math.max(0, slot.active - 1);
    if (slot.active === 0 && slot.queue.length === 0) releaseRunLock(entry);
    pumpQueue(projectId);
    return;
  }

  // 按字节截断，保留前 200KB（DB 侧）；日志文件不截断
  const chunks = [];
  let bytes = 0;
  let truncated = false;
  const append = (buf) => {
    if (logStream && !logClosed) writeLog(logDecoder.write(buf));
    if (bytes >= MAX_OUTPUT_BYTES) { truncated = true; return; }
    const remain = MAX_OUTPUT_BYTES - bytes;
    if (buf.length > remain) {
      chunks.push(buf.subarray(0, remain));
      bytes = MAX_OUTPUT_BYTES;
      truncated = true;
    } else {
      chunks.push(buf);
      bytes += buf.length;
    }
  };
  child.stdout?.on('data', append);
  child.stderr?.on('data', append);

  let killed = false;
  const timer = setTimeout(() => {
    killed = true;
    killTree(child);
  }, (script.timeout || 300) * 1000);

  let settled = false;
  const settle = (status, exitCode, note = '') => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    const durationMs = Date.now() - startedAtMs;
    const snap = job.redactedSnapshot ? `[script-snapshot] ${JSON.stringify(job.redactedSnapshot)}\n` : '';
    let output = `${snap}${cmdHeader}\n${job.note || ''}${Buffer.concat(chunks).toString('utf8')}`;
    if (note) output += (output ? '\n' : '') + note;
    if (job.secretValues?.length) output = maskSecretsInText(output, job.secretValues);
    if (truncated) output += '\n...[输出已截断，仅保留前 200KB]';
    closeLog();

    // 重试策略（P4）：failed 且退出码在白名单内且未达上限 → 转 retrying 持锁等待重试
    const retryPolicy = parseJson(script.retry_policy, {});
    const maxAttempts = Math.min(5, Math.max(1, Number(retryPolicy.max_attempts) || 1));
    const retryOn = Array.isArray(retryPolicy.retry_on) ? retryPolicy.retry_on.map(Number) : [];
    const attempt = Number(job.attempt || 1);
    if (status === 'failed' && exitCode !== null && retryOn.includes(exitCode) && attempt < maxAttempts) {
      const backoffMs = Math.min(600000, Math.max(0, Number(retryPolicy.backoff_ms) || 0));
      const nextAttempt = attempt + 1;
      console.log(`[runScript] ${job.scriptId} 第 ${attempt} 次失败（exit ${exitCode}），${backoffMs}ms 后第 ${nextAttempt}/${maxAttempts} 次重试`);
      pRun(entry, 'UPDATE test_run SET status = ?, attempt = ?, max_attempts = ? WHERE id = ?', ['retrying', nextAttempt, maxAttempts, runId]);
      // 重试等待期间保留 slot.active 占位（不释放、不 pumpQueue），新任务只能排队/跳过
      setTimeout(() => {
        if (!runSlots.has(projectId)) return; // 期间服务已重启/清理
        const retryJob = { ...job, attempt: nextAttempt, note: `[第 ${nextAttempt}/${maxAttempts} 次尝试]\n` };
        startJob(retryJob, { retained: true });
      }, backoffMs);
      return;
    }

    // 终态：写 summary + 通知（P1）
    const runRow = pGet(entry, 'SELECT * FROM test_run WHERE id = ?', [runId]);
    const summary = buildSummary({ ...runRow, status, exit_code: exitCode, duration_ms: durationMs, output }, entry);
    closeRunQuiet(entry, runId, { status, exitCode, output, durationMs, summary, logPath });
    if (status === 'passed') {
      try { writebackBugStatus(entry, scriptId, status, bugId); } catch (err) { console.error('[runScript] 回写 Bug 失败:', err.message); }
    }
    // 通知必须基于落库后的终态记录（runRow 是更新前的 running/retrying 快照）
    const finalRow = pGet(entry, 'SELECT * FROM test_run WHERE id = ?', [runId]) || { ...runRow, status, exit_code: exitCode, duration_ms: durationMs };
    sendRunNotify(entry, script, finalRow, summary, output);
    slot.active = Math.max(0, slot.active - 1);
    if (slot.active === 0 && slot.queue.length === 0) releaseRunLock(entry);
    pumpQueue(projectId);
  };

  child.on('error', (err) => {
    settle('error', null, `启动失败：${err.message}`);
  });
  child.on('close', (code) => {
    if (killed) return settle('error', null, `执行超时（>${script.timeout || 300}s），已强制终止进程树`);
    settle(code === 0 ? 'passed' : 'failed', code);
  });
}

// options: { params?, bug_id?, plan_id?, mode?, confirm?, confirm_note?, trigger_source?, trigger_actor?, profile? }
// params 与脚本静态 params 浅合并（值为 null 时删除该静态参数）；bug_id / plan_id 省略时回退到脚本已有关联
// mode 只决定冲突处理：skip（默认）遇到同脚本在跑就跳过，wait 排队等待
export function runScript(scriptId, options = {}) {
  const optErrors = validateScriptRunOptions(options || {});
  if (optErrors.length) return { errors: optErrors };
  const loc = locate('script', scriptId);
  if (loc.errors) return locError(loc);
  const { entry, row: script } = loc;
  const project = entry.project;

  // 幂等键（入站触发 / 重试）：命中已有记录直接返回，不重复起进程
  if (options.idempotency_key) {
    const dup = findByIdempotencyKey(entry, 'test_run', options.idempotency_key);
    if (dup) return { data: dup };
  }

  if (!dirExists(project.path)) {
    return { errors: [{ field: 'project_id', message: `项目目录不存在：${project.path}` }] };
  }
  const tokens = tokenizeCommand(script.command);
  if (!tokens.length) return { errors: [{ field: 'command', message: '脚本命令为空' }] };

  // 参数合并（P3）：profile.params < 运行时 params（值为 null 删除该参数）
  let params = { ...parseJson(script.params, {}) };
  const profile = resolveProfile(script, options.profile);
  if (profile?.params) {
    for (const [k, v] of Object.entries(profile.params)) {
      if (v === null) delete params[k];
      else params[k] = v;
    }
  }
  for (const [k, v] of Object.entries(options.params || {})) {
    if (v === null) delete params[k];
    else params[k] = v;
  }
  const paramArgs = Object.entries(params).map(([k, v]) => `${k}=${v}`);
  // 仅 .cmd/.bat 分支走 cmd.exe 二次解析；对其命令 token 与参数值做元字符拒绝
  if (isCmdFile(tokens[0])) {
    const badToken = tokens.map((t) => findCmdMeta(t)).find(Boolean);
    const badArg = paramArgs.map((a) => findCmdMeta(a)).find(Boolean);
    if (badToken || badArg) {
      return { errors: [{ field: 'command', message: `Windows 批处理脚本（.cmd/.bat）的命令与参数不允许包含 cmd 元字符 & | < > ^ % ! ( ) 与换行符（命中：${cmdMetaLabel(badToken || badArg)}）` }] };
    }
  }

  // 确认门控：gate=confirm 的脚本，REST 与 MCP 双通道均需显式 confirm=true + 复核理由
  const gate = script.gate || 'none';
  if (gate === 'confirm' && options.confirm !== true) {
    return { errors: [{ field: 'confirm', message: '该脚本已启用执行前确认门控（gate=confirm），必须显式传 confirm=true 才可执行' }] };
  }
  const confirmNote = typeof options.confirm_note === 'string' ? options.confirm_note.trim() : '';
  if (gate === 'confirm' && !confirmNote) {
    return { errors: [{ field: 'confirm_note', message: '该脚本需填写人工复核说明 confirm_note（为何执行）' }] };
  }
  // 门控策略：高风险脚本不接受无人值守的 webhook / 定时调度自动确认，只能人工发起
  const triggerSourceIn = options.trigger_source || 'manual';
  if (gate === 'confirm' && ['webhook', 'schedule'].includes(triggerSourceIn)) {
    return { errors: [{ field: 'gate', message: '该脚本已启用执行前确认门控（gate=confirm），不支持 webhook / 定时调度自动触发，请人工执行' }] };
  }

  // 敏感参数遮蔽：命令行预览/输出/历史用 ***，子进程仍拿真实 paramArgs
  const secretKeys = resolveSecretKeys(params, parseJson(script.secret_params, []));
  const secretValues = [...secretKeys].map((k) => params[k]).filter((v) => v !== undefined && v !== null && String(v).length > 0);
  const displayArgs = maskParamArgs(params, secretKeys);
  const cmdHeader = `$ ${[...tokens, ...displayArgs].join(' ')}`;
  // 脚本定义快照：记录本次执行所基于的脚本版本（含版本 hash），便于追溯与精确重放
  const scriptSnapshot = {
    id: script.id, name: script.name, type: script.type, command: script.command,
    params, timeout: script.timeout, gate: script.gate || 'none',
    secret_params: parseJson(script.secret_params, []),
    script_version_hash: scriptVersionHash(script),
    snapshot_at: now(),
  };
  // 入库/输出/日志一律使用脱敏快照；原始 params 只存在于本次执行内存
  const storedSnapshot = redactSnapshot(scriptSnapshot, secretKeys);
  const envFingerprint = collectEnvFingerprint(entry);

  // 关联 Bug：显式传 bug_id（含 null）优先；省略则取首个已关联 Bug
  let bugId = null;
  if (options.bug_id !== undefined) {
    bugId = options.bug_id || null;
    if (bugId && !pGet(entry, 'SELECT id FROM bug WHERE id = ?', [bugId])) {
      return { errors: [{ field: 'bug_id', message: `关联 Bug 不存在（可用 list_bugs 获取合法 Bug 编号）` }] };
    }
  } else {
    const link = pGet(entry, "SELECT source_id FROM link WHERE script_id = ? AND source_type = 'bug' ORDER BY created_at LIMIT 1", [scriptId]);
    bugId = link?.source_id || null;
  }

  // 关联计划：显式传 plan_id（含 null）优先；省略则取 Bug 所属计划或首个已关联计划
  let planId = null;
  if (options.plan_id !== undefined) {
    planId = options.plan_id || null;
    if (planId && !pGet(entry, 'SELECT id FROM plan WHERE id = ?', [planId])) {
      return { errors: [{ field: 'plan_id', message: `关联计划不存在（可用 list_plans 获取合法计划编号）` }] };
    }
  } else {
    const bugRow = bugId ? pGet(entry, 'SELECT plan_id FROM bug WHERE id = ?', [bugId]) : null;
    const planLink = pGet(entry, "SELECT source_id FROM link WHERE script_id = ? AND source_type = 'plan' ORDER BY created_at LIMIT 1", [scriptId]);
    planId = bugRow?.plan_id || planLink?.source_id || null;
  }

  // 硬约束 1：门禁互斥 —— 同一脚本已在 running/queued 时默认跳过，避免重复起引擎/进程
  const mode = options.mode === 'wait' ? 'wait' : 'skip';
  const sameScript = busyRuns(entry, scriptId);
  if (sameScript.length && mode !== 'wait') {
    const busy = sameScript[0];
    return {
      data: skipRun(entry, {
        scriptId, bugId, planId, cmdHeader, scriptSnapshot: storedSnapshot, sessionId: options.session_id || '',
        reason: `同一脚本已有${busy.status === 'queued' ? '排队' : '运行'}中的执行（${busy.id}），按门禁互斥约束本次跳过；如需排队等待请传 mode="wait"`,
      }),
    };
  }

  // 硬约束 2：调试排队 —— 同项目串行，忙时进 FIFO 队列并返回 status=queued
  const slot = runSlot(project.id);
  const queued = slot.active >= RUN_CONCURRENCY || slot.queue.length > 0;
  const triggerSource = options.trigger_source || 'manual';
  const retryPolicy = parseJson(script.retry_policy, {});
  const maxAttempts = Math.min(5, Math.max(1, Number(retryPolicy.max_attempts) || 1));
  // 运行锁：标记本项目有实例在执行/排队，防止其他实例启动时 reconcile 误清在途运行
  acquireRunLock(entry);
  const run = createTestRun(entry, {
    scriptId, bugId, planId, kind: 'script', status: queued ? 'queued' : 'running', scriptSnapshot: storedSnapshot,
    triggerSource, triggerActor: options.trigger_actor || '', attempt: 1, maxAttempts,
    paramsJson: JSON.stringify(redactParams(params, secretKeys)), envFingerprint,
    sessionId: options.session_id || '',
    clientRequestId: options.idempotency_key || null,
  });
  const job = {
    entry, project, script, tokens, paramArgs, scriptId, bugId, cmdHeader,
    secretValues, confirmNote, redactedSnapshot: storedSnapshot, attempt: 1,
    runId: run.id, projectId: project.id,
    note: gate === 'confirm' ? `[人工确认门控] 已复核（${confirmNote}）\n` : '',
  };
  if (queued) {
    const queuePosition = slot.active + slot.queue.length + 1;
    enqueueJob(job);
    return { data: { ...pGet(entry, 'SELECT * FROM test_run WHERE id = ?', [run.id]), queue_position: queuePosition } };
  }
  startJob(job);
  return { data: pGet(entry, 'SELECT * FROM test_run WHERE id = ?', [run.id]) };
}

// 运行态势：供 /api/health 暴露当前运行中 / 排队中 / 重试中任务数（以 test_run 表为准）
export function getRunStats() {
  let running = 0;
  let queued = 0;
  let retrying = 0;
  for (const entry of listProjectDbs()) {
    try {
      const row = pGet(entry, "SELECT SUM(CASE WHEN status = 'running' THEN 1 ELSE 0 END) AS running, SUM(CASE WHEN status = 'queued' THEN 1 ELSE 0 END) AS queued, SUM(CASE WHEN status = 'retrying' THEN 1 ELSE 0 END) AS retrying FROM test_run WHERE status IN ('running', 'queued', 'retrying')");
      running += Number(row?.running || 0);
      queued += Number(row?.queued || 0);
      retrying += Number(row?.retrying || 0);
    } catch { /* 忽略单个项目异常 */ }
  }
  return { running, queued, retrying };
}

// 服务启动时把上次残留的 running / queued / retrying 记录置为 error（排队中的任务随进程退出而失效）
export function reconcileRunningRuns() {
  runSlots.clear();
  for (const entry of listProjectDbs()) {
    try {
      // 运行锁保护：另一个存活实例正在该项目执行/排队时，不要清它的在途运行
      if (runLockHeldByLiveInstance(entry)) continue;
      pRun(entry,
        "UPDATE test_run SET status = 'error', finished_at = ?, output = COALESCE(output, '') || '\n[服务重启，执行/排队/重试中断]' WHERE status IN ('running', 'queued', 'retrying')",
        [now()]);
    } catch { /* 忽略单个项目异常 */ }
  }
}

// ─── 执行闭环增强：MCP 读取面 / 对比 / 重放 / 入站触发 ───
// 读取单条执行的结构化摘要（不含原始 output）
export function getExecution(runId, projectId) {
  const loc = locate('test_run', runId, projectId);
  if (loc.errors) return locError(loc);
  const run = normalizeRun(loc.row);
  const summary = run.summary && Object.keys(run.summary).length ? run.summary : buildSummary(run, loc.entry);
  return { data: summary };
}

// 按字节范围读文件（避免把超大日志整个读进内存）
function readFileRange(absPath, start, maxBytes) {
  let fd;
  try {
    fd = fs.openSync(absPath, 'r');
    const size = fs.fstatSync(fd).size;
    const from = Math.max(0, Math.min(Number(start) || 0, size));
    const len = Math.max(0, Math.min(maxBytes, size - from));
    if (!len) return { text: '', from, size, next: from };
    const buf = Buffer.allocUnsafe(len);
    const n = fs.readSync(fd, buf, 0, len, from);
    return { text: buf.subarray(0, n).toString('utf8'), from, size, next: from + n };
  } catch {
    return { text: '', from: 0, size: 0, next: 0 };
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* ignore */ } }
  }
}

function truncateUtf8Bytes(text, maxBytes) {
  const buf = Buffer.from(String(text ?? ''), 'utf8');
  if (buf.length <= maxBytes) return { text: String(text ?? ''), truncated: false };
  return { text: buf.subarray(0, maxBytes).toString('utf8'), truncated: true };
}

// 读取执行日志尾部（优先日志文件，DB output 兜底），支持关键字过滤，硬上限 20KB（按字节）
export function getExecutionLogs(runId, { tail = 200, grep } = {}, projectId) {
  const loc = locate('test_run', runId, projectId);
  if (loc.errors) return locError(loc);
  const run = loc.row;
  const absLog = resolveLogPath(loc.entry, run.log_path);
  let text = '';
  if (absLog && fs.existsSync(absLog)) {
    // 只读末尾窗口（约 512KB），不做全文件同步读
    const stat = fs.statSync(absLog);
    const WINDOW = 512 * 1024;
    const start = Math.max(0, stat.size - WINDOW);
    const r = readFileRange(absLog, start, WINDOW);
    text = r.text;
    if (start > 0) text = text.slice(text.indexOf('\n') + 1 || text.length);
  }
  if (!text) text = String(run.output || '');
  const lines = text.split('\n');
  const start = Math.max(0, lines.length - Math.max(1, Math.min(2000, Number(tail) || 200)));
  let sel = lines.slice(start);
  if (grep) {
    const kw = String(grep).toLowerCase();
    sel = sel.filter((l) => l.toLowerCase().includes(kw));
  }
  const joined = sel.join('\n');
  const cut = truncateUtf8Bytes(joined, 20 * 1024);
  const out = cut.truncated ? `${cut.text}\n...[日志超过 20KB 已截断]` : cut.text;
  return { data: { run_id: run.id, lines: sel.length, text: out, log_path: run.log_path || '' } };
}

// 日志文件路径解析：绝对路径直接用，相对路径拼项目目录
function resolveLogPath(entry, logPath) {
  if (!logPath) return null;
  if (path.isAbsolute(logPath)) return logPath;
  return path.join(entry.dir, logPath.replace(/^\.dev-board\//, ''));
}

// SSE 增量日志：按字节游标读取（每次最多 256KB），不做全文件读
export function getExecutionLogChunk(runId, { fromByte = 0 } = {}, projectId) {
  const loc = locate('test_run', runId, projectId);
  if (loc.errors) return locError(loc);
  const run = loc.row;
  const absLog = resolveLogPath(loc.entry, run.log_path);
  if (absLog && fs.existsSync(absLog)) {
    const r = readFileRange(absLog, fromByte, 256 * 1024);
    return { data: { text: r.text, nextByte: r.next, totalBytes: r.size, from: r.from } };
  }
  const fallback = Buffer.from(String(run.output || ''), 'utf8');
  const from = Math.max(0, Math.min(Number(fromByte) || 0, fallback.length));
  return { data: { text: fallback.subarray(from, from + 256 * 1024).toString('utf8'), nextByte: Math.min(fallback.length, from + 256 * 1024), totalBytes: fallback.length, from } };
}

// 兼容接口：按行游标返回（仅适合中小日志，新代码请用 getExecutionLogChunk）
export function getExecutionLogLines(runId, { fromLine = 0 } = {}, projectId) {
  const loc = locate('test_run', runId, projectId);
  if (loc.errors) return locError(loc);
  const run = loc.row;
  const absLog = resolveLogPath(loc.entry, run.log_path);
  let text = '';
  if (absLog && fs.existsSync(absLog)) {
    const stat = fs.statSync(absLog);
    const start = Math.max(0, stat.size - 2 * 1024 * 1024);
    text = readFileRange(absLog, start, 2 * 1024 * 1024).text;
  }
  if (!text) text = String(run.output || '');
  const lines = text.split('\n');
  const total = lines.length;
  const sel = fromLine > 0 ? lines.slice(fromLine) : lines;
  return { data: { lines: sel, total, from: fromLine } };
}

// 等待执行到终态或超时（不阻塞服务）
export async function waitExecution(runId, { timeoutSec = 60 } = {}, projectId) {
  const deadline = Date.now() + Math.max(1, Math.min(600, Number(timeoutSec) || 60)) * 1000;
  while (Date.now() < deadline) {
    const loc = locate('test_run', runId, projectId);
    if (loc.errors) return locError(loc);
    const run = normalizeRun(loc.row);
    if (!['running', 'queued', 'retrying'].includes(run.status)) {
      return { data: run.summary && Object.keys(run.summary).length ? run.summary : buildSummary(run, loc.entry) };
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  const loc = locate('test_run', runId, projectId);
  if (loc.errors) return locError(loc);
  const run = normalizeRun(loc.row);
  return { data: { ...(run.summary || buildSummary(run, loc.entry)), timeout: true } };
}

// 历史对比（P2）：duration / exit / env 指纹 / 首处分歧
function stripAnsiAndTs(text) {
  return String(text || '').replace(/\x1b\[[0-9;]*m/g, '').replace(/\[\d{4}-\d{2}-\d{2}T[\d:.]+Z\]/g, '');
}
function diffLines(base, target) {
  const b = stripAnsiAndTs(base).split('\n');
  const t = stripAnsiAndTs(target).split('\n');
  // 首处分歧：逐行比较公共前缀
  let firstIdx = -1;
  const len = Math.min(b.length, t.length);
  for (let i = 0; i < len; i++) {
    if (b[i] !== t[i]) { firstIdx = i; break; }
  }
  if (firstIdx === -1 && b.length !== t.length) firstIdx = len;
  const bSet = new Set(b);
  const tSet = new Set(t);
  const removed = b.filter((l) => !tSet.has(l)).slice(0, 50);
  const added = t.filter((l) => !bSet.has(l)).slice(0, 50);
  const firstDivergence = firstIdx >= 0 ? {
    line: firstIdx + 1,
    base: b[firstIdx] ?? '',
    target: t[firstIdx] ?? '',
  } : null;
  return { added, removed, first_divergence: firstDivergence };
}
export function compareRuns(runId, { base = 'prev' } = {}, projectId) {
  const loc = locate('test_run', runId, projectId);
  if (loc.errors) return locError(loc);
  const entry = loc.entry;
  const target = normalizeRun(loc.row);
  let baseRow = null;
  if (base === 'last_success') {
    baseRow = pGet(entry, "SELECT * FROM test_run WHERE script_id = ? AND status = 'passed' AND id <> ? ORDER BY started_at DESC LIMIT 1", [target.script_id, target.id]);
  } else if (base === 'prev') {
    baseRow = pGet(entry, "SELECT * FROM test_run WHERE script_id = ? AND id <> ? ORDER BY started_at DESC LIMIT 1", [target.script_id, target.id]);
  } else {
    const bl = locate('test_run', base, projectId);
    if (bl.errors) return { errors: bl.errors };
    baseRow = bl.row;
  }
  if (!baseRow) return { errors: [{ field: 'base', message: '找不到对比基线' }] };
  const baseRun = normalizeRun(baseRow);
  const envDiff = {};
  for (const k of new Set([...Object.keys(baseRun.env_fingerprint || {}), ...Object.keys(target.env_fingerprint || {})])) {
    const b = JSON.stringify(baseRun.env_fingerprint?.[k]);
    const t = JSON.stringify(target.env_fingerprint?.[k]);
    if (b !== t) envDiff[k] = [b, t];
  }
  return {
    data: {
      base: { id: baseRun.id, status: baseRun.status, duration_ms: baseRun.duration_ms, env: baseRun.env_fingerprint },
      target: { id: target.id, status: target.status, duration_ms: target.duration_ms, env: target.env_fingerprint },
      duration_delta_ms: (target.duration_ms ?? 0) - (baseRun.duration_ms ?? 0),
      exit_changed: (baseRun.exit_code ?? null) !== (target.exit_code ?? null),
      env_diff: envDiff,
      output_diff: diffLines(baseRow.output || '', target.output || ''),
    },
  };
}

// 重放（P2）：用快照参数走 runScript，hash 漂移需 confirm=true；被脱敏的敏感参数必须重新提供
export function replayRun(runId, { confirm = false, params: suppliedParams = null } = {}, projectId) {
  const loc = locate('test_run', runId, projectId);
  if (loc.errors) return locError(loc);
  const run = normalizeRun(loc.row);
  const snap = run.script_snapshot;
  if (!snap || !snap.id) return { errors: [{ field: 'script_snapshot', message: '该记录无脚本快照，无法重放' }] };
  const scriptLoc = locate('script', snap.id);
  if (scriptLoc.errors) return { errors: [{ field: 'script_id', message: '快照脚本已不存在，无法重放' }] };
  const currentHash = scriptVersionHash(scriptLoc.row);
  if (currentHash !== snap.script_version_hash && confirm !== true) {
    return { data: { drifted: true, current_hash: currentHash, snapshot_hash: snap.script_version_hash, message: '脚本定义已变化，需 confirm=true 确认按当前脚本重放' } };
  }
  const snapParams = { ...(snap.params || {}) };
  const secretKeys = resolveSecretKeys(snapParams, Array.isArray(snap.secret_params) ? snap.secret_params : []);
  const supplied = suppliedParams && typeof suppliedParams === 'object' ? suppliedParams : {};
  const missing = [];
  for (const k of secretKeys) {
    if (snapParams[k] === '***' && (supplied[k] === undefined || supplied[k] === null || supplied[k] === '')) missing.push(k);
  }
  if (missing.length) {
    return { errors: missing.map((k) => ({ field: `params.${k}`, message: `重放需要重新提供敏感参数 ${k}` })) };
  }
  for (const k of secretKeys) if (snapParams[k] === '***' && supplied[k] !== undefined) snapParams[k] = supplied[k];
  for (const [k, v] of Object.entries(supplied)) if (!(k in snapParams) || v !== undefined) snapParams[k] = v;
  return runScript(snap.id, {
    params: snapParams,
    bug_id: run.bug_id || null,
    plan_id: run.plan_id || null,
    confirm: true,
    confirm_note: `重放执行记录 ${runId}`,
    trigger_source: 'replay',
    trigger_actor: 'replay',
    session_id: run.session_id || undefined,
  });
}

// 入站触发（P3）：持久化 scoped token（库内只存 hash，可过期/吊销）+ 幂等键 + 限流
const TRIGGER_LIMIT_MS = 60 * 1000;
const TRIGGER_TTL_DAYS = Math.max(1, Math.min(365, parseInt(process.env.DEVBOARD_TRIGGER_TTL_DAYS, 10) || 30));
const triggerHits = new Map(); // token_hash -> last hit ms
function hashTriggerToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}
export function registerTriggerToken(projectId, { ttlDays = TRIGGER_TTL_DAYS } = {}) {
  const { entry, errors } = requireEntry(projectId);
  if (errors) return { errors };
  const token = `tb_${crypto.randomBytes(18).toString('hex')}`;
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + Math.max(1, Math.min(365, Number(ttlDays) || TRIGGER_TTL_DAYS)) * 24 * 3600 * 1000);
  pRun(entry,
    'INSERT INTO trigger_token (token_hash, project_id, created_at, expires_at, revoked_at) VALUES (?, ?, ?, ?, NULL)',
    [hashTriggerToken(token), projectId, createdAt.toISOString(), expiresAt.toISOString()]);
  return token;
}
export function resolveTriggerToken(token) {
  if (!token) return { errors: [{ field: 'token', message: '触发令牌无效' }] };
  const hash = hashTriggerToken(token);
  for (const entry of listProjectDbs()) {
    const row = pGet(entry, 'SELECT * FROM trigger_token WHERE token_hash = ?', [hash]);
    if (!row) continue;
    if (row.revoked_at) return { errors: [{ field: 'token', message: '触发令牌已吊销或无效' }] };
    if (row.expires_at && row.expires_at <= new Date().toISOString()) return { errors: [{ field: 'token', message: '触发令牌已吊销或无效' }] };
    return { entry, row, hash };
  }
  return { errors: [{ field: 'token', message: '触发令牌无效' }] };
}
export function revokeTriggerToken(token, projectId) {
  const resolved = resolveTriggerToken(token);
  if (resolved.errors) return resolved;
  const { entry, row } = resolved;
  if (projectId && entry.project.id !== projectId) return { errors: [{ field: 'project_id', message: '令牌不属于该项目' }] };
  pRun(entry, 'UPDATE trigger_token SET revoked_at = ? WHERE token_hash = ?', [new Date().toISOString(), row.token_hash]);
  triggerHits.delete(row.token_hash);
  return { data: { revoked: true } };
}
export function triggerRun(scriptId, { token, idempotencyKey } = {}) {
  const resolved = resolveTriggerToken(token);
  if (resolved.errors) return resolved;
  const { entry: tokenEntry, hash } = resolved;
  const loc = locate('script', scriptId);
  if (loc.errors) return locError(loc);
  if (loc.entry.project.id !== tokenEntry.project.id) return { errors: [{ field: 'project_id', message: '令牌无权访问该项目' }] };
  // 幂等优先：同一幂等键重复投递直接返回原记录，不受限流影响
  if (idempotencyKey) {
    const dup = pGet(loc.entry, 'SELECT * FROM test_run WHERE client_request_id = ?', [idempotencyKey]);
    if (dup) return { data: dup };
  }
  const nowMs = Date.now();
  if (triggerHits.has(hash) && nowMs - triggerHits.get(hash) < TRIGGER_LIMIT_MS) {
    return { errors: [{ field: 'rate_limit', message: '触发过于频繁，请稍后再试' }] };
  }
  triggerHits.set(hash, nowMs);
  return runScript(scriptId, { trigger_source: 'webhook', trigger_actor: 'webhook', idempotency_key: idempotencyKey || null });
}

// ─── 调度（P4）：自研 5 字段 cron 解析 + tick ───
// schedule 三种形态：{ kind: 'every', minutes: 30 } | { kind: 'daily', at: '09:30' } | { kind: 'cron', expr: '*/15 * * * *' }
export function parseSchedule(schedule) {
  const s = typeof schedule === 'string' ? parseJson(schedule, {}) : schedule;
  if (!s || !s.kind) return null;
  if (s.kind === 'every') {
    const minutes = Number(s.minutes);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) return null;
    return { kind: 'every', minutes };
  }
  if (s.kind === 'daily') {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(s.at || ''));
    if (!m) return null;
    const hour = Number(m[1]);
    const minute = Number(m[2]);
    if (hour > 23 || minute > 59) return null;
    return { kind: 'daily', hour, minute };
  }
  if (s.kind === 'cron') {
    const fields = String(s.expr || '').trim().split(/\s+/);
    if (fields.length !== 5) return null;
    if (!isValidCronExpr(fields.join(' '))) return null;
    return { kind: 'cron', fields };
  }
  return null;
}
// 单字段 cron 匹配：支持 *、n、a-b、*/s、a-b/s、n/s（n 到上界，步长从 n 起算）
function cronFieldValues(field, min, max) {
  const vals = new Set();
  for (const part of String(field).split(',')) {
    const [rangePart, stepPart] = part.split('/');
    const step = stepPart === undefined ? 1 : Number(stepPart);
    if (!Number.isInteger(step) || step < 1) return null;
    let lo;
    let hi;
    if (rangePart === '*') { lo = min; hi = max; }
    else if (rangePart.includes('-')) {
      const [a, b] = rangePart.split('-').map(Number);
      if (!Number.isInteger(a) || !Number.isInteger(b)) return null;
      lo = a; hi = b;
    } else {
      const n = Number(rangePart);
      if (!Number.isInteger(n)) return null;
      lo = n;
      hi = stepPart === undefined ? n : max;
    }
    if (lo < min || hi > max || lo > hi) return null;
    for (let v = lo; v <= hi; v += step) vals.add(v);
  }
  return vals;
}
function cronMatchesMinute(sched, date) {
  const [mf, hf, df, monf, dowf] = sched.fields;
  const mSet = cronFieldValues(mf, 0, 59);
  const hSet = cronFieldValues(hf, 0, 23);
  const domSet = cronFieldValues(df, 1, 31);
  const monSet = cronFieldValues(monf, 1, 12);
  const dowSet = cronFieldValues(dowf, 0, 7);
  if (!mSet || !hSet || !domSet || !monSet || !dowSet) return false;
  const dow = date.getDay(); // 0=周日；cron 中 7 也代表周日
  const dowMatch = dowSet.has(dow) || (dow === 0 && dowSet.has(7));
  if (!mSet.has(date.getMinutes()) || !hSet.has(date.getHours()) || !monSet.has(date.getMonth() + 1)) return false;
  const domRestricted = df !== '*';
  const dowRestricted = dowf !== '*';
  if (domRestricted && dowRestricted) return domSet.has(date.getDate()) || dowMatch; // 经典 cron：日/周都限定时取 OR
  return domSet.has(date.getDate()) && dowMatch;
}
function minuteKeyOf(date) {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()} ${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`;
}
function parseMinuteKeyMs(key) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2}) (\d{1,2}):(\d{2})$/.exec(String(key || ''));
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), 0, 0).getTime();
}
export function scheduleDue(sched, date, lastFiredMinute) {
  if (lastFiredMinute === minuteKeyOf(date)) return false;
  if (sched.kind === 'every') {
    const lastMs = parseMinuteKeyMs(lastFiredMinute);
    if (lastMs === null) return true;
    return (date.getTime() - lastMs) >= sched.minutes * 60 * 1000;
  }
  if (sched.kind === 'daily') {
    return date.getHours() === sched.hour && date.getMinutes() === sched.minute;
  }
  if (sched.kind === 'cron') {
    return cronMatchesMinute(sched, date);
  }
  return false;
}
let scheduleTimer = null;
export function startScheduleTick() {
  if (scheduleTimer) return;
  const tickMs = Math.max(2000, parseInt(process.env.DEVBOARD_SCHED_TICK_MS, 10) || 20000);
  scheduleTimer = setInterval(() => tickSchedules(), tickMs);
  if (scheduleTimer.unref) scheduleTimer.unref();
}
function tickSchedules() {
  const nowDate = new Date();
  const minuteKey = minuteKeyOf(nowDate);
  for (const entry of listProjectDbs()) {
    let rows;
    try {
      rows = pAll(entry, "SELECT * FROM script WHERE schedule <> ''");
    } catch { continue; }
    for (const script of rows) {
      // 高风险脚本不接受无人值守的定时自动确认
      if ((script.gate || 'none') === 'confirm') continue;
      const sched = parseSchedule(script.schedule);
      if (!sched) continue;
      const state = pGet(entry, 'SELECT * FROM script_schedule_state WHERE script_id = ?', [script.id]);
      if (state?.last_fired_minute === minuteKey) continue;
      if (!scheduleDue(sched, nowDate, state?.last_fired_minute)) continue;
      // 触发统一走 runScript（受互斥/队列约束），不绕过锁
      const r = runScript(script.id, { trigger_source: 'schedule', confirm_note: `调度触发 ${sched.kind}` });
      if (!r.errors) {
        pRun(entry, 'INSERT OR REPLACE INTO script_schedule_state (script_id, last_fired_minute, last_run_id) VALUES (?, ?, ?)',
          [script.id, minuteKey, r.data?.id || null]);
      }
    }
  }
}
