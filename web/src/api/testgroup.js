/**
 * 测试用例组 / 用例 API
 */
import { ajaxBackRaw, ajaxBack, ajaxPostBack, ajaxPutBack, ajaxDeleteBack } from '@/utils/request';

/**
 * 用例组列表（分页；可按 q 过滤）
 * @returns {Promise<import('./types.js').PageResult<import('./types.js').TestGroup>>}
 */
export function getTestGroupList(params = {}) {
  return ajaxBackRaw('/test-groups', params);
}
/**
 * 用例组详情（含组内用例）
 * @returns {Promise<import('./types.js').TestGroup>}
 */
export function getTestGroup(id, projectId) {
  return ajaxBack(`/test-groups/${encodeURIComponent(id)}`, { project_id: projectId });
}
/**
 * 新建用例组
 * @returns {Promise<import('./types.js').TestGroup>}
 */
export function addTestGroup(data) {
  return ajaxPostBack('/test-groups', data);
}
/**
 * 更新用例组
 * @returns {Promise<import('./types.js').TestGroup>}
 */
export function editTestGroup(id, data) {
  return ajaxPutBack(`/test-groups/${encodeURIComponent(id)}`, data);
}
/**
 * 删除用例组（级联删用例 + 清 plan 引用）
 * @returns {Promise<unknown>}
 */
export function removeTestGroup(id, projectId) {
  return ajaxDeleteBack(`/test-groups/${encodeURIComponent(id)}`, projectId ? { project_id: projectId } : {});
}

/**
 * 用例列表（分页；可按 group_id / q 过滤）
 * @returns {Promise<import('./types.js').PageResult<import('./types.js').TestCaseItem>>}
 */
export function getTestCaseList(params = {}) {
  return ajaxBackRaw('/test-cases', params);
}
/**
 * 用例详情
 * @returns {Promise<import('./types.js').TestCaseItem>}
 */
export function getTestCase(id, projectId) {
  return ajaxBack(`/test-cases/${encodeURIComponent(id)}`, { project_id: projectId });
}
/**
 * 新建用例
 * @returns {Promise<import('./types.js').TestCaseItem>}
 */
export function addTestCase(data) {
  return ajaxPostBack('/test-cases', data);
}
/**
 * 更新用例
 * @returns {Promise<import('./types.js').TestCaseItem>}
 */
export function editTestCase(id, data) {
  return ajaxPutBack(`/test-cases/${encodeURIComponent(id)}`, data);
}
/**
 * 删除用例（清 plan 引用）
 * @returns {Promise<unknown>}
 */
export function removeTestCase(id, projectId) {
  return ajaxDeleteBack(`/test-cases/${encodeURIComponent(id)}`, projectId ? { project_id: projectId } : {});
}
