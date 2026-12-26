// composition/aiChat.js — 统一 AI 对话框的全局上下文 + 打开触发（详情页/卡片进入对话时带上记录 ID）
import { ref } from 'vue';

// 当前 AI 对话框上下文：recordId/entity 用于注入「当前记录」上下文；projectId 用于项目上下文
export const aiChatContext = ref({ recordId: null, entity: null, projectId: null, title: '' });
// 打开触发：卡片/详情页调用 openAiChat(context) 后，浮动对话框监听到并弹出
export const aiChatOpen = ref(0);

export function setAiContext({ recordId = null, entity = null, projectId = null, title = '' } = {}) {
  aiChatContext.value = { recordId, entity, projectId, title };
}

export function clearAiContext() {
  aiChatContext.value = { recordId: null, entity: null, projectId: null, title: '' };
}

// 从卡片/详情页打开 AI 对话框（带记录上下文）
export function openAiChat({ recordId = null, entity = null, projectId = null, title = '' } = {}) {
  setAiContext({ recordId, entity, projectId, title });
  aiChatOpen.value++;
}
