// batch.js — 批量写接口（计划 / Bug）：一次调用处理多条，逐条独立成败，减少 AI 往返 token
// 语义：items 里带 id → 更新；不带 id → 创建。每条结果按 index 返回，失败项可原样重试。
// 不整批回滚（与 batchArchiveRequirements 一致）：成功的照常生效，失败项带字段级 errors。
import * as m from './managers.js';
import { linkPlanRequirements } from './closure.js';

const MAX_BATCH_ITEMS = 100;

function checkItems(projectId, items) {
  if (!projectId) return [{ field: 'project_id', message: 'project_id 必填' }];
  if (!Array.isArray(items) || !items.length) return [{ field: 'items', message: 'items 必须是非空数组' }];
  if (items.length > MAX_BATCH_ITEMS) return [{ field: 'items', message: `单次最多 ${MAX_BATCH_ITEMS} 条（收到 ${items.length} 条）` }];
  return null;
}

function summarize(total, results) {
  const created = results.filter((r) => r.ok && r.action === 'created').length;
  const updated = results.filter((r) => r.ok && r.action === 'updated').length;
  const failed = total - created - updated;
  return { total, created, updated, failed, results };
}

// 批量保存计划：item 字段同 create_plan / update_plan；带 id 更新，不带 id 创建
// 创建时 requirement_ids 会走 linkPlanRequirements 写回需求台账（与单条创建路由同一口径）
export async function batchSavePlans({ projectId, items = [] } = {}) {
  const err = checkItems(projectId, items);
  if (err) return { errors: err };
  const results = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = { ...(items[i] || {}), project_id: projectId };
    const isUpdate = !!item.id;
    try {
      if (isUpdate) {
        let r = m.updatePlan(item.id, item);
        if (!r.errors && Array.isArray(item.requirement_ids)) {
          const linked = await linkPlanRequirements({ planId: item.id, requirementIds: item.requirement_ids, projectId });
          if (linked.errors) r = { errors: linked.errors };
        }
        if (r.errors) { results.push({ index: i, ok: false, id: item.id, action: 'update', errors: r.errors }); continue; }
        results.push({ index: i, ok: true, id: item.id, action: 'updated' });
      } else {
        let r = m.createPlan(item);
        if (!r.errors && Array.isArray(item.requirement_ids) && item.requirement_ids.length) {
          const linked = await linkPlanRequirements({ planId: r.data.id, requirementIds: item.requirement_ids, projectId });
          if (linked.errors) { m.deletePlan(r.data.id, projectId); r = { errors: linked.errors }; }
        }
        if (r.errors) { results.push({ index: i, ok: false, action: 'create', errors: r.errors }); continue; }
        results.push({ index: i, ok: true, id: r.data.id, action: 'created' });
      }
    } catch (e) {
      results.push({ index: i, ok: false, id: item.id || null, action: isUpdate ? 'update' : 'create', errors: [{ field: 'server', message: String(e?.message || e) }] });
    }
  }
  return { data: summarize(items.length, results) };
}

// 批量保存 Bug：item 字段同 create_bug / update_bug；带 id 更新，不带 id 创建
export function batchSaveBugs({ projectId, items = [] } = {}) {
  const err = checkItems(projectId, items);
  if (err) return { errors: err };
  const results = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = { ...(items[i] || {}), project_id: projectId };
    const isUpdate = !!item.id;
    try {
      const r = isUpdate ? m.updateBug(item.id, item) : m.createBug(item);
      if (r.errors) { results.push({ index: i, ok: false, id: item.id || null, action: isUpdate ? 'update' : 'create', errors: r.errors }); continue; }
      results.push({ index: i, ok: true, id: r.data.id, action: isUpdate ? 'updated' : 'created' });
    } catch (e) {
      results.push({ index: i, ok: false, id: item.id || null, action: isUpdate ? 'update' : 'create', errors: [{ field: 'server', message: String(e?.message || e) }] });
    }
  }
  return { data: summarize(items.length, results) };
}
