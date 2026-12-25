<!-- index.vue — 菜单管理：拖拽调整左侧导航排序 -->
<template>
  <div class="menumgr-page">
    <div class="menumgr-header">
      <h2 class="section-title">{{ $t('menuManage.title') }}</h2>
      <p class="section-desc">{{ $t('menuManage.desc') }}</p>
    </div>

    <div class="menumgr-toolbar">
      <el-button size="small" @click="resetOrder">{{ $t('menuManage.reset') }}</el-button>
    </div>

    <el-table :data="menuList" row-key="route" border>
      <el-table-column :label="$t('menuManage.currentOrder')" width="60" align="center">
        <template #default="{ $index }">{{ $index + 1 }}</template>
      </el-table-column>
      <el-table-column :label="$t('menuManage.dragHint')" width="50" align="center">
        <template #default>
          <el-icon class="drag-handle"><Rank /></el-icon>
        </template>
      </el-table-column>
      <el-table-column :label="$t('common.name')" min-width="200">
        <template #default="{ row }">
          <el-icon class="row-icon"><component :is="row.icon" /></el-icon>
          <span class="row-label">{{ $t(row.i18nKey) }}</span>
        </template>
      </el-table-column>
      <el-table-column :label="$t('common.actions')" width="120" align="center">
        <template #default="{ $index }">
          <el-button size="small" :disabled="$index === 0" @click="moveUp($index)">↑</el-button>
          <el-button size="small" :disabled="$index === menuList.length - 1" @click="moveDown($index)">↓</el-button>
        </template>
      </el-table-column>
    </el-table>

    <p class="menumgr-hint">{{ $t('menuManage.desc') }}</p>
  </div>
</template>

<script setup>
import { ref, onMounted, markRaw } from 'vue';
import { Rank, Folder, Tickets, Collection, Warning, Reading, PriceTag, Cpu, VideoPlay, Share, Key, Setting, Menu } from '@element-plus/icons-vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { useI18n } from 'vue-i18n';

const { t } = useI18n();

const DEFAULT_NAV_ORDER = [
  'projects', 'requirements', 'plans', 'bugs', 'library',
  'categories', 'scripts', 'test-runs', 'sync', 'constraints',
  'ai-config', 'menu-manage',
];

const ALL_NAV_ITEMS = {
  projects:    { route: 'projects',    icon: markRaw(Folder),     i18nKey: 'nav.projects' },
  requirements:{ route: 'requirements',icon: markRaw(Tickets),   i18nKey: 'nav.requirements' },
  plans:       { route: 'plans',       icon: markRaw(Collection), i18nKey: 'nav.plans' },
  bugs:        { route: 'bugs',        icon: markRaw(Warning),    i18nKey: 'nav.bugs' },
  library:     { route: 'library',     icon: markRaw(Reading),    i18nKey: 'nav.library' },
  categories:  { route: 'categories',  icon: markRaw(PriceTag),   i18nKey: 'nav.categories' },
  scripts:     { route: 'scripts',     icon: markRaw(Cpu),        i18nKey: 'nav.scripts' },
  'test-runs': { route: 'test-runs',  icon: markRaw(VideoPlay),  i18nKey: 'nav.testRuns' },
  sync:        { route: 'sync',        icon: markRaw(Share),      i18nKey: 'nav.cloudSync' },
  constraints: { route: 'constraints', icon: markRaw(Key),        i18nKey: 'nav.constraints' },
  'ai-config': { route: 'ai-config',   icon: markRaw(Setting),    i18nKey: 'nav.aiConfig' },
  'menu-manage':{ route: 'menu-manage',icon: markRaw(Menu),      i18nKey: 'nav.menuManage' },
};

const menuList = ref([]);

const loadOrder = () => {
  const saved = localStorage.getItem('devboard-nav-order');
  const order = saved ? JSON.parse(saved) : DEFAULT_NAV_ORDER;
  const fullOrder = [...order];
  for (const key of DEFAULT_NAV_ORDER) {
    if (!fullOrder.includes(key)) fullOrder.push(key);
  }
  menuList.value = fullOrder.map(key => ({ ...ALL_NAV_ITEMS[key], _key: key }));
};

const saveOrder = () => {
  const order = menuList.value.map(item => item._key);
  localStorage.setItem('devboard-nav-order', JSON.stringify(order));
  ElMessage.success(t('menuManage.saved'));
};

const moveUp = (index) => {
  if (index === 0) return;
  const list = menuList.value;
  [list[index - 1], list[index]] = [list[index], list[index - 1]];
  saveOrder();
};

const moveDown = (index) => {
  if (index === menuList.value.length - 1) return;
  const list = menuList.value;
  [list[index], list[index + 1]] = [list[index + 1], list[index]];
  saveOrder();
};

const resetOrder = async () => {
  try {
    await ElMessageBox.confirm(t('menuManage.resetConfirm'), t('common.confirm'), { type: 'warning' });
  } catch { return; }
  localStorage.removeItem('devboard-nav-order');
  loadOrder();
  ElMessage.success(t('menuManage.resetDone'));
};

onMounted(loadOrder);
</script>

<style scoped>
.menumgr-page {
  padding: 20px;
}
.menumgr-header {
  margin-bottom: 16px;
}
.section-title {
  font-size: 20px;
  font-weight: 600;
  margin: 0 0 6px;
}
.section-desc {
  font-size: 13px;
  color: var(--el-text-color-secondary);
  margin: 0;
}
.menumgr-toolbar {
  margin-bottom: 12px;
}
.drag-handle {
  cursor: grab;
  font-size: 18px;
  color: var(--el-text-color-secondary);
}
.row-icon {
  margin-right: 8px;
  font-size: 16px;
}
.row-label {
  vertical-align: middle;
}
.menumgr-hint {
  margin-top: 12px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
</style>
