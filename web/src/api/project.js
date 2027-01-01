/**
 * 项目管理相关 API
 * 列表接口返回 { success, data: list, total }（供数据代理解析），CRUD 返回解包后的 data
 */
import { ajaxBackRaw, ajaxBackAll, ajaxPostBack, ajaxPutBack, ajaxDeleteBack, getAuthToken } from '@/utils/request';

/**
 * 获取项目列表（分页）
 * @returns {Promise<import('./types.js').PageResult<import('./types.js').Project>>}
 */
export function getProjectList(params = {}) {
  return ajaxBackRaw('/projects', params);
}

/**
 * 获取全部项目（逐页拉取，供项目选择器使用）
 * @returns {Promise<import('./types.js').Project[]>}
 */
export function getAllProjects() {
  return ajaxBackAll('/projects', {}, { pageSize: 200 });
}

/**
 * 新增项目
 * @returns {Promise<import('./types.js').Project>}
 */
export function addProject(data) {
  return ajaxPostBack('/projects', data);
}

/**
 * 更新项目
 * @returns {Promise<import('./types.js').Project>}
 */
export function editProject(data) {
  return ajaxPutBack(`/projects/${data.id}`, data);
}

/**
 * 删除项目
 * @returns {Promise<unknown>}
 */
export function removeProject(id) {
  return ajaxDeleteBack(`/projects/${id}`);
}

/**
 * 导出项目数据包（zip：数据表 + 附件），返回 { blob, filename }
 * @returns {Promise<{blob: Blob, filename: string}>}
 */
export async function exportProjectZip(projectId) {
  const headers = {};
  const token = getAuthToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`/api/export/zip?project_id=${encodeURIComponent(projectId)}`, { headers });
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new Error(j.errors?.[0]?.message || j.message || 'export failed');
  }
  const blob = await res.blob();
  const cd = res.headers.get('Content-Disposition') || '';
  const m = /filename\*=UTF-8''([^;]+)/i.exec(cd);
  let filename = 'dev-board-project.zip';
  if (m) { try { filename = decodeURIComponent(m[1]); } catch { /* 保留默认名 */ } }
  return { blob, filename };
}

/**
 * 导入项目数据包（zip 二进制；全量替换目标项目数据）
 * @returns {Promise<unknown>}
 */
export async function importProjectZip(projectId, file) {
  const headers = { 'Content-Type': 'application/zip' };
  const token = getAuthToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`/api/import/zip?project_id=${encodeURIComponent(projectId)}&confirm=true`, {
    method: 'POST', headers, body: file,
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.success === false) {
    throw new Error(j.errors?.[0]?.message || j.message || 'import failed');
  }
  return j.data;
}
