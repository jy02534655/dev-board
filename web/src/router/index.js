import { createRouter, createWebHashHistory } from 'vue-router';

const routes = [
  { path: '/', redirect: '/projects' },
  { path: '/projects', name: 'projects', component: () => import('@/views/project/index.vue'), meta: { title: '项目' } },
  { path: '/requirements', name: 'requirements', component: () => import('@/views/requirement/index.vue'), meta: { title: '需求' } },
  { path: '/plans', name: 'plans', component: () => import('@/views/plan/index.vue'), meta: { title: '计划' } },
  { path: '/bugs', name: 'bugs', component: () => import('@/views/bug/index.vue'), meta: { title: 'Bug' } },
  { path: '/scripts', name: 'scripts', component: () => import('@/views/script/index.vue'), meta: { title: '脚本' } },
  { path: '/test-runs', name: 'test-runs', component: () => import('@/views/testrun/index.vue'), meta: { title: '测试记录' } },
  { path: '/library', name: 'library', component: () => import('@/views/library/index.vue'), meta: { title: '资料' } },
  { path: '/categories', name: 'categories', component: () => import('@/views/category/index.vue'), meta: { title: '分类管理' } },
  { path: '/test-groups', name: 'test-groups', component: () => import('@/views/test-group/index.vue'), meta: { title: '用例组' } },
  { path: '/sync', name: 'sync', component: () => import('@/views/sync/index.vue'), meta: { title: '云端同步' } },
  { path: '/progress', name: 'progress', component: () => import('@/views/progress/index.vue'), meta: { title: '进度报表' } },
  { path: '/relations', name: 'relations', component: () => import('@/views/graph/index.vue'), meta: { title: '关系图' } },
  { path: '/constraints', name: 'constraints', component: () => import('@/views/constraints/index.vue'), meta: { title: '约束管理' } },
  { path: '/menu-manage', name: 'menu-manage', component: () => import('@/views/menumgr/index.vue'), meta: { title: '菜单管理' } },
  { path: '/skills', name: 'skills', component: () => import('@/views/skill/index.vue'), meta: { title: 'Skill 管理' } },
  { path: '/proxies', name: 'proxies', component: () => import('@/views/proxy/index.vue'), meta: { title: '代理管理' } },
];

const router = createRouter({
  history: createWebHashHistory(),
  routes,
});

export default router;
