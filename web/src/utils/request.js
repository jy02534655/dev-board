/**
 * request.js — fetch 请求封装（dev-board 版）
 * 统一处理 { success, data, errors } 响应结构；失败提示字段级 errors 并 reject。
 * 说明：ajax/ajaxPost/ajaxPut/ajaxDelete 为「只处理成功路径」的便捷包装（失败返回 undefined），
 *      需要区分成功/失败时使用带 Back 后缀的版本。
 */
import { ElMessage } from 'element-plus';
import { t } from '@/i18n';

const BASE = '/api';

function buildQuery(params) {
  if (!params || !Object.keys(params).length) return '';
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') qs.append(k, v);
  }
  const s = qs.toString();
  return s ? `?${s}` : '';
}

async function doRequest({ url, method, params, body }) {
  const opts = { method, headers: {} };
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
    res = await fetch(fullUrl, opts);
  } catch (e) {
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
