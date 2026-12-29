// navConfig.js — 菜单配置（全局，存注册库 nav_config 表，不按项目隔离）
import { regGet, regRun } from './db.js';

export const NAV_NAMES_KEY = 'nav_names';
export const NAV_ORDER_KEY = 'nav_order';

export function readNavConfig() {
  const namesRow = regGet('SELECT value FROM nav_config WHERE key = ?', [NAV_NAMES_KEY]);
  const orderRow = regGet('SELECT value FROM nav_config WHERE key = ?', [NAV_ORDER_KEY]);
  let names = {};
  let order = [];
  try { names = namesRow ? JSON.parse(namesRow.value) : {}; } catch { names = {}; }
  if (typeof names !== 'object' || names === null || Array.isArray(names)) names = {};
  try { order = orderRow ? JSON.parse(orderRow.value) : []; } catch { order = []; }
  if (!Array.isArray(order)) order = [];
  return { names, order };
}

// 读取菜单配置（名称覆盖 + 排序）
export function getNavConfig() {
  return { data: readNavConfig() };
}

// 保存单个菜单名称覆盖（name 为空则清除该覆盖）
export function saveNavName(key, name) {
  if (typeof key !== 'string' || !key.trim()) return { errors: [{ field: 'key', message: 'key 为必填项' }] };
  const { names } = readNavConfig();
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (trimmed) {
    names[key] = trimmed;
  } else {
    delete names[key];
  }
  regRun('INSERT OR REPLACE INTO nav_config (key, value) VALUES (?, ?)', [NAV_NAMES_KEY, JSON.stringify(names)]);
  return { data: { key, name: trimmed || null } };
}

// 保存菜单排序（完整数组替换）
export function saveNavOrder(order) {
  if (!Array.isArray(order)) return { errors: [{ field: 'order', message: 'order 必须为数组' }] };
  regRun('INSERT OR REPLACE INTO nav_config (key, value) VALUES (?, ?)', [NAV_ORDER_KEY, JSON.stringify(order)]);
  return { data: { order } };
}

// 重置全部菜单配置（名称覆盖 + 排序）
export function resetNavConfig() {
  regRun('DELETE FROM nav_config WHERE key IN (?, ?)', [NAV_NAMES_KEY, NAV_ORDER_KEY]);
  return { data: true };
}
