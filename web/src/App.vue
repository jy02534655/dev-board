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
            <el-option v-for="opt in themeOptions" :key="opt.value" :label="opt.label" :value="opt.value" />
          </el-select>
          <el-button size="small" :icon="Key" text :title="$t('common.tokenTitle')" @click="configToken">{{ $t('common.token') }}</el-button>
          <a
            class="gh-link"
            href="https://github.com/jy02534655/dev-board"
            target="_blank"
            rel="noopener noreferrer"
            :title="$t('common.githubRepo')"
            aria-label="GitHub"
          >
            <svg class="gh-icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <path fill="currentColor" d="M12 2C6.48 2 2 6.58 2 12.25c0 4.53 2.87 8.37 6.84 9.73.5.1.68-.22.68-.49v-1.7c-2.78.62-3.37-1.35-3.37-1.35-.45-1.18-1.11-1.49-1.11-1.49-.91-.64.07-.63.07-.63 1 .07 1.53 1.05 1.53 1.05.89 1.56 2.34 1.11 2.91.85.09-.66.35-1.11.63-1.37-2.22-.26-4.56-1.14-4.56-5.07 0-1.12.39-2.03 1.03-2.75-.1-.26-.45-1.3.1-2.71 0 0 .84-.27 2.75 1.05A9.4 9.4 0 0 1 12 6.84c.85 0 1.71.12 2.51.34 1.91-1.32 2.75-1.05 2.75-1.05.55 1.41.2 2.45.1 2.71.64.72 1.03 1.63 1.03 2.75 0 3.94-2.34 4.81-4.57 5.06.36.32.68.94.68 1.9v2.82c0 .27.18.6.69.49A10.26 10.26 0 0 0 22 12.25C22 6.58 17.52 2 12 2Z" />
            </svg>
          </a>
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
              :title="item.displayName || $t(item.i18nKey)"
            >
              <el-icon class="nav-icon"><component :is="item.icon" /></el-icon>
              <span v-show="!sidebarCollapsed" class="nav-label">{{ item.displayName || $t(item.i18nKey) }}</span>
            </router-link>
          </nav>
        </aside>

        <main class="content">
          <!-- 后端不可用引导态：空列表 + 错误 toast 容易被误判为数据丢失，这里给出明确提示与重试入口 -->
          <div v-if="loadError" class="service-offline" role="alert">
            <el-icon class="service-offline__icon"><Warning /></el-icon>
            <div class="service-offline__body">
              <div class="service-offline__title">{{ $t('common.serviceOfflineTitle') }}</div>
              <div class="service-offline__desc">{{ $t('common.serviceOfflineDesc') }}</div>
            </div>
            <el-button type="primary" :loading="projectsLoading" @click="retryLoadProjects">{{ $t('common.retry') }}</el-button>
          </div>
          <router-view v-slot="{ Component }">
            <transition name="fade-page" mode="out-in">
              <keep-alive :max="4">
                <component :is="Component" />
              </keep-alive>
            </transition>
          </router-view>
        </main>
      </div>

      <!-- 浮动刷新按钮：列表页注册刷新函数后显示，点击重查当页数据 -->
      <el-tooltip v-if="pageRefresher" :content="$t('common.refreshPage')" placement="left">
        <el-button
          class="page-refresh-fab"
          type="primary"
          circle
          :loading="refreshing"
          @click="onRefreshPage"
        >
          <el-icon v-if="!refreshing"><Refresh /></el-icon>
        </el-button>
      </el-tooltip>
    </div>
  </el-config-provider>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessageBox } from 'element-plus';
import { useI18n } from 'vue-i18n';
import { Fold, Expand, Key, Refresh } from '@element-plus/icons-vue';
import { useActiveRefresher } from '@/composition/table/pageRefresh';
import { resolveNavOrder, ALL_NAV_ITEMS } from '@/navigation';
import { useNavConfig } from '@/composition/navStore';
import zhCn from 'element-plus/dist/locale/zh-cn.mjs';
import enLoc from 'element-plus/dist/locale/en.mjs';
import { setLocale } from '@/i18n';
import { useProjectStore } from '@/composition/projectStore';
import { getAuthToken, setAuthToken } from '@/utils/request';

const route = useRoute();
const { t, locale } = useI18n({ useScope: 'global' });

const { projects, currentProjectId, loadProjects, selectProject, loading: projectsLoading, loadError } = useProjectStore();
const retryLoadProjects = () => loadProjects(true);

const locales = computed(() => [
  { value: 'zh-Hans', label: t('common.langZh') },
  { value: 'en', label: t('common.langEn') },
]);

const elLocale = computed(() => ({ 'zh-Hans': zhCn, en: enLoc }[locale.value] || zhCn));

const themeOptions = computed(() => [
  { value: 'light', label: t('common.themeLight') },
  { value: 'sage', label: t('common.themeSage') },
  { value: 'ocean', label: t('common.themeOcean') },
  { value: 'dark', label: t('common.themeDark') },
]);

const theme = ref('light');
// 访问令牌配置：仅当服务端设置了 DEVBOARD_TOKEN 时需要填写（保存在本机 localStorage）
const configToken = async () => {
  try {
    const { value } = await ElMessageBox.prompt(
      t('common.tokenPrompt'),
      t('common.tokenTitle'),
      { inputValue: getAuthToken(), inputPlaceholder: 'DEVBOARD_TOKEN', confirmButtonText: t('common.confirm'), cancelButtonText: t('common.cancel') },
    );
    setAuthToken(String(value || '').trim());
    location.reload();
  } catch { /* 取消 */ }
};

const applyTheme = (val) => {
  const html = document.documentElement;
  html.setAttribute('data-theme', val);
  if (val === 'dark') html.classList.add('dark');
  else html.classList.remove('dark');
  localStorage.setItem('devboard-theme', val);
};

const { navConfig, loadNavConfig } = useNavConfig();

const navItems = computed(() => {
  const keys = resolveNavOrder(JSON.stringify(navConfig.value.order));
  return keys.map((key) => {
    const item = ALL_NAV_ITEMS[key];
    const custom = navConfig.value.names[key] || null;
    return { ...item, _key: key, displayName: custom };
  });
});

const onLocaleChange = (val) => {
  localStorage.setItem('devboard-locale', val);
  setLocale(val);
};

const onProjectChange = (val) => {
  selectProject(val);
};

const sidebarCollapsed = ref(false);
const toggleSidebar = () => { sidebarCollapsed.value = !sidebarCollapsed.value; };

// 浮动刷新按钮：调用当前列表页注册的刷新函数，等待完成期间展示 loading
const pageRefresher = useActiveRefresher();
const refreshing = ref(false);
const onRefreshPage = async () => {
  const fn = pageRefresher.value;
  if (!fn || refreshing.value) return;
  refreshing.value = true;
  try { await fn(); } finally { refreshing.value = false; }
};

onMounted(async () => {
  const saved = localStorage.getItem('devboard-theme') || 'light';
  theme.value = saved;
  applyTheme(saved);
  await loadProjects();
  // 加载菜单配置（名称覆盖 + 排序）
  loadNavConfig();
  // 首次使用令牌模式时，用令牌换取 HttpOnly Cookie（供图片/EventSource/日志新窗口复用）
  if (getAuthToken()) { try { await fetch('/api/projects', { headers: { Authorization: `Bearer ${getAuthToken()}` } }); } catch { /* ignore */ } }
});
</script>

<style>
.logo { display: flex; align-items: center; gap: 6px; }
.logo__mark { color: var(--accent); font-size: 16px; }
.gh-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  margin-left: 4px;
  border-radius: 6px;
  color: var(--text-secondary, #666);
  text-decoration: none;
  transition: color 0.2s, background-color 0.2s;
}
.gh-link:hover { color: var(--accent); background-color: var(--fill, rgba(0,0,0,0.05)); }
.gh-icon { display: block; }
.page-refresh-fab {
  position: fixed;
  right: 26px;
  bottom: 34px;
  z-index: 1800;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.18);
}
/* 双类选择器压过 Element Plus .el-button 基础样式（默认 height:32px + padding:8px 15px），
   避免宽高不一致被压扁成椭圆；锁死正圆尺寸与内边距 */
.el-button.page-refresh-fab {
  width: 44px;
  min-width: 44px;
  height: 44px;
  padding: 0;
  border-radius: 50%;
  font-size: 20px;
}
.service-offline {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 0 0 14px;
  padding: 14px 16px;
  border: 1px solid var(--warning, #e6a23c);
  border-radius: var(--radius, 8px);
  background: var(--bg-secondary, #fafafa);
}
.service-offline__icon { flex: none; font-size: 22px; color: var(--warning, #e6a23c); }
.service-offline__body { flex: 1; min-width: 0; }
.service-offline__title { font-size: 14px; font-weight: 600; color: var(--text-primary, #1f2937); margin-bottom: 2px; }
.service-offline__desc { font-size: 12px; color: var(--text-secondary, #6b7280); line-height: 1.5; }
</style>
