/**
 * 测试记录相关 API
 */
import { ajaxBack, ajaxBackRaw } from '@/utils/request';

/** 获取测试记录列表（分页） */
export function getTestRunList(params = {}) {
  return ajaxBackRaw('/test-runs', params);
}

/** 获取单条测试记录 */
export function getTestRun(id, projectId) {
  return ajaxBack(`/test-runs/${encodeURIComponent(id)}`, { project_id: projectId });
}
