/**
 * 项目管理相关 API
 * 列表接口返回 { success, data: list, total }（供数据代理解析），CRUD 返回解包后的 data
 */
import { ajaxBack, ajaxBackRaw, ajaxPostBack, ajaxPutBack, ajaxDeleteBack } from '@/utils/request';

/** 获取项目列表（分页） */
export function getProjectList(params = {}) {
  return ajaxBackRaw('/projects', params);
}

/** 获取全部项目（不分页，供项目选择器使用） */
export function getAllProjects() {
  return ajaxBack('/projects');
}

/** 新增项目 */
export function addProject(data) {
  return ajaxPostBack('/projects', data);
}

/** 更新项目 */
export function editProject(data) {
  return ajaxPutBack(`/projects/${data.id}`, data);
}

/** 删除项目 */
export function removeProject(id) {
  return ajaxDeleteBack(`/projects/${id}`);
}
