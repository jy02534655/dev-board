/**
 * 资料库相关 API（文档 / 验收清单 / 需求台账）
 */
import { ajaxBackRaw, ajaxBack, ajaxPostBack, ajaxPutBack, ajaxDeleteBack } from '@/utils/request';

/** @returns {Promise<import('./types.js').PageResult<import('./types.js').Doc>>} */
export function getDocList(params = {}) {
  return ajaxBackRaw('/docs', params);
}
/** @returns {Promise<import('./types.js').Doc>} */
export function getDoc(id, projectId) {
  return ajaxBack(`/docs/${encodeURIComponent(id)}`, { project_id: projectId });
}
/** @returns {Promise<string[]>} */
export function getDocCategories(projectId) {
  return ajaxBack('/docs/categories', { project_id: projectId });
}

/** @returns {Promise<import('./types.js').PageResult<import('./types.js').Acceptance>>} */
export function getAcceptanceList(params = {}) {
  return ajaxBackRaw('/acceptance', params);
}
/** @returns {Promise<import('./types.js').Acceptance>} */
export function getAcceptance(key, projectId) {
  return ajaxBack(`/acceptance/${encodeURIComponent(key)}`, { project_id: projectId });
}
/** @returns {Promise<Array<Record<string, unknown>>>} */
export function getAcceptanceSeries(projectId) {
  return ajaxBack('/acceptance/series', { project_id: projectId });
}

/** @returns {Promise<import('./types.js').PageResult<import('./types.js').Requirement>>} */
export function getRequirementList(params = {}) {
  return ajaxBackRaw('/requirements', params);
}
/** @returns {Promise<import('./types.js').Requirement>} */
export function getRequirement(key, projectId) {
  return ajaxBack(`/requirements/${encodeURIComponent(key)}`, { project_id: projectId });
}

// 写入：服务端回写源 Markdown 并刷新派生表
/** @returns {Promise<import('./types.js').Doc>} */
export function createDoc(data) {
  return ajaxPostBack('/docs', data);
}
/** @returns {Promise<import('./types.js').Doc>} */
export function updateDoc(id, data) {
  return ajaxPutBack(`/docs/${encodeURIComponent(id)}`, data);
}
/**
 * 删除文档（源 Markdown 移入项目 .dev-board/trash 可恢复）
 * @returns {Promise<unknown>}
 */
export function removeDoc(id, projectId) {
  return ajaxDeleteBack(`/docs/${encodeURIComponent(id)}`, projectId ? { project_id: projectId } : {});
}
/** @returns {Promise<import('./types.js').Acceptance>} */
export function createAcceptance(data) {
  return ajaxPostBack('/acceptance', data);
}
/** @returns {Promise<import('./types.js').Acceptance>} */
export function updateAcceptance(key, data) {
  return ajaxPutBack(`/acceptance/${encodeURIComponent(key)}`, data);
}
/**
 * 删除验收条目（回写 docs/验收清单.md 并同步派生表）
 * @returns {Promise<unknown>}
 */
export function removeAcceptance(key, projectId) {
  return ajaxDeleteBack(`/acceptance/${encodeURIComponent(key)}`, projectId ? { project_id: projectId } : {});
}
/** @returns {Promise<import('./types.js').Requirement>} */
export function createRequirement(data) {
  return ajaxPostBack('/requirements', data);
}
/** @returns {Promise<import('./types.js').Requirement>} */
export function updateRequirement(key, data) {
  return ajaxPutBack(`/requirements/${encodeURIComponent(key)}`, data);
}
/** @returns {Promise<unknown>} */
export function syncLibrary(projectId) {
  return ajaxPostBack('/library/sync', { project_id: projectId });
}

/**
 * 需求人工核验标记
 * @returns {Promise<unknown>}
 */
export function checkRequirement(key, projectId) {
  return ajaxPostBack(`/requirements/${encodeURIComponent(key)}/check`, { project_id: projectId });
}
/**
 * 删除需求
 * @returns {Promise<unknown>}
 */
export function removeRequirement(key, projectId) {
  return ajaxDeleteBack(`/requirements/${encodeURIComponent(key)}`, projectId ? { project_id: projectId } : {});
}
