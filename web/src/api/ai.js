/**
 * AI 相关 API（录入 / 意见 / 多模型配置）
 */
import { ajaxBack, ajaxPostBack } from '@/utils/request';

/** AI 是否可用 + 当前模型摘要 */
export function getAiStatus() {
  return ajaxBack('/ai/status');
}

/** 列出模型配置（api_key 已脱敏） */
export function getAiConfig() {
  return ajaxBack('/ai/config');
}

/** 保存模型配置（api_key 传 '***' 表示保留原值） */
export function saveAiConfig(payload) {
  return ajaxPostBack('/ai/config', payload);
}

/** 切换当前模型 */
export function setActiveModel(id) {
  return ajaxPostBack('/ai/config/active', { id });
}

/** AI 提取结构化字段 */
export function extractWithAi(payload) {
  return ajaxPostBack('/ai/extract', payload);
}

/** AI 意见：{ entity, id, project_id, instruction } */
export function getAiOpinion(payload) {
  return ajaxPostBack('/ai/opinion', payload);
}

/** AI 计划草稿：{ project_id, bug_id, instruction } */
export function getAiPlanDraft(payload) {
  return ajaxPostBack('/ai/plan-draft', payload);
}

/** AI 辅助更新草稿：{ entity, id, project_id, instruction } */
export function getAiUpdateDraft(payload) {
  return ajaxPostBack('/ai/update-draft', payload);
}

/** 统一 AI 入口：自由对话 { messages, project_id, history } → { reply } */
export function chatWithAi(payload) {
  return ajaxPostBack('/ai/chat', payload);
}

/** 密钥轮换：{ model_id, new_key } → { rotated, old_key_masked, new_key_masked } */
export function rotateAiKey(payload) {
  return ajaxPostBack('/ai/key/rotate', payload);
}

/** 读取密钥轮换历史（脱敏） */
export function getKeyRotation() {
  return ajaxBack('/ai/key/rotation');
}
