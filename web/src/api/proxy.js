// 代理管理 API（全局配置，供出站请求使用）
import { ajaxBack, ajaxPostBack, ajaxPutBack, ajaxDeleteBack } from '@/utils/request';

/** @returns {Promise<import('./types.js').ProxyConfig[]>} */
export function listProxies() {
  return ajaxBack('/proxies');
}

/** @returns {Promise<import('./types.js').ProxyConfig>} */
export function addProxy(data) {
  return ajaxPostBack('/proxies', data);
}

/** @returns {Promise<import('./types.js').ProxyConfig>} */
export function updateProxy(id, data) {
  return ajaxPutBack(`/proxies/${encodeURIComponent(id)}`, data);
}

/** @returns {Promise<unknown>} */
export function removeProxy(id) {
  return ajaxDeleteBack(`/proxies/${encodeURIComponent(id)}`);
}

/** @returns {Promise<unknown>} */
export function setDefaultProxy(id) {
  return ajaxPutBack(`/proxies/${encodeURIComponent(id)}/default`, {});
}
