/**
 * 分类管理相关 API
 * 分类是 free text 散落在 plan.category / bug.type / doc.category 三列；
 * 管理模块提供「列出 / 重命名 / 删除」三个批量操作。
 */
import { ajaxBack, ajaxPutBack, ajaxDeleteBack } from '@/utils/request';

/**
 * 列出当前项目三组分类（计划 / Bug / 文档）+ 引用计数
 * @returns {Promise<import('./types.js').CategoryGroup[]>}
 */
export function getCategoryGroups(projectId) {
  return ajaxBack('/categories', { project_id: projectId });
}

/**
 * 重命名分类（批量更新该分类下所有实体）
 * @returns {Promise<unknown>}
 */
export function renameCategory(data) {
  return ajaxPutBack('/categories/rename', data);
}

/**
 * 删除分类（清空该分类下所有实体的分类字段）
 * @returns {Promise<unknown>}
 */
export function deleteCategory(projectId, entity, name) {
  return ajaxDeleteBack('/categories', { project_id: projectId, entity, name });
}
