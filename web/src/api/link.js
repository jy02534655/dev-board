/**
 * 关联关系相关 API（脚本 ↔ Bug/计划 多对多）
 */
import { ajaxBackRaw, ajaxPostBack, ajaxDeleteBack } from '@/utils/request';

/** 获取关联列表（分页；可按 script_id / source_type / source_id 过滤） */
export function getLinkList(params = {}) {
  return ajaxBackRaw('/links', params);
}

/** 新增关联 */
export function addLink(data) {
  return ajaxPostBack('/links', data);
}

/** 删除关联（需传 project_id 定位项目库） */
export function removeLink(id, projectId) {
  return ajaxDeleteBack(`/links/${encodeURIComponent(id)}`, projectId ? { project_id: projectId } : {});
}
