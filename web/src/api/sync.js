/**
 * 云端同步相关 API
 */
import { ajaxBack, ajaxBackRaw, ajaxPutBack, ajaxPostBack, ajaxDeleteBack } from '@/utils/request';
import { t } from '@/i18n';

/**
 * 可用 Provider 清单与能力
 * @returns {Promise<import('./types.js').SyncProvider[]>}
 */
export function getSyncProviders() {
  return ajaxBack('/sync/providers');
}

/**
 * 同步状态（provider / cursor / last_sync_at / last_status / last_error，token 已脱敏）
 * @returns {Promise<import('./types.js').SyncState>}
 */
export function getSyncState(projectId) {
  return ajaxBack('/sync/state', { project_id: projectId });
}

/**
 * 保存同步配置（token 留空表示不修改已保存的密钥；sync_interval_min 分钟，0/空 关闭）
 * @returns {Promise<unknown>}
 */
export function saveSyncConfig(projectId, provider, config, syncIntervalMin) {
  return ajaxPutBack('/sync/config', { project_id: projectId, provider, config, sync_interval_min: syncIntervalMin });
}

/**
 * 一键同步
 * @returns {Promise<unknown>}
 */
export function syncNow(projectId, provider) {
  return ajaxPostBack('/sync', { project_id: projectId, provider });
}

/**
 * 流式同步进度（SSE，POST）：返回 async iterator，每步 {stage, ...}，done 事件带结果，error 事件带错误
 * @returns {AsyncGenerator<{type: string, [key: string]: *}>}
 */
export async function* syncStream(projectId, provider, signal) {
  const res = await fetch('/api/sync/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project_id: projectId, provider }),
    signal,
  });
  if (!res.ok || !res.body) throw new Error(t('sync.streamError', { status: res.status }));
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const frames = buf.split('\n\n');
      buf = frames.pop() || '';
      for (const frame of frames) {
        const evLine = frame.split('\n').find((l) => l.startsWith('event:'));
        const dataLine = frame.split('\n').find((l) => l.startsWith('data:'));
        if (!dataLine) continue;
        const event = evLine ? evLine.slice(6).trim() : 'message';
        let data;
        try { data = JSON.parse(dataLine.slice(5).trim()); } catch { continue; /* 跳过非法帧 */ }
        yield { event, data };
      }
    }
  } finally { try { reader.cancel(); } catch { /* ignore */ } }
}

/**
 * 待手动合并的冲突列表（status: pending 默认 / resolved / all）
 * @returns {Promise<Array<Record<string, unknown>>>}
 */
export function getConflicts(projectId, status = 'pending') {
  return ajaxBack('/sync/conflicts', { project_id: projectId, status });
}

/**
 * 手动合并冲突
 * - 逐条：{ resolutions: [{ id, choice: 'local'|'remote'|'manual', manual? }] }
 * - 快速：{ strategy: 'local'|'remote' }（全部以本地/远程为准）
 * @returns {Promise<unknown>}
 */
export function resolveConflicts(projectId, payload) {
  const body = Array.isArray(payload) ? { resolutions: payload } : (payload || {});
  return ajaxPostBack('/sync/resolve', { project_id: projectId, ...body });
}

/**
 * 从云端恢复（全量覆盖本地，需 confirm=true）
 * @returns {Promise<unknown>}
 */
export function restoreFromCloud(projectId, provider) {
  return ajaxPostBack('/sync/restore', { project_id: projectId, provider, confirm: true });
}

/**
 * 以本地覆盖云端（不拉取不合并，需确认）
 * @returns {Promise<unknown>}
 */
export function pushLocalToCloud(projectId, provider) {
  return ajaxPostBack('/sync/push', { project_id: projectId, provider, confirm: true });
}

/**
 * 同步记录列表（分页，时间倒序）——用 ajaxBackRaw 保留 total 等分页字段
 * @returns {Promise<import('./types.js').PageResult<import('./types.js').SyncLogItem>>}
 */
export function getSyncLog(projectId, page = 1, limit = 10) {
  return ajaxBackRaw('/sync/log', { project_id: projectId, page, limit });
}

/**
 * 清除同步记录
 * @returns {Promise<unknown>}
 */
export function clearSyncLog(projectId) {
  return ajaxDeleteBack('/sync/log', { project_id: projectId });
}
