// Skill 管理 API（仅项目级：列表/安装/更新/删除/文件/日志/SSE 进度）
import { ajaxBack, ajaxPostBack, ajaxPutBack, ajaxDeleteBack, withAuthToken } from '@/utils/request';

/** 当前项目的 Skill 列表（注册记录 + 项目 skills/ 目录扫描） */
export function listProjectSkills(projectId) {
  return ajaxBack('/skills', { project_id: projectId });
}

export function getSkill(id) {
  return ajaxBack(`/skills/${encodeURIComponent(id)}`);
}

/** 安装 Skill 到项目：body { projectId, type, repoUrl, skillPath, githubTreeUrl, zipPath, zipUrl, zipSkillName, proxyId, sortOrder } → { streamId } */
export function installSkill(data) {
  return ajaxPostBack('/skills/install', data);
}

/** 更新 Skill：body { skillId, ... } → { streamId } */
export function updateSkill(data) {
  return ajaxPostBack('/skills/update', data);
}

/** SSE 安装进度地址（附带访问令牌） */
export function skillInstallSseUrl(streamId) {
  return withAuthToken(`/api/skills/install/sse/${encodeURIComponent(streamId)}`);
}

export function removeSkill(id) {
  return ajaxDeleteBack(`/skills/${encodeURIComponent(id)}`);
}

export function updateSkillMeta(id, data) {
  return ajaxPutBack(`/skills/${encodeURIComponent(id)}/meta`, data);
}

export function updateSkillSort(id, sortOrder) {
  return ajaxPutBack(`/skills/${encodeURIComponent(id)}/sort`, { sortOrder });
}

export function getSkillFiles(id) {
  return ajaxBack(`/skills/${encodeURIComponent(id)}/files`);
}

export function readSkillFile(id, path) {
  return ajaxBack(`/skills/${encodeURIComponent(id)}/file`, { path });
}

export function saveSkillFile(id, path, content) {
  return ajaxPutBack(`/skills/${encodeURIComponent(id)}/file`, { path, content });
}

export function removeSkillFile(id, path) {
  return ajaxDeleteBack(`/skills/${encodeURIComponent(id)}/file`, { path });
}

export function getInstallLog() {
  return ajaxBack('/skills/install-log');
}

export function clearInstallLog() {
  return ajaxDeleteBack('/skills/install-log');
}

export function discoverSkills(data = {}) {
  return ajaxPostBack('/skills/discover', data);
}
