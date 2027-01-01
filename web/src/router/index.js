import { createRouter, createWebHashHistory } from 'vue-router';

const routes = [
  { path: '/', redirect: '/projects' },
  // meta.titleKey 指向 i18n 键（nav.*），页面标题由语言包渲染，避免硬编码中文
  { path: '/projects', name: 'projects', component: () => import('@/views/project/index.vue'), meta: { titleKey: 'nav.projects' } },
  { path: '/requirements', name: 'requirements', component: () => import('@/views/requirement/index.vue'), meta: { titleKey: 'nav.requirements' } },
  { path: '/plans', name: 'plans', component: () => import('@/views/plan/index.vue'), meta: { titleKey: 'nav.plans' } },
  { path: '/bugs', name: 'bugs', component: () => import('@/views/bug/index.vue'), meta: { titleKey: 'nav.bugs' } },
  { path: '/scripts', name: 'scripts', component: () => import('@/views/script/index.vue'), meta: { titleKey: 'nav.scripts' } },
  { path: '/test-runs', name: 'test-runs', component: () => import('@/views/testrun/index.vue'), meta: { titleKey: 'nav.testRuns' } },
  { path: '/library', name: 'library', component: () => import('@/views/library/index.vue'), meta: { titleKey: 'nav.library' } },
  { path: '/categories', name: 'categories', component: () => import('@/views/category/index.vue'), meta: { titleKey: 'nav.categories' } },
  { path: '/test-groups', name: 'test-groups', component: () => import('@/views/test-group/index.vue'), meta: { titleKey: 'nav.testGroups' } },
  { path: '/sync', name: 'sync', component: () => import('@/views/sync/index.vue'), meta: { titleKey: 'nav.cloudSync' } },
  { path: '/progress', name: 'progress', component: () => import('@/views/progress/index.vue'), meta: { titleKey: 'nav.progress' } },
  { path: '/relations', name: 'relations', component: () => import('@/views/graph/index.vue'), meta: { titleKey: 'nav.relations' } },
  { path: '/constraints', name: 'constraints', component: () => import('@/views/constraints/index.vue'), meta: { titleKey: 'nav.constraints' } },
  { path: '/menu-manage', name: 'menu-manage', component: () => import('@/views/menumgr/index.vue'), meta: { titleKey: 'nav.menuManage' } },
  { path: '/proxies', name: 'proxies', component: () => import('@/views/proxy/index.vue'), meta: { titleKey: 'nav.proxies' } },
  { path: '/:pathMatch(.*)*', redirect: '/projects' },
];

const router = createRouter({
  history: createWebHashHistory(),
  routes,
});

export default router;
