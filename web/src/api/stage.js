/**
 * 项目阶段 API
 */
import { ajaxBackRaw, ajaxBack, ajaxPostBack, ajaxPutBack, ajaxDeleteBack } from '@/utils/request';

/**
 * 阶段列表（分页；可按 q 过滤）
 * @returns {Promise<import('./types.js').PageResult<import('./types.js').Stage>>}
 */
export function getStageList(params = {}) {
  return ajaxBackRaw('/stages', params);
}

/**
 * 阶段详情（含阶段内计划）
 * @returns {Promise<import('./types.js').Stage>}
 */
export function getStage(id, projectId) {
  return ajaxBack(`/stages/${encodeURIComponent(id)}`, { project_id: projectId });
}

/**
 * 新建阶段
 * @returns {Promise<import('./types.js').Stage>}
 */
export function addStage(data) {
  return ajaxPostBack('/stages', data);
}

/**
 * 更新阶段
 * @returns {Promise<import('./types.js').Stage>}
 */
export function editStage(id, data) {
  return ajaxPutBack(`/stages/${encodeURIComponent(id)}`, data);
}

/**
 * 删除阶段（解除计划引用）
 * @returns {Promise<unknown>}
 */
export function removeStage(id, projectId) {
  return ajaxDeleteBack(`/stages/${encodeURIComponent(id)}`, projectId ? { project_id: projectId } : {});
}

/**
 * 项目总体进度报表（按阶段汇总计划完成度 + 总体）
 * @returns {Promise<Record<string, unknown>>}
 */
export function getProgressReport(projectId) {
  return ajaxBack('/stages/progress', { project_id: projectId });
}

/**
 * 进度报告导出（Markdown 文本）
 * @returns {Promise<unknown>}
 */
export function exportProgressReport(projectId) {
  return ajaxBack('/stages/progress/report', { project_id: projectId });
}