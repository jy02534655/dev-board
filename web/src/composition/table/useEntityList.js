/**
 * useEntityList — 列表页通用逻辑（bug / plan / requirement / script / testrun 共用）
 *
 * 收敛各列表页重复的：筛选条件 ↔ URL query 双向同步、状态 tab（含计数）、
 * SavedViews 应用、重置筛选、列表查询 + 浮动刷新注册。
 *
 * 用法：页面把各页差异（默认筛选、tab、请求参数、计数接口）以回调传入，
 * 返回的 filters / activeTab / dataStore / search / resetFilters 等保持原变量名即可。
 */
import { reactive, ref, computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { filtersFromQuery, syncFiltersToQuery } from '@/composition/table/querySync';
import { registerPageRefresher } from '@/composition/table/pageRefresh';

/**
 * @param {Object} options
 * @param {Object} options.queryDefaults 筛选默认值（同时决定参与 URL 同步的键）
 * @param {string[]} [options.tabNames] 状态 tab 列表（首项一般为 all）；不需要 tab 的页面不传
 * @param {string} [options.tabKey] tab 对应的 query 键，默认 status
 * @param {Function} options.createFilters (qf, activeTab) => reactive filters 对象
 * @param {Function} options.filterQuery (filters, activeTab) => 写回 URL 的筛选对象
 * @param {Function} options.buildParams (filters, activeTab) => 列表请求参数
 * @param {Function} options.createDataStore (filters, activeTab) => compositionTableData 实例
 * @param {Function} [options.fetchCounts] async (filters, activeTab, statusCounts) => void，加载状态计数
 * @param {Object} [options.statusCountsInit] 状态计数初始结构
 * @param {Function} [options.applyViewValues] (q, filters, activeTab) => void，应用 SavedViews
 * @param {Function} options.resetValues (filters, activeTab) => void，重置筛选
 * @param {Function} [options.tabChange] (name, filters, activeTab) => void，自定义 tab 切换副作用
 * @param {Function} [options.tabLabel] (name, statusCounts) => string，tab 文案（含计数）
 * @param {import('vue').Ref<string|null>} options.projectId 当前项目 id（ref）
 * @param {boolean} [options.autoRegisterRefresh=true] 是否自动 registerPageRefresher(search)
 * @param {Function} [options.refresh] 自定义浮动刷新函数（autoRegisterRefresh=true 时使用）
 */
export function useEntityList({
  queryDefaults,
  tabNames = null,
  tabKey = 'status',
  createFilters,
  filterQuery,
  buildParams,
  createDataStore,
  fetchCounts = null,
  statusCountsInit = null,
  applyViewValues = null,
  resetValues,
  tabChange = null,
  tabLabel = null,
  projectId,
  autoRegisterRefresh = true,
  refresh = null,
}) {
  const route = useRoute();
  const router = useRouter();

  const qf = filtersFromQuery(route, queryDefaults);
  const activeTab = ref(tabNames ? (tabNames.includes(qf[tabKey]) ? qf[tabKey] : tabNames[0]) : null);
  const filters = createFilters(qf, activeTab.value);
  const statusCounts = statusCountsInit ? reactive(statusCountsInit) : null;
  const dataStore = createDataStore(filters, activeTab.value);

  const filterQueryValue = computed(() => filterQuery(filters, activeTab.value));
  const syncQuery = () => syncFiltersToQuery(router, route, filterQueryValue.value, queryDefaults);

  const loadCounts = fetchCounts
    ? () => fetchCounts(filters, activeTab.value, statusCounts)
    : null;

  const search = () => {
    if (!projectId.value) return;
    syncQuery();
    const listPromise = dataStore.loadByParams(buildParams(filters, activeTab.value));
    return loadCounts ? Promise.all([listPromise, loadCounts()]) : listPromise;
  };

  const resetFilters = () => {
    resetValues(filters, activeTab);
    search();
  };

  const applyView = applyViewValues
    ? (q) => {
      applyViewValues(q, filters, activeTab);
      search();
    }
    : null;

  const onTabChange = (name) => {
    activeTab.value = name;
    if (tabChange) tabChange(name, filters, activeTab);
    else if (filters.status !== undefined) filters.status = name === 'all' ? '' : name;
    search();
  };

  const tabLabelOf = tabLabel ? (name) => tabLabel(name, statusCounts) : null;

  if (autoRegisterRefresh) registerPageRefresher(refresh || search);

  return {
    qf,
    filters,
    activeTab,
    statusCounts,
    dataStore,
    filterQuery: filterQueryValue,
    syncQuery,
    search,
    resetFilters,
    applyView,
    onTabChange,
    tabLabel: tabLabelOf,
    loadCounts,
  };
}
