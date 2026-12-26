// tests/longterm/lib/autocases.mjs — 按 git 提交记录自动增补 smoke 用例（去重、排除云端同步）
// 设计：人工用例在 cases/catalog.json；自动用例只增不改，落在 .state/auto_cases.json。
// 同一提交 + 同一模块只生成一条；已存在的 auto 用例即使被人工禁用也不会被重新启用。
import fs from 'node:fs';
import { readJson, writeJson, appendText, nowIso } from './util.mjs';
import { headSha, resolveCommit, isAncestor, logRange, filesOf, addedRouteLines, mapCommitToModules } from './git.mjs';

const MAX_CASES = 400;

function initialBaseline() {
  return 'HEAD~12';
}

export async function syncAutoCases({
  catalog,
  statePath,
  autoPath,
  changelogPath,
  since = null,
  baseline = null,
  log = console.log,
}) {
  const state = readJson(statePath, { version: 1, last_commit: null });
  const store = readJson(autoPath, { version: 1, head: null, generated_at: null, cases: [] });
  // 清理模块已从用例目录移除的存量自动用例（如 ai-config 随 AI 功能移除而失效），避免残留条目长期占用
  const knownModules = new Set(catalog.modules.map((m) => m.id));
  knownModules.add('shared-ui');
  const stale = store.cases.filter((c) => !knownModules.has(c.module));
  if (stale.length) {
    store.cases = store.cases.filter((c) => knownModules.has(c.module));
    log(`  [auto] 清理已移除模块的存量用例 ${stale.length} 条：${stale.map((c) => c.module).filter((m, i, a) => a.indexOf(m) === i).join('、')}`);
  }
  const head = await headSha();

  let from = since || state.last_commit || null;
  let fromLabel = from || '(无基线)';
  let fallbackNote = '';
  if (from) {
    const full = await resolveCommit(from);
    if (!full) {
      fallbackNote = `基线 ${from} 不存在，回退到 ${baseline || initialBaseline()}`;
      from = null;
    } else if (!(await isAncestor(full, head))) {
      fallbackNote = `基线 ${from.slice(0, 8)} 不是 HEAD 祖先（可能 rebase），回退到 ${baseline || initialBaseline()}`;
      from = null;
    } else {
      from = full;
      fromLabel = full.slice(0, 8);
    }
  }
  if (!from) {
    from = await resolveCommit(baseline || initialBaseline());
    fromLabel = from ? from.slice(0, 8) : '(根提交)';
  }

  const commits = (await logRange(from, head)).reverse();
  const existing = new Set(store.cases.map((c) => `${c.origin?.commit || ''}:${c.module}`));
  const moduleIds = new Set(catalog.modules.map((m) => m.id));
  const moduleById = new Map(catalog.modules.map((m) => [m.id, m]));
  const added = [];
  const skippedSync = [];
  const noCase = [];
  const unknown = [];

  for (const commit of commits) {
    let files = [];
    try { files = await filesOf(commit.hash); } catch { files = []; }
    const mapped = mapCommitToModules(commit, files);
    if (!mapped.caseWorthy) {
      noCase.push({ short: commit.short, subject: commit.subject, reason: `type=${mapped.parsed.type}` });
      continue;
    }
    if (mapped.excluded.includes('sync')) {
      skippedSync.push({ short: commit.short, subject: commit.subject });
      // 同步提交若同时改了其它模块，其它模块仍照常生成
    }
    if (!mapped.modules.length) {
      if (!mapped.excluded.length) noCase.push({ short: commit.short, subject: commit.subject, reason: '未映射到模块' });
      continue;
    }
    let routes = [];
    try { routes = await addedRouteLines(commit.hash); } catch { routes = []; }

    for (const moduleId of mapped.modules) {
      const isShared = moduleId === 'shared-ui';
      if (!isShared && !moduleIds.has(moduleId)) { unknown.push({ short: commit.short, module: moduleId }); continue; }
      const key = `${commit.hash}:${moduleId}`;
      if (existing.has(key)) continue;
      existing.add(key);
      const def = moduleById.get(moduleId);
      const id = `auto-${moduleId}-${commit.short}`;
      const notes = [...new Set([
        ...files.filter((f) => f.startsWith('web/') || f.startsWith('server/')).slice(0, 8),
        ...routes.map((r) => `新增/改动接口：${r}`),
      ])];
      const uiOnly = Boolean(def?.ui_only);
      const item = {
        id,
        module: moduleId,
        kind: isShared ? 'layout' : (uiOnly ? 'ui' : 'smoke'),
        title: `${commit.short} ${commit.subject}`,
        origin: {
          commit: commit.hash,
          short: commit.short,
          date: commit.date,
          type: mapped.parsed.type,
          scope: mapped.parsed.scope,
          subject: commit.subject,
        },
        checks: isShared
          ? { layout: 'shared-ui' }
          : uiOnly
            ? { ui_only: true, ui: def?.route ? { route: def.route, card: def.card || '' } : null }
            : {
              api: def?.api || null,
              api_scoped: def?.api_scoped !== false,
              ui: def?.route ? { route: def.route, card: def.card || '' } : null,
            },
        notes,
        reasons: mapped.reasons.filter((r) => r.startsWith(`${moduleId}←`)),
        enabled: true,
        created_at: nowIso(),
      };
      store.cases.push(item);
      added.push(item);
    }
  }

  let pruned = 0;
  if (store.cases.length > MAX_CASES) {
    store.cases.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    pruned = store.cases.length - MAX_CASES;
    store.cases = store.cases.slice(pruned);
  }

  store.version = 1;
  store.head = head;
  store.generated_at = nowIso();
  writeJson(autoPath, store);
  writeJson(statePath, {
    ...state,
    version: 1,
    last_commit: head,
    last_processed_at: nowIso(),
    last_baseline: from,
  });

  const lines = [];
  lines.push(`\n## ${nowIso()}  ${fromLabel}..${head.slice(0, 8)}（${commits.length} 个提交）`);
  if (fallbackNote) lines.push(`- 基线回退：${fallbackNote}`);
  lines.push(`- 新增自动用例：${added.length ? added.map((c) => `${c.id}（${c.module}）`).join('、') : '无'}`);
  if (skippedSync.length) lines.push(`- 排除云端同步：${skippedSync.map((c) => `${c.short} ${c.subject}`).join('；')}`);
  if (noCase.length) lines.push(`- 不生成用例：${noCase.slice(0, 12).map((c) => `${c.short}（${c.reason}）`).join('；')}${noCase.length > 12 ? ` 等 ${noCase.length} 条` : ''}`);
  if (unknown.length) lines.push(`- 未知模块（已跳过）：${unknown.map((c) => `${c.short}:${c.module}`).join('、')}`);
  if (pruned) lines.push(`- 超出上限 ${MAX_CASES}，淘汰最旧 ${pruned} 条`);
  appendText(changelogPath, `${lines.join('\n')}\n`);

  log(`  [auto] 提交范围 ${fromLabel}..${head.slice(0, 8)}：${commits.length} 个提交，新增 ${added.length} 条用例`
    + `${skippedSync.length ? `，排除同步 ${skippedSync.length} 条` : ''}${pruned ? `，淘汰 ${pruned} 条` : ''}`);
  if (fallbackNote) log(`  [auto] ${fallbackNote}`);

  return {
    head,
    from,
    fromLabel,
    commits: commits.length,
    added,
    skippedSync,
    noCase,
    unknown,
    pruned,
    total: store.cases.length,
    fallbackNote,
    store,
  };
}

export function loadAutoCases(autoPath) {
  const store = readJson(autoPath, { version: 1, cases: [] });
  return Array.isArray(store.cases) ? store.cases : [];
}

export function autoSummary(autoCases) {
  const enabled = autoCases.filter((c) => c.enabled !== false);
  const byModule = {};
  for (const c of enabled) byModule[c.module] = (byModule[c.module] || 0) + 1;
  return { total: autoCases.length, enabled: enabled.length, byModule };
}

export function ensureAutoFiles(autoPath, changelogPath) {
  if (!fs.existsSync(autoPath)) writeJson(autoPath, { version: 1, head: null, generated_at: null, cases: [] });
  if (!fs.existsSync(changelogPath)) appendText(changelogPath, '# 长测自动用例变更记录\n\n> 每次运行按 git 提交记录增补；同一提交+模块只生成一次。\n');
}
