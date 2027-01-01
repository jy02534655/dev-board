/**
 * 约束管理相关 API（约束管理模块，需求 REQ-CONSMGR-001）
 */
import { ajaxBack, ajaxPostBack, ajaxPutBack } from '@/utils/request';

/**
 * 约束托管块状态总览（权威版本 + 各项目 AGENTS.md 托管块对照，只读）
 * @returns {Promise<import('./types.js').ConstraintsStatus>}
 */
export function getConstraintsStatus() {
  return ajaxBack('/projects/constraints-status');
}

/**
 * 把最新通用约束同步到已登记项目（projectIds 缺省 = 全部适用项目；dryRun 只预览不写入）
 * @returns {Promise<unknown>}
 */
export function syncProjectConstraints({ projectIds = null, dryRun = false } = {}) {
  return ajaxPostBack('/projects/sync-constraints', { project_ids: projectIds, dry_run: dryRun });
}

/**
 * 读取项目自定义约束（独立托管块 dev-board:custom-constraints，REQ-CONSMGR-002）
 * @returns {Promise<{content: string, path?: string, updated_at?: string}>}
 */
export function getCustomConstraints(projectId) {
  return ajaxBack(`/projects/${encodeURIComponent(projectId)}/custom-constraints`);
}

/**
 * 保存项目自定义约束（写入独立托管块，块外内容保留；通用同步不碰本块）
 * @returns {Promise<unknown>}
 */
export function saveCustomConstraints(projectId, content) {
  return ajaxPutBack(`/projects/${encodeURIComponent(projectId)}/custom-constraints`, { content });
}
