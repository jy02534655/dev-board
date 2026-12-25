/**
 * 云端同步相关 API
 */
import { ajaxBack, ajaxBackAll, ajaxPutBack, ajaxPostBack } from '@/utils/request';

/** 可用 Provider 清单与能力 */
export function getSyncProviders() {
  return ajaxBack('/sync/providers');
}

/** 同步状态（provider / cursor / last_sync_at / last_status / last_error，token 已脱敏） */
export function getSyncState(projectId) {
  return ajaxBack('/sync/state', { project_id: projectId });
}

/** 保存同步配置（token 留空表示不修改已保存的密钥） */
export function saveSyncConfig(projectId, provider, config) {
  return ajaxPutBack('/sync/config', { project_id: projectId, provider, config });
}

/** 一键同步 */
export function syncNow(projectId, provider) {
  return ajaxPostBack('/sync', { project_id: projectId, provider });
}
