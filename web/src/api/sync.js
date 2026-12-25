/**
 * 云端同步相关 API
 */
import { ajaxBack, ajaxBackRaw, ajaxBackAll, ajaxPutBack, ajaxPostBack, ajaxDeleteBack } from '@/utils/request';

/** 可用 Provider 清单与能力 */
export function getSyncProviders() {
  return ajaxBack('/sync/providers');
}

/** 同步状态（provider / cursor / last_sync_at / last_status / last_error，token 已脱敏） */
export function getSyncState(projectId) {
  return ajaxBack('/sync/state', { project_id: projectId });
}

/** 保存同步配置（token 留空表示不修改已保存的密钥；sync_interval_min 分钟，0/空 关闭） */
export function saveSyncConfig(projectId, provider, config, syncIntervalMin) {
  return ajaxPutBack('/sync/config', { project_id: projectId, provider, config, sync_interval_min: syncIntervalMin });
}

/** 一键同步 */
export function syncNow(projectId, provider) {
  return ajaxPostBack('/sync', { project_id: projectId, provider });
}

/** 从云端恢复（全量覆盖本地，需 confirm=true） */
export function restoreFromCloud(projectId, provider) {
  return ajaxPostBack('/sync/restore', { project_id: projectId, provider, confirm: true });
}

/** 同步记录列表（分页，时间倒序）——用 ajaxBackRaw 保留 total 等分页字段 */
export function getSyncLog(projectId, page = 1, limit = 10) {
  return ajaxBackRaw('/sync/log', { project_id: projectId, page, limit });
}

/** 清除同步记录 */
export function clearSyncLog(projectId) {
  return ajaxDeleteBack('/sync/log', { project_id: projectId });
}
