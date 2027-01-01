/**
 * 计划管理相关 API
 */
import { ajaxBack, ajaxBackRaw, ajaxPostBack, ajaxPutBack, ajaxDeleteBack } from '@/utils/request';

/**
 * 获取计划列表（分页；不传 page/limit 返回全部）
 * @returns {Promise<import('./types.js').PageResult<import('./types.js').Plan>>}
 */
export function getPlanList(params = {}) {
  return ajaxBackRaw('/plans', params);
}

/**
 * 获取单个计划
 * @returns {Promise<import('./types.js').Plan>}
 */
export function getPlan(id, projectId) {
  return ajaxBack(`/plans/${encodeURIComponent(id)}`, { project_id: projectId });
}

/**
 * 获取计划分类清单（供筛选下拉）
 * @returns {Promise<string[]>}
 */
export function getPlanCategories(projectId) {
  return ajaxBack('/plans/categories', { project_id: projectId });
}

/**
 * 获取计划按状态统计（供状态 tab 计数）
 * @returns {Promise<import('./types.js').StatusCounts>}
 */
export function getPlanStatusCounts(params = {}) {
  return ajaxBack('/plans/status-counts', params);
}

/**
 * 新增计划
 * @returns {Promise<import('./types.js').Plan>}
 */
export function addPlan(data) {
  return ajaxPostBack('/plans', data);
}

/**
 * 更新计划
 * @returns {Promise<import('./types.js').Plan>}
 */
export function editPlan(data) {
  return ajaxPutBack(`/plans/${encodeURIComponent(data.id)}`, data);
}

/**
 * 删除计划（需传 project_id 定位项目库）
 * @returns {Promise<unknown>}
 */
export function removePlan(id, projectId) {
  return ajaxDeleteBack(`/plans/${encodeURIComponent(id)}`, projectId ? { project_id: projectId } : {});
}

/**
 * 设置计划关联的需求（整体替换；服务端回写需求台账）
 * @returns {Promise<unknown>}
 */
export function setPlanRequirements(id, requirementIds, projectId) {
  return ajaxPutBack(`/plans/${encodeURIComponent(id)}/requirements`, {
    project_id: projectId,
    requirement_ids: requirementIds || [],
  });
}

/**
 * 记录计划级人工验证（写 kind=manual 的测试记录）
 * @returns {Promise<unknown>}
 */
export function verifyPlan(id, data) {
  return ajaxPostBack(`/plans/${encodeURIComponent(id)}/verify`, data);
}
