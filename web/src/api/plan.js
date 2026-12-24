/**
 * 计划管理相关 API
 */
import { ajaxBack, ajaxBackRaw, ajaxPostBack, ajaxPutBack, ajaxDeleteBack } from '@/utils/request';

/** 获取计划列表（分页；不传 page/limit 返回全部） */
export function getPlanList(params = {}) {
  return ajaxBackRaw('/plans', params);
}

/** 获取单个计划 */
export function getPlan(id, projectId) {
  return ajaxBack(`/plans/${encodeURIComponent(id)}`, { project_id: projectId });
}

/** 获取计划分类清单（供筛选下拉） */
export function getPlanCategories(projectId) {
  return ajaxBack('/plans/categories', { project_id: projectId });
}

/** 获取计划按状态统计（供状态 tab 计数） */
export function getPlanStatusCounts(params = {}) {
  return ajaxBack('/plans/status-counts', params);
}

/** 新增计划 */
export function addPlan(data) {
  return ajaxPostBack('/plans', data);
}

/** 更新计划 */
export function editPlan(data) {
  return ajaxPutBack(`/plans/${encodeURIComponent(data.id)}`, data);
}

/** 删除计划（需传 project_id 定位项目库） */
export function removePlan(id, projectId) {
  return ajaxDeleteBack(`/plans/${encodeURIComponent(id)}`, projectId ? { project_id: projectId } : {});
}
