<!--
  App.vue — 根组件（迁移自 codewhale-tool 外壳）
  布局：精简顶栏 + 左侧垂直导航（可折叠）+ 右侧内容区
-->
<template>
  <el-config-provider :locale="elLocale">
    <div class="app-shell">
      <header class="top-bar">
        <div class="top-bar-left">
          <el-button class="collapse-btn" :icon="sidebarCollapsed ? Expand : Fold" text @click="toggleSidebar" />
          <div class="logo">
            <span class="logo__mark">◆</span>
            <span>dev-board</span>
          </div>
        </div>
        <div class="top-bar-right">
          <el-select
            v-model="currentProjectId"
            size="small"
            style="width:180px"
            :placeholder="$t('project.title')"
            filterable
            @change="onProjectChange"
          >
            <el-option v-for="p in projects" :key="p.id" :label="p.name" :value="p.id" />
          </el-select>
          <el-select v-model="locale" size="small" style="width:120px" @change="onLocaleChange">
            <el-option v-for="l in locales" :key="l.value" :label="l.label" :value="l.value" />
          </el-select>
          <el-select v-model="theme" size="small" style="width:110px" @change="applyTheme">
            <el-option v-for="t in themeOptions" :key="t.value" :label="t.label" :value="t.value" />
          </el-select>
          <el-button size="small" :icon="Key" text :title="$t('common.tokenTitle')" @click="configToken">{{ $t('common.token') }}</el-button>
        </div>
      </header>

      <div class="app-body">
        <aside class="sidebar" :class="{ collapsed: sidebarCollapsed }">
          <nav class="sidebar-nav">
            <router-link
              v-for="item in navItems"
              :key="item.route"
              :to="{ name: item.route }"
              class="nav-item"
              :class="{ active: route.name === item.route }"
              :title="$t(item.i18nKey)"
            >
              <el-icon class="nav-icon"><component :is="item.icon" /></el-icon>
              <span v-show="!sidebarCollapsed" class="nav-label">{{ $t(item.i18nKey) }}</span>
            </router-link>
          </nav>
        </aside>

        <main class="content">
          <router-view v-slot="{ Component }">
            <transition name="fade-page" mode="out-in">
              <keep-alive :max="4">
                <component :is="Component" />
              </keep-alive>
            </transition>
          </router-view>
        </main>
      </div>
    </div>
  </el-config-provider>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessageBox } from 'element-plus';
import { useI18n } from 'vue-i18n';
import { Folder, Tickets, Collection, Warning, Cpu, VideoPlay, Reading, Fold, Expand, Setting, Key, Share } from '@element-plus/icons-vue';
import zhCn from 'element-plus/dist/locale/zh-cn.mjs';
import enLoc from 'element-plus/dist/locale/en.mjs';
import { setLocale } from '@/i18n';
import { useProjectStore } from '@/composition/projectStore';
import { getAuthToken, setAuthToken } from '@/utils/request';

const route = useRoute();
const { locale } = useI18n({ useScope: 'global' });

const { projects, currentProjectId, loadProjects, selectProject } = useProjectStore();

const locales = [
  { value: 'zh-Hans', label: '简体中文' },
  { value: 'en', label: 'English' },
];

const elLocale = computed(() => ({ 'zh-Hans': zhCn, en: enLoc }[locale.value] || zhCn));

const themeOptions = [
  { value: 'light', label: '暖白' },
  { value: 'sage', label: '森林' },
  { value: 'ocean', label: '海洋' },
  { value: 'dark', label: '暗黑' },
];

const theme = ref('light');

// 访问令牌配置：仅当服务端设置了 DEVBOARD_TOKEN 时需要填写（保存在本机 localStorage）
const configToken = async () => {
  try {
    const { value } = await ElMessageBox.prompt(
      tGlobal('common.tokenPrompt'),
      tGlobal('common.tokenTitle'),
      { inputValue: getAuthToken(), inputPlaceholder: 'DEVBOARD_TOKEN', confirmButtonText: tGlobal('common.confirm'), cancelButtonText: tGlobal('common.cancel') },
    );
    setAuthToken(String(value || '').trim());
    location.reload();
  } catch { /* 取消 */ }
};
const tGlobal = (key) => locale.value === 'en' ? ({
  'common.token': 'Access token',
  'common.tokenTitle': 'Access token',
  'common.tokenPrompt': 'Enter DEVBOARD_TOKEN (leave empty to clear). The token is stored only in this browser.',
  'common.confirm': 'OK',
  'common.cancel': 'Cancel',
}[key] || key) : ({
  'common.token': '访问令牌',
  'common.tokenTitle': '访问令牌',
  'common.tokenPrompt': '请输入服务端 DEVBOARD_TOKEN（留空表示清除）。令牌只保存在本机浏览器。',
  'common.confirm': '确定',
  'common.cancel': '取消',
}[key] || key);

const applyTheme = (val) => {
  const html = document.documentElement;
  html.setAttribute('data-theme', val);
  if (val === 'dark') html.classList.add('dark');
  else html.classList.remove('dark');
  localStorage.setItem('devboard-theme', val);
};

const navItems = [
  { route: 'projects', icon: Folder, i18nKey: 'nav.projects' },
  { route: 'requirements', icon: Tickets, i18nKey: 'nav.requirements' },
  { route: 'plans', icon: Collection, i18nKey: 'nav.plans' },
  { route: 'bugs', icon: Warning, i18nKey: 'nav.bugs' },
  { route: 'library', icon: Reading, i18nKey: 'nav.library' },
  { route: 'scripts', icon: Cpu, i18nKey: 'nav.scripts' },
  { route: 'test-runs', icon: VideoPlay, i18nKey: 'nav.testRuns' },
  { route: 'sync', icon: Share, i18nKey: 'nav.cloudSync' },
  { route: 'ai-config', icon: Setting, i18nKey: 'nav.aiConfig' },
];

const onLocaleChange = (val) => {
  localStorage.setItem('devboard-locale', val);
  setLocale(val);
};

const onProjectChange = (val) => {
  selectProject(val);
};

const sidebarCollapsed = ref(false);
const toggleSidebar = () => { sidebarCollapsed.value = !sidebarCollapsed.value; };

onMounted(async () => {
  const saved = localStorage.getItem('devboard-theme') || 'light';
  theme.value = saved;
  applyTheme(saved);
  await loadProjects();
  // 首次使用令牌模式时，用令牌换取 HttpOnly Cookie（供图片/EventSource/日志新窗口复用）
  if (getAuthToken()) { try { await fetch('/api/projects', { headers: { Authorization: `Bearer ${getAuthToken()}` } }); } catch { /* ignore */ } }
});
</script>

<style>
.logo { display: flex; align-items: center; gap: 6px; }
.logo__mark { color: var(--accent); font-size: 16px; }
</style>
