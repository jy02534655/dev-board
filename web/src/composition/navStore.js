// navStore.js — 全局菜单配置状态（单例 reactive，跨页面共享）
// App.vue 侧边栏与菜单管理页共用：改名/排序后 navConfig 更新，侧边栏 computed 自动响应
import { ref } from 'vue';
import { getNavConfig, saveNavName, saveNavOrder, resetNavConfig } from '@/api/nav';

const navConfig = ref({ names: {}, order: [] });
let _loaded = false;

export async function loadNavConfig(force = false) {
  if (_loaded && !force) return;
  try {
    const cfg = await getNavConfig();
    navConfig.value = cfg || { names: {}, order: [] };
    _loaded = true;
  } catch {
    /* 错误已由 request 层提示，保留 _loaded=false 允许重试 */
  }
}

export async function saveNavNameApi(key, name) {
  await saveNavName(key, name);
  // 同步更新本地状态，触发侧边栏响应
  const names = { ...navConfig.value.names };
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (trimmed) names[key] = trimmed;
  else delete names[key];
  navConfig.value = { ...navConfig.value, names };
}

export async function saveNavOrderApi(order) {
  await saveNavOrder(order);
  navConfig.value = { ...navConfig.value, order: [...order] };
}

export async function resetNavConfigApi() {
  await resetNavConfig();
  navConfig.value = { names: {}, order: [] };
}

export function useNavConfig() {
  return { navConfig, loadNavConfig, saveNavNameApi, saveNavOrderApi, resetNavConfigApi };
}
