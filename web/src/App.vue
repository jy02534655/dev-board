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
import { useI18n } from 'vue-i18n';
import { Folder, Collection, Warning, Cpu, VideoPlay, Reading, Fold, Expand, Setting } from '@element-plus/icons-vue';
import zhCn from 'element-plus/dist/locale/zh-cn.mjs';
import enLoc from 'element-plus/dist/locale/en.mjs';
import { setLocale } from '@/i18n';
import { useProjectStore } from '@/composition/projectStore';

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

const applyTheme = (val) => {
  const html = document.documentElement;
  html.setAttribute('data-theme', val);
  if (val === 'dark') html.classList.add('dark');
  else html.classList.remove('dark');
  localStorage.setItem('devboard-theme', val);
};

const navItems = [
  { route: 'projects', icon: Folder, i18nKey: 'nav.projects' },
  { route: 'plans', icon: Collection, i18nKey: 'nav.plans' },
  { route: 'bugs', icon: Warning, i18nKey: 'nav.bugs' },
  { route: 'scripts', icon: Cpu, i18nKey: 'nav.scripts' },
  { route: 'test-runs', icon: VideoPlay, i18nKey: 'nav.testRuns' },
  { route: 'library', icon: Reading, i18nKey: 'nav.library' },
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
});
</script>

<style>
.logo { display: flex; align-items: center; gap: 6px; }
.logo__mark { color: var(--accent); font-size: 16px; }
</style>
