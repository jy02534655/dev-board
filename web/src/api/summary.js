/**
 * 插件化架构：项目摘要接口
 * GET /api/summary?project= 读取已回填汇总（带未读/已处理状态）
 * POST /api/summary/refresh 重算规则汇总并回填（默认不调 AI）
 * POST /api/summary/read 标记已处理
 */
import { ajaxBackRaw, ajaxPostBack } from '@/utils/request';

export function getSummary(projectId) {
  return ajaxBackRaw('/summary', { project: projectId });
}

export function refreshSummary(projectId) {
  return ajaxPostBack('/summary/refresh', { project_id: projectId });
}

export function markSummaryRead(projectId) {
  return ajaxPostBack('/summary/read', { project_id: projectId });
}
