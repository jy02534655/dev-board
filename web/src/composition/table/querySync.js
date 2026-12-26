/**
 * querySync — 列表页筛选条件 ↔ URL query 同步
 *
 * 目的：列表页选择状态 / 分类 / 严重度等筛选后，把条件写进地址栏（router.replace，不产生历史记录），
 * 刷新页面或把链接发给别人时筛选状态不丢。跳转参数（focusPlan / run / requirement 等）原样保留。
 *
 * 用法（各列表页 setup 内）：
 *   const defaults = { q: '', category: '', status: 'all' };
 *   const qf = filtersFromQuery(route, defaults);   // 初始化时恢复（返回字符串，布尔/枚举自行转换）
 *   const filters = reactive({ q: qf.q, category: qf.category, status: ... });
 *   const syncQuery = () => syncFiltersToQuery(router, route, { ...filters, status: activeTab.value }, defaults);
 *   // search() 里调用 syncQuery()
 */

// 从 URL query 读取筛选字段：只取 defaults 里声明的键；未出现的键保持默认值。
export function filtersFromQuery(route, defaults) {
  const out = { ...defaults };
  for (const key of Object.keys(defaults)) {
    const v = route.query[key];
    if (v !== undefined) out[key] = Array.isArray(v) ? String(v[0] ?? '') : String(v);
  }
  return out;
}

// 把筛选字段合并写回 URL query：
// - 等于默认值或空值的键从 query 中移除，保持地址栏干净；
// - 其余键覆盖写入；不在 defaults 里的键原样保留；
// - 没有变化时不触发 replace，避免多余导航与 watch 循环。
export function syncFiltersToQuery(router, route, values, defaults) {
  const query = { ...route.query };
  let changed = false;
  for (const key of Object.keys(defaults)) {
    const raw = String(values[key] ?? '');
    const isDefault = raw === '' || raw === String(defaults[key] ?? '');
    if (isDefault) {
      if (query[key] !== undefined) { delete query[key]; changed = true; }
    } else if (query[key] !== raw) {
      query[key] = raw;
      changed = true;
    }
  }
  if (changed) router.replace({ query });
}
