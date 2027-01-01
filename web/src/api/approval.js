/**
 * MCP 高风险写操作人工确认队列 API
 */
import { ajaxBack, ajaxPostBack } from '@/utils/request';

/**
 * 列出当前项目待确认/已处理的 MCP 操作
 * @returns {Promise<import('./types.js').Approval[]>}
 */
export function getApprovals(params = {}) {
  return ajaxBack('/approvals', params);
}

/**
 * 批准 / 拒绝：{ approved: true|false }
 * @returns {Promise<unknown>}
 */
export function decideApproval(id, approved, projectId) {
  return ajaxPostBack(`/approvals/${encodeURIComponent(id)}/decide`, { approved, project_id: projectId });
}
