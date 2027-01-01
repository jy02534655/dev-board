/**
 * 保存的筛选视图 API（按项目 + 页面）
 */
import { ajaxBack, ajaxPostBack, ajaxDeleteBack } from '@/utils/request';

/**
 * 视图列表（可按 page 过滤）
 * @returns {Promise<import('./types.js').SavedView[]>}
 */
export function listSavedViews(projectId, page) {
  return ajaxBack('/saved-views', { project_id: projectId, page });
}

/**
 * 新建视图：{ project_id, page, name, query }
 * @returns {Promise<import('./types.js').SavedView>}
 */
export function createSavedView(data) {
  return ajaxPostBack('/saved-views', data);
}

/**
 * 删除视图
 * @returns {Promise<unknown>}
 */
export function deleteSavedView(id, projectId) {
  return ajaxDeleteBack(`/saved-views/${id}`, { project_id: projectId });
}
