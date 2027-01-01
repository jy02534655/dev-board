// 代理管理 API（全局配置，供 Skill 下载使用）
import { ajaxBack, ajaxPostBack, ajaxPutBack, ajaxDeleteBack } from '@/utils/request';

export function listProxies() {
  return ajaxBack('/proxies');
}

export function addProxy(data) {
  return ajaxPostBack('/proxies', data);
}

export function updateProxy(id, data) {
  return ajaxPutBack(`/proxies/${encodeURIComponent(id)}`, data);
}

export function removeProxy(id) {
  return ajaxDeleteBack(`/proxies/${encodeURIComponent(id)}`);
}

export function setDefaultProxy(id) {
  return ajaxPutBack(`/proxies/${encodeURIComponent(id)}/default`, {});
}
