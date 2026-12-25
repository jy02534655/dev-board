/**
 * request.js — fetch 请求封装（dev-board 版）
 * 统一处理 { success, data, errors } 响应结构；失败提示字段级 errors 并 reject。
 * 说明：ajax/ajaxPost/ajaxPut/ajaxDelete 为「只处理成功路径」的便捷包装（失败返回 undefined），
 *      需要区分成功/失败时使用带 Back 后缀的版本。
 */
import { ElMessage } from 'element-plus';
import { t } from '@/i18n';

const BASE = '/api';
export const TOKEN_KEY = 'devboard-token';
export function getAuthToken() {
  try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
}
export function setAuthToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch { /* ignore */ }
}
/** 给 EventSource / window.open 的 URL 附带访问令牌（服务端校验后会下发 Cookie） */
export function withAuthToken(url) {
  const token = getAuthToken();
  if (!token) return url;
  return `${url}${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
}

function buildQuery(params) {
  if (!params || !Object.keys(params).length) return '';
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') qs.append(k, v);
  }
  const s = qs.toString();
  return s ? `?${s}` : '';
}

async function doRequest({ url, method, params, body, timeout = 60000, signal }) {
  const opts = { method, headers: {} };
  const token = getAuthToken();
  if (token) opts.headers.Authorization = `Bearer ${token}`;
  const fullUrl = BASE + url + buildQuery(params);
  if (body !== undefined) {
    if (body instanceof FormData) {
      opts.body = body;
    } else {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
  }
  let res;
  try {
    res = await fetch(fullUrl, { ...opts, signal: signal || AbortSignal.timeout(timeout) });
  } catch (e) {
    if (e.name === 'AbortError' && signal?.aborted) {
      // 调用方主动取消：静默 reject，不弹全局错误提示
      return Promise.reject({ message: 'aborted', aborted: true, cause: e });
    }
    if (e.name === 'TimeoutError' || e.name === 'AbortError') {
      ElMessage({ type: 'error', message: t('message.timeout') });
      return Promise.reject({ message: t('message.timeout'), cause: e });
    }
    ElMessage({ type: 'error', message: t('message.networkError') });
    return Promise.reject({ message: t('message.networkError'), cause: e });
  }
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (!res.ok || !data || data.success !== true) {
    const err = data || { message: `${t('message.networkError')}（HTTP ${res.status}）` };
    const msg = err.message || err.errors?.[0]?.message || t('message.networkError');
    ElMessage({ type: 'error', message: msg });
    return Promise.reject(err);
  }
  return data;
}

/** 返回解包后的 data */
export function ajaxBack(url, params = {}, opts = {}) {
  return doRequest({ url, method: 'get', params, ...opts }).then((d) => d.data);
}
export function ajax(url, params = {}, opts = {}) {
  return new Promise((resolve) => ajaxBack(url, params, opts).then(resolve).catch(() => {}));
}
export function ajaxPostBack(url, params = {}, opts = {}) {
  return doRequest({ url, method: 'post', body: params, ...opts }).then((d) => d.data);
}
export function ajaxPost(url, params = {}, opts = {}) {
  return new Promise((resolve) => ajaxPostBack(url, params, opts).then(resolve).catch(() => {}));
}
export function ajaxPutBack(url, params = {}, opts = {}) {
  return doRequest({ url, method: 'put', body: params, ...opts }).then((d) => d.data);
}
export function ajaxPut(url, params = {}, opts = {}) {
  return new Promise((resolve) => ajaxPutBack(url, params, opts).then(resolve).catch(() => {}));
}
export function ajaxDeleteBack(url, params = {}, opts = {}) {
  return doRequest({ url, method: 'delete', body: params, ...opts }).then((d) => d.data);
}
export function ajaxDelete(url, params = {}, opts = {}) {
  return new Promise((resolve) => ajaxDeleteBack(url, params, opts).then(resolve).catch(() => {}));
}

/** 返回完整响应对象（含 total），供数据代理 proxy.readData 使用 */
export function ajaxBackRaw(url, params = {}, opts = {}) {
  return doRequest({ url, method: 'get', params, ...opts });
}

/**
 * 按服务端分页逐页拉取并合并为数组（用于下拉候选等确实需要全量的场景）。
 * 每页都会带 page/limit 参数，并消费 total/has_more 判断是否继续翻页。
 */
export async function ajaxBackAll(url, params = {}, { pageSize = 200, maxPages = 100 } = {}) {
  const out = [];
  for (let page = 1; page <= maxPages; page++) {
    const res = await ajaxBackRaw(url, { ...params, page, limit: pageSize });
    const data = Array.isArray(res?.data) ? res.data : (Array.isArray(res?.data?.list) ? res.data.list : []);
    out.push(...data);
    const total = Number(res?.total ?? out.length);
    const hasMore = res?.has_more !== undefined ? !!res.has_more : (out.length < total && data.length > 0);
    if (!hasMore) break;
  }
  return out;
}
