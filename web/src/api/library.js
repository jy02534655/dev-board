/**
 * 资料库相关 API（文档 / 验收清单 / 需求台账）
 */
import { ajaxBackRaw, ajaxBack } from '@/utils/request';

export function getDocList(params = {}) {
  return ajaxBackRaw('/docs', params);
}
export function getDoc(id, projectId) {
  return ajaxBack(`/docs/${encodeURIComponent(id)}`, { project_id: projectId });
}
export function getDocCategories(projectId) {
  return ajaxBack('/docs/categories', { project_id: projectId });
}

export function getAcceptanceList(params = {}) {
  return ajaxBackRaw('/acceptance', params);
}
export function getAcceptance(key, projectId) {
  return ajaxBack(`/acceptance/${encodeURIComponent(key)}`, { project_id: projectId });
}
export function getAcceptanceSeries(projectId) {
  return ajaxBack('/acceptance/series', { project_id: projectId });
}

export function getRequirementList(params = {}) {
  return ajaxBackRaw('/requirements', params);
}
export function getRequirement(key, projectId) {
  return ajaxBack(`/requirements/${encodeURIComponent(key)}`, { project_id: projectId });
}
