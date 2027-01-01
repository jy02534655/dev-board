/**
 * 关系图 API
 */
import { ajaxBack } from '@/utils/request';

/**
 * 关系图数据：节点（需求/计划/Bug/脚本）+ 边
 * @returns {Promise<import('./types.js').RelationGraph>}
 */
export function getRelationGraph(projectId) {
  return ajaxBack('/relations/graph', { project_id: projectId });
}
