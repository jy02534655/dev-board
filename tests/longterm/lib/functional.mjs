// tests/longterm/lib/functional.mjs — 模块功能用例调度（实现按用例 id 注册，缺实现直接失败）
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { log as defaultLog, truncate } from './util.mjs';

export async function loadImpls(catalog, implDir) {
  const impls = {};
  const missingFiles = [];
  for (const mod of catalog.modules) {
    if (mod.ui_only) continue;
    const file = path.join(implDir, `${mod.id}.mjs`);
    try {
      impls[mod.id] = await import(pathToFileURL(file).href);
    } catch (e) {
      if (e?.code === 'ERR_MODULE_NOT_FOUND') missingFiles.push(`${mod.id}.mjs`);
      else throw new Error(`加载 ${mod.id} 用例实现失败：${e.message}`);
    }
  }
  return { impls, missingFiles };
}

export function validateCatalog(catalog, impls, missingFiles = []) {
  const errors = [];
  const seen = new Set();
  const all = [...catalog.modules, catalog.shared, catalog.hygiene, catalog.auto].filter(Boolean);
  for (const mod of all) {
    for (const c of mod.cases || []) {
      if (seen.has(c.id)) errors.push(`用例 id 重复：${c.id}`);
      seen.add(c.id);
    }
  }
  for (const mod of catalog.modules) {
    if (mod.ui_only) continue;
    if (!impls[mod.id]) {
      errors.push(`模块 ${mod.id} 缺少实现文件 impl/${mod.id}.mjs`);
      continue;
    }
    for (const c of mod.cases || []) {
      if (c.enabled === false) continue;
      if (typeof impls[mod.id].cases?.[c.id] !== 'function') {
        errors.push(`用例 ${c.id}（${mod.id}）缺少实现：impl/${mod.id}.mjs 未导出 cases['${c.id}']`);
      }
    }
  }
  for (const file of missingFiles) errors.push(`缺少实现文件：impl/${file}`);
  return errors;
}

function makeCaseCtx(base, caseDef, log) {
  const details = [];
  return {
    ...base,
    caseDef,
    details,
    note(msg) { details.push(String(msg)); },
    check(cond, msg, detail) {
      if (!cond) {
        const extra = detail === undefined ? '' : `：${typeof detail === 'string' ? detail : JSON.stringify(detail)}`;
        throw new Error(`${msg}${extra}`);
      }
      details.push(`PASS ${msg}`);
    },
    fail(msg, detail) {
      const extra = detail === undefined ? '' : `：${typeof detail === 'string' ? detail : JSON.stringify(detail)}`;
      throw new Error(`${msg}${extra}`);
    },
  };
}

export async function runFunctionalCases({ catalog, impls, ctx, only, log = defaultLog }) {
  const results = [];
  for (const mod of catalog.modules) {
    if (only && only.size && !only.has(mod.id)) continue;
    if (mod.ui_only) {
      log.step(`模块功能：${mod.name}（${mod.id}）— UI-only，由布局/交互检查覆盖`);
      continue;
    }
    const impl = impls[mod.id];
    log.step(`模块功能：${mod.name}（${mod.id}）`);
    for (const caseDef of mod.cases || []) {
      if (caseDef.enabled === false) {
        log.skip(`${caseDef.id} ${caseDef.name}（目录中已禁用）`);
        results.push({ id: caseDef.id, module: mod.id, name: caseDef.name, status: 'skipped', detail: '用例目录 enabled=false', duration_ms: 0 });
        continue;
      }
      const fn = impl?.cases?.[caseDef.id];
      if (typeof fn !== 'function') {
        const detail = `缺少实现 impl/${mod.id}.mjs → cases['${caseDef.id}']`;
        log.fail(`${caseDef.id} ${caseDef.name}：${detail}`);
        results.push({ id: caseDef.id, module: mod.id, name: caseDef.name, status: 'failed', detail, duration_ms: 0 });
        continue;
      }
      const caseCtx = makeCaseCtx(ctx, caseDef, log);
      const start = Date.now();
      try {
        await fn(caseCtx);
        const duration = Date.now() - start;
        log.ok(`${caseDef.id} ${caseDef.name}（${duration}ms）`);
        results.push({ id: caseDef.id, module: mod.id, name: caseDef.name, status: 'passed', detail: caseCtx.details.join(' | '), duration_ms: duration });
      } catch (e) {
        const duration = Date.now() - start;
        const detail = truncate(`${e?.message || e}${caseCtx.details.length ? `\n已通过：${caseCtx.details.join(' | ')}` : ''}`, 3000);
        log.fail(`${caseDef.id} ${caseDef.name}：${e?.message || e}`);
        results.push({ id: caseDef.id, module: mod.id, name: caseDef.name, status: 'failed', detail, duration_ms: duration });
      }
    }
  }
  return results;
}
