/**
 * 测试记录相关 API
 */
import { ajaxBack, ajaxBackRaw, ajaxPostBack, getAuthToken, withAuthToken } from '@/utils/request';

/**
 * 获取测试记录列表（分页）
 * @returns {Promise<import('./types.js').PageResult<import('./types.js').TestRun>>}
 */
export function getTestRunList(params = {}) {
  return ajaxBackRaw('/test-runs', params);
}

/**
 * 获取单条测试记录
 * @returns {Promise<import('./types.js').TestRun>}
 */
export function getTestRun(id, projectId) {
  return ajaxBack(`/test-runs/${encodeURIComponent(id)}`, { project_id: projectId });
}

/**
 * 一键清空测试记录（project 维度全删；有运行中记录时后端拒绝）
 * @returns {Promise<unknown>}
 */
export function clearTestRuns(projectId) {
  return ajaxPostBack('/test-runs/clear', { project_id: projectId });
}

/**
 * SSE 订阅执行日志：GET /api/test-runs/:id/stream
 * onEvent(event, data) 回调；不可用时自动降级为轮询（每 800ms 拉状态，终态停）。
 * 返回 cancel() 函数。
 * @returns {Promise<() => void>}
 */
export function streamRun(id, { onEvent } = {}) {
  let es = null;
  let pollTimer = null;
  let closed = false;
  const send = (event, data) => onEvent?.(event, data);

  const startPoll = () => {
    pollTimer = setInterval(async () => {
      if (closed) return;
      try {
        const res = await fetch(withAuthToken(`/api/test-runs/${encodeURIComponent(id)}`), {
          headers: getAuthToken() ? { Authorization: `Bearer ${getAuthToken()}` } : {},
        });
        const json = await res.json();
        const run = json?.data;
        if (!run) return;
        send('status', { status: run.status, attempt: run.attempt, exit_code: run.exit_code });
        if (!['running', 'queued', 'retrying'].includes(run.status)) {
          send('end', {
            summary: typeof run.summary === 'string' ? (() => { try { return JSON.parse(run.summary); } catch { return {}; } })() : (run.summary || {}),
            output_tail: String(run.output || '').slice(-4096),
            log_url: withAuthToken(`/api/test-runs/${run.id}/log`),
          });
          stop();
        }
      } catch { /* 网络抖动忽略 */ }
    }, 800);
  };

  const stop = () => {
    closed = true;
    if (es) { es.close(); es = null; }
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  };

  try {
    es = new EventSource(withAuthToken(`/api/test-runs/${encodeURIComponent(id)}/stream`));
    es.addEventListener('meta', (e) => { try { send('meta', JSON.parse(e.data)); } catch { /* 忽略非法帧 */ } });
    es.addEventListener('log', (e) => { try { send('log', JSON.parse(e.data)); } catch { /* 忽略非法帧 */ } });
    es.addEventListener('status', (e) => { try { send('status', JSON.parse(e.data)); } catch { /* 忽略非法帧 */ } });
    es.addEventListener('end', (e) => {
      try { send('end', JSON.parse(e.data)); } catch { /* 忽略非法帧 */ }
      stop();
    });
    es.onerror = () => {
      // SSE 不可用（代理缓冲/断连）：降级轮询
      if (es) { es.close(); es = null; }
      if (!pollTimer && !closed) startPoll();
    };
  } catch {
    startPoll();
  }

  return stop;
}
