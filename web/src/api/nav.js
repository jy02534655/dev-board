/**
 * 菜单配置相关 API（全局，不按项目隔离）
 * 名称覆盖 + 排序持久化到服务端注册库 nav_config 表
 */
import { ajaxBack, ajaxPutBack, ajaxDeleteBack } from '@/utils/request';

/**
 * 读取菜单配置（名称覆盖 + 排序）
 * @returns {Promise<{order: string[], names: Record<string, string>}>}
 */
export function getNavConfig() {
  return ajaxBack('/nav');
}

/**
 * 保存单个菜单名称覆盖（name 为空则清除）
 * @returns {Promise<unknown>}
 */
export function saveNavName(key, name) {
  return ajaxPutBack('/nav/names', { key, name });
}

/**
 * 保存菜单排序（完整数组替换）
 * @returns {Promise<unknown>}
 */
export function saveNavOrder(order) {
  return ajaxPutBack('/nav/order', { order });
}

/**
 * 重置全部菜单配置
 * @returns {Promise<unknown>}
 */
export function resetNavConfig() {
  return ajaxDeleteBack('/nav');
}
