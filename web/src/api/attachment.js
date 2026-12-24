/**
 * 附件相关 API
 */
import { ajaxBackRaw, ajaxPostBack, ajaxDeleteBack } from '@/utils/request';

/** 获取附件列表（分页） */
export function getAttachmentList(params = {}) {
  return ajaxBackRaw('/attachments', params);
}

/** 上传附件（multipart） */
export function uploadAttachment(formData) {
  return ajaxPostBack('/attachments', formData);
}

/** 删除附件（需传 project_id 定位项目库） */
export function removeAttachment(id, projectId) {
  return ajaxDeleteBack(`/attachments/${encodeURIComponent(id)}`, projectId ? { project_id: projectId } : {});
}
