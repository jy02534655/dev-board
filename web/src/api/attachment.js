/**
 * 附件相关 API
 */
import { ajaxBackRaw, ajaxPostBack, ajaxDeleteBack } from '@/utils/request';

/**
 * 获取附件列表（分页）
 * @returns {Promise<import('./types.js').PageResult<import('./types.js').Attachment>>}
 */
export function getAttachmentList(params = {}) {
  return ajaxBackRaw('/attachments', params);
}

/**
 * 上传附件（multipart）
 * @returns {Promise<import('./types.js').Attachment>}
 */
export function uploadAttachment(formData) {
  return ajaxPostBack('/attachments', formData);
}

/**
 * 删除附件（需传 project_id 定位项目库）
 * @returns {Promise<unknown>}
 */
export function removeAttachment(id, projectId) {
  return ajaxDeleteBack(`/attachments/${encodeURIComponent(id)}`, projectId ? { project_id: projectId } : {});
}
