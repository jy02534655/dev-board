/**
 * Bug 管理相关 API
 */
import { ajaxBack, ajaxBackRaw, ajaxPostBack, ajaxPutBack, ajaxDeleteBack } from '@/utils/request';

/**
 * 获取 Bug 列表（分页；不传 page/limit 返回全部）
 * @returns {Promise<import('./types.js').PageResult<import('./types.js').Bug>>}
 */
export function getBugList(params = {}) {
  return ajaxBackRaw('/bugs', params);
}

/**
 * 获取单个 Bug
 * @returns {Promise<import('./types.js').Bug>}
 */
export function getBug(id, projectId) {
  return ajaxBack(`/bugs/${encodeURIComponent(id)}`, { project_id: projectId });
}

/**
 * 获取 Bug 分类清单（type 去重，供筛选下拉）
 * @returns {Promise<string[]>}
 */
export function getBugCategories(projectId) {
  return ajaxBack('/bugs/categories', { project_id: projectId });
}

/**
 * 获取 Bug 按状态统计（供状态 tab 计数）
 * @returns {Promise<import('./types.js').StatusCounts>}
 */
export function getBugStatusCounts(params = {}) {
  return ajaxBack('/bugs/status-counts', params);
}

/**
 * 新增 Bug
 * @returns {Promise<import('./types.js').Bug>}
 */
export function addBug(data) {
  return ajaxPostBack('/bugs', data);
}

/**
 * 更新 Bug
 * @returns {Promise<import('./types.js').Bug>}
 */
export function editBug(data) {
  return ajaxPutBack(`/bugs/${encodeURIComponent(data.id)}`, data);
}

/**
 * 删除 Bug（需传 project_id 定位项目库）
 * @returns {Promise<unknown>}
 */
export function removeBug(id, projectId) {
  return ajaxDeleteBack(`/bugs/${encodeURIComponent(id)}`, projectId ? { project_id: projectId } : {});
}

/**
 * 归档 / 取消归档
 * @returns {Promise<unknown>}
 */
export function setBugArchived(id, archived, projectId) {
  return ajaxPostBack(`/bugs/${encodeURIComponent(id)}/archive`, { archived: !!archived, project_id: projectId });
}

/**
 * 人工验证（记录 test_run 并更新 Bug 状态）
 * @returns {Promise<unknown>}
 */
export function verifyBug(id, data) {
  return ajaxPostBack(`/bugs/${encodeURIComponent(id)}/verify`, data);
}

/**
 * 人工核验标记
 * @returns {Promise<unknown>}
 */
export function checkBug(id, projectId) {
  return ajaxPostBack(`/bugs/${encodeURIComponent(id)}/check`, { project_id: projectId });
}
