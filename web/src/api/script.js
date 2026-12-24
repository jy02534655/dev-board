/**
 * 测试脚本相关 API
 */
import { ajaxBackRaw, ajaxPostBack, ajaxPutBack, ajaxDeleteBack, ajaxPostBack as post } from '@/utils/request';

/** 获取脚本列表（分页） */
export function getScriptList(params = {}) {
  return ajaxBackRaw('/scripts', params);
}

/** 新增脚本 */
export function addScript(data) {
  return ajaxPostBack('/scripts', data);
}

/** 更新脚本 */
export function editScript(data) {
  return ajaxPutBack(`/scripts/${encodeURIComponent(data.id)}`, data);
}

/** 删除脚本（需传 project_id 定位项目库） */
export function removeScript(id, projectId) {
  return ajaxDeleteBack(`/scripts/${encodeURIComponent(id)}`, projectId ? { project_id: projectId } : {});
}

/** 一键执行脚本（异步 spawn，返回测试记录；body 可传临时 params / bug_id / plan_id） */
export function runScript(scriptId, body) {
  return post(`/test-runs/run/${encodeURIComponent(scriptId)}`, body || {});
}
