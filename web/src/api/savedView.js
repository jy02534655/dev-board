/**
 * 保存的筛选视图 API（按项目 + 页面）
 */
import { ajaxBack, ajaxPostBack, ajaxDeleteBack } from '@/utils/request';

/** 视图列表（可按 page 过滤） */
export function listSavedViews(projectId, page) {
  return ajaxBack('/saved-views', { project_id: projectId, page });
}

/** 新建视图：{ project_id, page, name, query } */
export function createSavedView(data) {
  return ajaxPostBack('/saved-views', data);
}

/** 删除视图 */
export function deleteSavedView(id, projectId) {
  return ajaxDeleteBack(`/saved-views/${id}`, { project_id: projectId });
}
