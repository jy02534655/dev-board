#!/usr/bin/env node
// tests/longterm/run.mjs — dev-board 长期自动回归入口
// 1) 隔离临时服务 + 临时项目跑 10 个模块功能用例（云端同步排除），结束删除全部测试数据
// 2) Playwright 检查各模块交互与布局一致性
// 3) 每次运行按 git 提交记录自动增补模块 smoke 用例（去重、排除同步）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LT, ROOT, CASES_DIR, IMPL_DIR, STATE_DIR, TMP_DIR, ensureDir, readJson, writeJson, rmrf, exists,
  nowIso, stamp, sleep, pickPort, fmtDuration, rel, log, truncate,
} from './lib/util.mjs';
import { createClient } from './lib/http.mjs';
import { acquireLock, startServer, checkDist, buildWeb, runPreview } from './lib/server.mjs';
import { syncAutoCases, loadAutoCases, autoSummary, ensureAutoFiles } from './lib/autocases.mjs';
import { loadImpls, validateCatalog, runFunctionalCases } from './lib/functional.mjs';
import { seedAll, cleanupAll, verifyRegistryClean, realDbSnapshot, compareRealDb } from './lib/seed.mjs';
import { runUiChecks } from './lib/ui.mjs';
import { summarize, writeReports, printSummary } from './lib/report.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CATALOG_FILE = path.join(CASES_DIR, 'catalog.json');
const STATE_FILE = path.join(STATE_DIR, 'state.json');
const AUTO_FILE = path.join(STATE_DIR, 'auto_cases.json');
const CHANGELOG_FILE = path.join(STATE_DIR, 'auto_changelog.md');
const REAL_DB = path.join(ROOT, '.dev-board', 'dev-board.db');
const REAL_AI_CONFIG = path.join(ROOT, 'server', 'config', 'ai-config.json');

function parseArgs(argv) {
  const out = {};
  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') out.help = true;
    else if (arg.startsWith('--')) {
      const i = arg.indexOf('=');
      if (i === -1) out[arg.slice(2)] = true;
      else out[arg.slice(2, i)] = arg.slice(i + 1);
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  console.log(`dev-board 长期自动回归（tests/longterm）

用法：node tests/longterm/run.mjs [选项]

选项：
  --only=plan,bug        只跑指定模块的功能用例（布局一致性仍覆盖全部模块）
  --no-ui                跳过 Playwright 布局/交互检查（报告标记 INCOMPLETE）
  --build                运行前构建前端（web/dist）
  --allow-ui-skip        浏览器/构建不可用时允许跳过布局检查（默认判 INCOMPLETE）
  --no-auto-update       本次不按 git 提交记录增补用例
  --since=<sha>          指定自动用例的起始提交（默认读 .state/state.json）
  --baseline=<sha>       无状态/基线失效时的回退提交（默认 HEAD~12）
  --update-only          只更新自动用例，不跑测试
  --no-history           不写 reports/history
  --history-limit=N      历史报告保留数量（默认 30）

退出码：0=通过；1=有失败；2=未完成（UI 跳过/被锁/环境不足）。
用例目录：tests/longterm/cases/catalog.json；实现：tests/longterm/impl/<模块>.mjs。`);
  process.exit(0);
}

const startedAt = new Date();
const stampStr = stamp(startedAt);
const only = args.only ? new Set(String(args.only).split(',').map((s) => s.trim()).filter(Boolean)) : null;
const runDir = path.join(TMP_DIR, `run-${stampStr}-${process.pid}`);
const projectPath = path.join(runDir, 'project');
const dataDir = path.join(runDir, 'data');
const configDir = path.join(runDir, 'config');
const logsDir = path.join(runDir, 'logs');
ensureDir(runDir);

let lock = null;
let server = null;
let preview = null;
let ui = { skipped: true, reason: '未执行', results: [], pages: {} };
let functional = [];
let autoCases = [];
let autoMeta = null;
let autoError = null;
let cleanup = null;
let fatal = null;
let seedState = {};
let ctx = null;
let dist = checkDist();
const limitations = [];

const finish = (report, code) => {
  const paths = writeReports(report, { keepHistory: !args['no-history'], historyLimit: Number(args['history-limit'] || 30) });
  printSummary(report, paths);
  releaseAll();
  process.exit(code);
};

const releaseAll = () => {
  try { preview?.stop(); } catch { /* ignore */ }
  try { server?.stop(); } catch { /* ignore */ }
  try { if (lock?.ok) lock.release(); } catch { /* ignore */ }
};

const main = async () => {
  log.info(`dev-board 长测  ${nowIso()}`);
  log.info(`仓库：${ROOT}`);
  log.info(`Node ${process.version}｜平台 ${process.platform}｜前端 dist：${dist.exists ? (dist.stale ? '存在但可能过期' : '存在') : '缺失'}`);
  if (only) log.info(`仅跑模块：${[...only].join(', ')}（布局一致性仍覆盖全部模块）`);

  lock = acquireLock({ kind: 'longterm', only: only ? [...only] : null });
  if (!lock.ok) {
    log.fail(lock.reason);
    process.exit(2);
  }

  const catalog = readJson(CATALOG_FILE, null);
  if (!catalog || !Array.isArray(catalog.modules)) throw new Error(`用例目录不可读：${CATALOG_FILE}`);
  ensureDir(STATE_DIR);
  ensureAutoFiles(AUTO_FILE, CHANGELOG_FILE);

  // 1. 提交驱动的自动用例
  log.step('按 git 提交记录更新用例');
  if (args['no-auto-update']) {
    log.skip('--no-auto-update：跳过');
  } else {
    try {
      autoMeta = await syncAutoCases({
        catalog, statePath: STATE_FILE, autoPath: AUTO_FILE, changelogPath: CHANGELOG_FILE,
        since: args.since || null, baseline: args.baseline || null, log: (m) => console.log(m),
      });
    } catch (e) {
      autoError = e;
      log.fail(`自动用例更新失败：${e.message}`);
      limitations.push(`自动用例更新失败：${e.message}`);
    }
  }

  if (args['update-only']) {
    const cases = loadAutoCases(AUTO_FILE);
    const s = autoSummary(cases);
    console.log(`\n自动用例累计 ${s.total} 条（启用 ${s.enabled}）：${Object.entries(s.byModule).map(([k, v]) => `${k}=${v}`).join('，') || '无'}`);
    releaseAll();
    process.exit(autoError ? 1 : 0);
  }

  // 2. 用例实现预检（缺实现直接失败，不静默跳过）
  log.step('用例实现预检');
  const { impls, missingFiles } = await loadImpls(catalog, IMPL_DIR);
  const implErrors = validateCatalog(catalog, impls, missingFiles);
  if (implErrors.length) {
    for (const e of implErrors) log.fail(e);
    throw new Error(`用例目录与实现不一致（${implErrors.length} 项），请补齐后再运行`);
  }
  const totalCases = catalog.modules.reduce((n, m) => n + m.cases.filter((c) => c.enabled !== false).length, 0);
  log.ok(`${catalog.modules.length} 个模块 / ${totalCases} 条功能用例；排除云端同步（${catalog.excluded?.sync?.reason || '按需求'}）`);

  // 3. 前端构建/新鲜度
  if (args.build) {
    log.step('构建前端（web/dist）');
    const b = await buildWeb();
    if (!b.ok) {
      log.fail(`前端构建失败：${String(b.output || '').slice(-1200)}`);
      limitations.push('前端构建失败，布局检查不可用');
    } else {
      log.ok('前端构建完成');
    }
    dist = checkDist();
  }
  if (dist.stale) {
    log.skip(`web/dist 可能过期：${dist.reason}（可用 --build 重建）`);
    limitations.push(`web/dist 可能过期：${dist.reason}`);
  }
  const uiRequested = !args['no-ui'];
  if (!uiRequested) {
    ui.reason = '--no-ui';
    limitations.push('按 --no-ui 跳过布局/交互检查');
  } else if (!dist.exists) {
    ui.reason = dist.reason || 'web/dist 不存在';
    limitations.push(`布局检查跳过：${ui.reason}`);
  }

  const realDbBefore = realDbSnapshot([REAL_DB]);
  const realAiBefore = (() => { try { return fs.statSync(REAL_AI_CONFIG); } catch { return null; } })();
  const realAiSnapshot = realAiBefore ? { mtimeMs: realAiBefore.mtimeMs, size: realAiBefore.size } : null;

  // 4. 隔离服务 + 种子数据
  const apiPort = await pickPort(5280);
  log.step(`启动隔离服务 :${apiPort}`);
  server = await startServer({ port: apiPort, dataDir, configDir, logFile: path.join(logsDir, 'server.log') });
  log.ok(`服务就绪 ${server.apiBase}`);
  const api = createClient(server.apiBase, { timeout: 20000 });

  try {
    log.step('创建隔离临时项目与种子数据');
    ctx = await seedAll(api, {
      projectPath, projectName: `长测临时项目 ${stampStr}`, stamp: stampStr,
      log: (m) => console.log(m), state: seedState,
    });
  } catch (e) {
    fatal = e;
    log.fail(`种子数据创建失败：${e.message}`);
    throw e;
  }

  // 5. 模块功能用例
  log.step('模块功能用例（排除云端同步）');
  functional = await runFunctionalCases({
    catalog, impls,
    ctx: {
      ...ctx, api, projectPath, projectName: ctx.projectName, runDir, stamp: stampStr,
      ids: ctx, shared: {}, realAiConfig: REAL_AI_CONFIG, realAiConfigBefore: realAiSnapshot,
    },
    only, log,
  });

  // 6. 布局/交互一致性
  if (uiRequested && dist.exists) {
    log.step('交互与布局一致性（Playwright）');
    const previewPort = await pickPort(4280);
    try {
      preview = await runPreview({ port: previewPort, apiTarget: server.base, logFile: path.join(logsDir, 'preview.log') });
      ui = await runUiChecks({
        catalog, previewBase: preview.base, apiBase: server.apiBase, pid: ctx.pid, log, widths: [1440, 1280],
      });
      if (ui.skipped) {
        log.skip(ui.reason);
        limitations.push(`布局/交互检查跳过：${ui.reason}`);
      }
    } catch (e) {
      ui = { skipped: true, reason: e.message, results: [], pages: {} };
      log.fail(`布局检查失败：${e.message}`);
      limitations.push(`布局检查异常：${e.message}`);
    } finally {
      try { preview?.stop(); } catch { /* ignore */ }
      preview = null;
    }
  }
  const uiResults = ui.skipped
    ? catalog.shared.cases.map((c) => ({ ...c, module: 'shared-ui', status: 'skipped', detail: ui.reason, duration_ms: 0 }))
    : ui.results;

  // 7. 自动用例 smoke
  log.step('自动用例 smoke（提交驱动）');
  const autoStoreCases = loadAutoCases(AUTO_FILE).filter((c) => c.enabled !== false);
  if (args['no-auto-update']) {
    autoCases.push({ id: 'LT-AUTO-01', module: 'auto', name: '按 git 提交记录自动增补模块 smoke 用例', status: 'skipped', detail: '--no-auto-update', duration_ms: 0 });
  } else if (autoError) {
    autoCases.push({ id: 'LT-AUTO-01', module: 'auto', name: '按 git 提交记录自动增补模块 smoke 用例', status: 'failed', detail: autoError.message, duration_ms: 0 });
  } else {
    const ids = autoStoreCases.map((c) => c.id);
    const dupIds = ids.length - new Set(ids).size;
    const originKeys = autoStoreCases.map((c) => `${c.origin?.commit}:${c.module}`);
    const dupOrigin = originKeys.length - new Set(originKeys).size;
    const unique = dupIds === 0 && dupOrigin === 0;
    autoCases.push({
      id: 'LT-AUTO-01', module: 'auto', name: '按 git 提交记录自动增补模块 smoke 用例',
      status: unique ? 'passed' : 'failed',
      detail: `范围 ${autoMeta?.fromLabel || '—'}..${String(autoMeta?.head || '').slice(0, 8)}，处理 ${autoMeta?.commits ?? 0} 个提交，新增 ${autoMeta?.added?.length ?? 0} 条，排除同步 ${autoMeta?.skippedSync?.length ?? 0} 条，累计 ${autoStoreCases.length} 条；重复 id=${dupIds} 重复提交/模块=${dupOrigin}`,
      duration_ms: 0,
    });
    log.ok(`自动用例 ${autoStoreCases.length} 条（新增 ${autoMeta?.added?.length ?? 0}）`);
  }

  const uiCheck = (id) => uiResults.find((r) => r.id === id);
  for (const c of autoStoreCases) {
    const start = Date.now();
    if (c.module === 'shared-ui') {
      if (ui.skipped) {
        autoCases.push({ id: c.id, module: c.module, name: c.title, status: 'skipped', detail: ui.reason, duration_ms: 0 });
        continue;
      }
      const card = uiCheck('LT-UI-CARD');
      const page = uiCheck('LT-UI-PAGE');
      const ok = card?.status === 'passed' && page?.status === 'passed';
      autoCases.push({ id: c.id, module: c.module, name: c.title, status: ok ? 'passed' : 'failed', detail: `布局一致性 ${card?.status}/${page?.status}`, duration_ms: Date.now() - start });
      continue;
    }
    const mod = catalog.modules.find((m) => m.id === c.module);
    if (!mod) {
      autoCases.push({ id: c.id, module: c.module, name: c.title, status: 'skipped', detail: '模块已不在用例目录', duration_ms: 0 });
      continue;
    }
    if (mod.ui_only) {
      if (ui.skipped) {
        autoCases.push({ id: c.id, module: c.module, name: c.title, status: 'skipped', detail: ui.reason, duration_ms: 0 });
        continue;
      }
      const pageOk = ui.pages?.[c.module]?.render;
      autoCases.push({
        id: c.id, module: c.module, name: c.title,
        status: pageOk ? 'passed' : 'failed',
        detail: `UI-only 模块页面渲染=${pageOk}${c.notes?.length ? `；${c.notes.slice(0, 3).join('；')}` : ''}`,
        duration_ms: Date.now() - start,
      });
      continue;
    }
    const apiPath = c.checks?.api || mod.api;
    const scoped = c.checks?.api_scoped ?? mod.api_scoped;
    let apiOk = false;
    let apiDetail = '';
    try {
      const r = await api.get(apiPath, { params: scoped ? { project_id: ctx.pid } : undefined });
      apiOk = r.status === 200 && r.body?.success !== false;
      apiDetail = `API ${apiPath} → ${r.status}`;
    } catch (e) {
      apiDetail = `API ${apiPath} 异常：${e.message}`;
    }
    const pageOk = ui.skipped ? null : ui.pages?.[c.module]?.render;
    const ok = apiOk && pageOk !== false;
    const detail = `${apiDetail}${ui.skipped ? '；UI 未运行' : `；页面渲染=${pageOk}`}${c.notes?.length ? `；${c.notes.slice(0, 3).join('；')}` : ''}`;
    autoCases.push({ id: c.id, module: c.module, name: c.title, status: ok ? 'passed' : 'failed', detail: truncate(detail, 800), duration_ms: Date.now() - start });
  }
  if (!autoStoreCases.length && !args['no-auto-update'] && !autoError) log.skip('暂无自动用例（基线内无映射到模块的功能提交）');

  // 8. 清理 + 验证
  log.step('删除测试数据并验证隔离');
  try {
    cleanup = await cleanupAll(api, ctx, { log: (m) => console.log(m) });
    const reg = await verifyRegistryClean(api, ctx.pid);
    cleanup.registry_ok = reg.ok;
    cleanup.registry_detail = reg.detail;
    cleanup.ok = cleanup.ok && reg.ok;
    if (!reg.ok) log.fail(`项目登记未清理：${reg.detail}`);
  } catch (e) {
    cleanup = { ok: false, error: e.message, lists: {}, dirGone: false, docsTotal: -1, runsTotal: -1 };
    log.fail(`清理失败：${e.message}`);
  } finally {
    try { server?.stop(); } catch { /* ignore */ }
    server = null;
    await sleep(600);
    for (let i = 0; i < 6 && exists(runDir); i++) { rmrf(runDir); await sleep(300); }
    cleanup.run_dir_gone = !exists(runDir);
    cleanup.ok = cleanup.ok && cleanup.run_dir_gone;
    if (!cleanup.run_dir_gone) log.fail(`临时运行目录未删除：${rel(runDir)}`);
  }

  const realDbAfter = realDbSnapshot([REAL_DB]);
  const realChanged = compareRealDb(realDbBefore, realDbAfter);
  const realAiAfter = (() => { try { const s = fs.statSync(REAL_AI_CONFIG); return { mtimeMs: s.mtimeMs, size: s.size }; } catch { return null; } })();
  const realAiChanged = JSON.stringify(realAiSnapshot) !== JSON.stringify(realAiAfter);
  const realDbNote = realChanged.length
    ? `真实库文件发生变化：${realChanged.join('、')}（可能有其他会话写入；本套件只写隔离临时库，未写该库）`
    : '真实库文件未变化（隔离临时库零写入）';
  const realAiNote = realAiChanged ? '真实 server/config/ai-config.json 发生变化（请检查是否有其他进程写入）' : '真实 server/config/ai-config.json 未变化';

  // 9. 报告
  const cleanupCase = {
    id: 'LT-CLEAN-01', module: 'cleanup', name: '删除全部测试实体、项目登记与临时目录，验证 0 残留',
    status: cleanup?.ok ? 'passed' : 'failed',
    detail: cleanup?.ok
      ? `plans/bugs/scripts/requirements/links 残留 ${JSON.stringify(cleanup.lists)}；文档 ${cleanup.docsTotal}、测试记录 ${cleanup.runsTotal} 随临时项目库删除；目录已删除=${cleanup.dirGone}；登记已移除=${cleanup.registry_ok}`
      : `清理未通过：${JSON.stringify(cleanup)}`,
    duration_ms: 0,
  };

  const allResults = [...functional, ...uiResults, ...autoCases, cleanupCase];
  const totals = {
    total: allResults.length,
    passed: allResults.filter((r) => r.status === 'passed').length,
    failed: allResults.filter((r) => r.status === 'failed').length,
    skipped: allResults.filter((r) => r.status === 'skipped').length,
  };
  const failures = allResults.filter((r) => r.status === 'failed');
  const moduleSummary = [];
  for (const mod of catalog.modules) {
    const rows = mod.ui_only ? uiResults.filter((r) => r.module === mod.id) : functional.filter((r) => r.module === mod.id);
    moduleSummary.push({
      id: mod.id, name: mod.name, total: rows.length,
      passed: rows.filter((r) => r.status === 'passed').length,
      failed: rows.filter((r) => r.status === 'failed').length,
      skipped: rows.filter((r) => r.status === 'skipped').length,
    });
  }
  moduleSummary.push({
    id: 'shared-ui', name: '交互与布局', total: uiResults.length,
    passed: uiResults.filter((r) => r.status === 'passed').length,
    failed: uiResults.filter((r) => r.status === 'failed').length,
    skipped: uiResults.filter((r) => r.status === 'skipped').length,
  });
  moduleSummary.push({
    id: 'auto', name: '提交驱动用例', total: autoCases.length,
    passed: autoCases.filter((r) => r.status === 'passed').length,
    failed: autoCases.filter((r) => r.status === 'failed').length,
    skipped: autoCases.filter((r) => r.status === 'skipped').length,
  });
  moduleSummary.push({ id: 'cleanup', name: '数据清理', total: 1, passed: cleanupCase.status === 'passed' ? 1 : 0, failed: cleanupCase.status === 'failed' ? 1 : 0, skipped: 0 });

  const uiSkippedBlocking = ui.skipped && !args['allow-ui-skip'];
  const verdict = failures.length ? 'FAIL' : (uiSkippedBlocking ? 'INCOMPLETE' : 'PASS');
  if (ui.skipped) limitations.push(`UI 未运行：${ui.reason}${args['allow-ui-skip'] ? '（--allow-ui-skip）' : ''}`);
  if (only) limitations.push(`--only 只跑功能模块：${[...only].join(', ')}；布局检查仍覆盖全部模块`);
  for (const mod of catalog.modules) {
    if (mod.layout_note) limitations.push(`${mod.name}：${mod.layout_note}`);
  }

  const report = {
    version: 1,
    started_at: startedAt.toISOString(),
    finished_at: new Date().toISOString(),
    duration_ms: Date.now() - startedAt.getTime(),
    duration_text: fmtDuration(Date.now() - startedAt.getTime()),
    commit: autoMeta?.head || null,
    verdict,
    totals,
    module_summary: moduleSummary,
    functional,
    ui: uiResults,
    ui_skipped: ui.skipped,
    ui_skip_reason: ui.skipped ? ui.reason : '',
    ui_metrics: Object.fromEntries(Object.entries(ui.pages || {}).filter(([, v]) => v.metrics).map(([k, v]) => [k, v.metrics])),
    auto: autoMeta ? {
      commits: autoMeta.commits, fromLabel: autoMeta.fromLabel, added: autoMeta.added, skippedSync: autoMeta.skippedSync,
      noCaseCount: autoMeta.noCase?.length || 0, total: autoMeta.total, fallbackNote: autoMeta.fallbackNote,
    } : null,
    auto_error: autoError ? autoError.message : null,
    autoCases,
    cleanup,
    sync_excluded: catalog.excluded?.sync?.reason || '按需求排除',
    real_db_note: `${realDbNote}；${realAiNote}`,
    failures,
    limitations,
    environment: {
      'Node': process.version,
      '平台': process.platform,
      'API 端口': apiPort,
      '预览端口': preview ? preview.base : (ui.skipped ? '未启动' : '已关闭'),
      'UI 检查': ui.skipped ? `跳过（${ui.reason}）` : '已执行（1440/1280）',
      '前端 dist': dist.exists ? (dist.stale ? `存在但可能过期（${dist.reason}）` : '存在且新于源码') : '缺失',
      '临时项目': rel(projectPath),
      '自动用例存储': rel(AUTO_FILE),
    },
  };

  log.info(`\n临时目录已清理：${cleanup.run_dir_gone ? '是' : '否'}；真实库：${realChanged.length ? '有变化（仅告警）' : '未变化'}`);
  finish(report, verdict === 'PASS' ? 0 : verdict === 'FAIL' ? 1 : 2);
};

main().catch(async (e) => {
  fatal = e;
  console.error(`\n[FATAL] ${e?.stack || e}`);
  // 尽力清理半成品：删除项目登记与临时目录
  try {
    if (seedState.pid && server) {
      const api = createClient(server.apiBase, { timeout: 5000 });
      await api.del(`/projects/${seedState.pid}`).catch(() => {});
    }
  } catch { /* ignore */ }
  try { server?.stop(); } catch { /* ignore */ }
  try { preview?.stop(); } catch { /* ignore */ }
  for (let i = 0; i < 5 && exists(runDir); i++) { rmrf(runDir); }
  try { if (lock?.ok) lock.release(); } catch { /* ignore */ }

  const results = [...functional, ...autoCases];
  const report = {
    version: 1,
    started_at: startedAt.toISOString(),
    finished_at: new Date().toISOString(),
    duration_ms: Date.now() - startedAt.getTime(),
    duration_text: fmtDuration(Date.now() - startedAt.getTime()),
    commit: autoMeta?.head || null,
    verdict: 'FAIL',
    totals: { total: results.length + 1, passed: 0, failed: 1, skipped: 0 },
    module_summary: [],
    functional,
    ui: [],
    ui_skipped: true,
    ui_skip_reason: '运行中断',
    auto: autoMeta ? { commits: autoMeta.commits, fromLabel: autoMeta.fromLabel, added: autoMeta.added, skippedSync: autoMeta.skippedSync, total: autoMeta.total } : null,
    autoCases,
    cleanup: { ok: !exists(runDir), note: '运行中断后已尽力清理' },
    failures: [{ id: 'FATAL', name: '长测运行中断', detail: truncate(e?.stack || e?.message || String(e), 5000) }],
    limitations: limitations.concat(['运行中断，报告不完整']),
    environment: { 'Node': process.version, '平台': process.platform, '临时目录': rel(runDir) },
  };
  finish(report, 1);
});

process.on('SIGINT', () => {
  log.fail('收到中断信号，正在清理');
  releaseAll();
  process.exit(2);
});
