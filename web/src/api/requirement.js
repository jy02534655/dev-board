/**
 * 需求台账 API（独立一级入口；数据仍来自项目 docs/需求台账.md 的派生表）
 */
import { ajaxBackRaw, ajaxBack, ajaxPostBack, ajaxPutBack, ajaxDeleteBack } from '@/utils/request';

/** @returns {Promise<import('./types.js').PageResult<import('./types.js').Requirement>>} */
export function getRequirementList(params = {}) {
  return ajaxBackRaw('/requirements', params);
}
/** @returns {Promise<import('./types.js').RequirementSummary>} */
export function getRequirementSummary(projectId) {
  return ajaxBack('/requirements/summary', { project_id: projectId });
}
/** @returns {Promise<unknown>} */
export function batchArchiveRequirements(keys, archived, projectId) {
  return ajaxPostBack('/requirements/batch-archive', {
    project_id: projectId, keys, archived: !!archived,
  });
}
/** @returns {Promise<unknown>} */
export function cleanupRequirementLinks(projectId) {
  return ajaxPostBack('/requirements/cleanup-links', { project_id: projectId });
}
/** @returns {Promise<import('./types.js').Requirement>} */
export function getRequirement(key, projectId) {
  return ajaxBack(`/requirements/${encodeURIComponent(key)}`, { project_id: projectId });
}
// 变更留痕：GET /api/requirements/:key/changes
/** @returns {Promise<import('./types.js').ChangeLog[]>} */
export function getRequirementChanges(key, projectId) {
  return ajaxBack(`/requirements/${encodeURIComponent(key)}/changes`, { project_id: projectId });
}
/** @returns {Promise<import('./types.js').Requirement>} */
export function addRequirement(data) {
  return ajaxPostBack('/requirements', data);
}
/** @returns {Promise<import('./types.js').Requirement>} */
export function editRequirement(key, data) {
  return ajaxPutBack(`/requirements/${encodeURIComponent(key)}`, data);
}
/** @returns {Promise<unknown>} */
export function archiveRequirement(key, archived, projectId) {
  const q = projectId ? `?project_id=${encodeURIComponent(projectId)}` : '';
  return ajaxPostBack(`/requirements/${encodeURIComponent(key)}/archive${q}`, { archived });
}
/** @returns {Promise<unknown>} */
export function checkRequirement(key, projectId) {
  const q = projectId ? `?project_id=${encodeURIComponent(projectId)}` : '';
  return ajaxPostBack(`/requirements/${encodeURIComponent(key)}/check${q}`, {});
}
/** @returns {Promise<unknown>} */
export function removeRequirement(key, projectId) {
  return ajaxDeleteBack(`/requirements/${encodeURIComponent(key)}`, { project_id: projectId });
}
