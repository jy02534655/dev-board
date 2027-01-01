// navigation.js — 导航菜单单一来源
// App.vue（侧边栏实际导航）与 views/menumgr/index.vue（菜单管理页）共用此配置，
// 增删菜单项只改这里，两处永远一致，避免两份独立清单不同步（曾出现"AI 设置"幽灵条目）。
import { markRaw } from 'vue';
import { Folder, Tickets, Collection, Warning, Reading, PriceTag, Cpu, VideoPlay, Share, Key, Menu as MenuIcon, Files, TrendCharts, Connection, MagicStick, Promotion } from '@element-plus/icons-vue';

export const DEFAULT_NAV_ORDER = [
  'projects', 'requirements', 'plans', 'bugs', 'library',
  'categories', 'test-groups', 'scripts', 'test-runs', 'sync', 'constraints',
  'progress', 'relations', 'skills', 'proxies', 'menu-manage',
];

export const ALL_NAV_ITEMS = {
  projects:     { route: 'projects',     icon: markRaw(Folder),     i18nKey: 'nav.projects' },
  requirements: { route: 'requirements', icon: markRaw(Tickets),    i18nKey: 'nav.requirements' },
  plans:        { route: 'plans',        icon: markRaw(Collection), i18nKey: 'nav.plans' },
  bugs:         { route: 'bugs',         icon: markRaw(Warning),    i18nKey: 'nav.bugs' },
  library:      { route: 'library',      icon: markRaw(Reading),    i18nKey: 'nav.library' },
  categories:   { route: 'categories',   icon: markRaw(PriceTag),   i18nKey: 'nav.categories' },
  'test-groups': { route: 'test-groups', icon: markRaw(Files),     i18nKey: 'nav.testGroups' },
  scripts:      { route: 'scripts',      icon: markRaw(Cpu),        i18nKey: 'nav.scripts' },
  'test-runs':  { route: 'test-runs',   icon: markRaw(VideoPlay),  i18nKey: 'nav.testRuns' },
  sync:         { route: 'sync',         icon: markRaw(Share),      i18nKey: 'nav.cloudSync' },
  constraints:  { route: 'constraints',  icon: markRaw(Key),        i18nKey: 'nav.constraints' },
  progress:     { route: 'progress',     icon: markRaw(TrendCharts), i18nKey: 'nav.progress' },
  relations:    { route: 'relations',    icon: markRaw(Connection),  i18nKey: 'nav.relations' },
  'menu-manage': { route: 'menu-manage', icon: markRaw(MenuIcon),  i18nKey: 'nav.menuManage' },
  skills:       { route: 'skills',       icon: markRaw(MagicStick), i18nKey: 'nav.skills' },
  proxies:      { route: 'proxies',      icon: markRaw(Promotion),  i18nKey: 'nav.proxies' },
};

// 合并 localStorage 已保存排序与默认顺序：保留用户排序，追加配置中新增的项；
// 过滤掉配置中已不存在的残留 key（旧版本遗留的排序项不渲染为幽灵条目）
export function resolveNavOrder(savedOrder) {
  let order;
  try {
    order = savedOrder ? JSON.parse(savedOrder) : [];
  } catch {
    order = [];
  }
  if (!Array.isArray(order)) order = [];
  const fullOrder = [...order];
  for (const key of DEFAULT_NAV_ORDER) {
    if (!fullOrder.includes(key)) fullOrder.push(key);
  }
  return fullOrder.filter((key) => ALL_NAV_ITEMS[key]);
}
