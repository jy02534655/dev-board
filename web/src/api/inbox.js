/**
 * 收件箱 API（插件化架构 B：对话产生的待处理消息）
 */
import { ajaxBack, ajaxPostBack } from '@/utils/request';

/** 列出收件箱消息 { project, status } */
export function getInbox(projectId, status = 'pending') {
  return ajaxBack('/inbox', { project: projectId, status });
}

/** 创建收件箱消息 { project_id, entity, entity_id, title, content } */
export function createInbox(payload) {
  return ajaxPostBack('/inbox', payload);
}
