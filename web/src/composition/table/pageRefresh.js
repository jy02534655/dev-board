/**
 * pageRefresh — 全局浮动「刷新当页」按钮（App.vue）与各列表页的桥接
 *
 * 各列表页在 setup 里调用 registerPageRefresher(fn) 注册自己的刷新函数；
 * App.vue 读取 useActiveRefresher() 决定浮动按钮是否显示，点击后调用当前页的刷新函数并展示 loading。
 * 页面在 keep-alive 下通过 activated / deactivated 切换注册，保证按钮始终只刷新当前显示的页面；
 * 未注册（如 AI 设置页、详情页）时按钮自动隐藏。
 */
import { ref, onActivated, onBeforeUnmount, onDeactivated } from 'vue';

const activeRefresher = ref(null);

// App.vue 使用：当前注册的刷新函数（null 时隐藏按钮）
export function useActiveRefresher() {
  return activeRefresher;
}

// 列表页使用：注册当前页的刷新函数（建议返回 Promise，按钮 loading 会等待完成）
export function registerPageRefresher(fn) {
  const set = (v) => { if (activeRefresher.value !== v) activeRefresher.value = v; };
  set(fn);
  onActivated(() => set(fn));
  onDeactivated(() => { if (activeRefresher.value === fn) set(null); });
  onBeforeUnmount(() => { if (activeRefresher.value === fn) set(null); });
}
