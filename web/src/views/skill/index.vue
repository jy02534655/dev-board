<!-- views/skill/index.vue — Skill 管理页（仅当前项目）：项目 Skill 列表 + 详情 + 安装/日志弹窗 -->
<template>
  <div class="page-view skill-page">
    <SplitLayout left-width="380px">
      <template #left>
        <div class="panel-left">
          <!-- 当前项目（跟随顶部项目选择器） -->
          <div class="project-bar">
            <template v-if="currentProject">
              <el-icon class="project-bar-icon"><FolderOpened /></el-icon>
              <div class="project-bar-text">
                <span class="project-name" :title="currentProject.name">{{ currentProject.name }}</span>
                <span class="project-path mono" :title="currentProject.path">{{ currentProject.path }}</span>
              </div>
            </template>
            <span v-else class="project-none">{{ $t('skill.noCurrentProject') }}</span>
          </div>

          <div class="toolbar">
            <el-button size="small" type="primary" :icon="Plus" :disabled="!currentProject" @click="openInstall">{{ $t('skill.install') }}</el-button>
            <el-button size="small" plain :icon="Refresh" :loading="discovering" :disabled="!currentProject" @click="onDiscover">{{ $t('skill.discover') }}</el-button>
            <el-button size="small" plain :icon="List" @click="openLog">{{ $t('skill.viewLog') }}</el-button>
            <el-button size="small" plain type="danger" :icon="Delete" @click="onClearLog">{{ $t('skill.clearLog') }}</el-button>
          </div>

          <el-input v-model="search" :placeholder="$t('skill.searchPlaceholder')" clearable size="small" />

          <div v-loading="loading" class="scroll-list">
            <div
              v-for="s in filteredSkills"
              :key="s.id"
              :class="['list-item', { active: selectedId === s.id }]"
              @click="selectSkill(s)"
            >
              <div class="item-main">
                <span class="item-name">{{ displayName(s) }}</span>
                <el-tag v-for="tag in (s.tags || [])" :key="tag" size="small" type="warning" effect="plain">{{ tag }}</el-tag>
                <el-tag size="small" :type="s.source === 'local' ? 'success' : 'primary'" effect="light">{{ sourceName(s.source) }}</el-tag>
              </div>
              <div v-if="s.description" class="item-sub">{{ s.description }}</div>
            </div>
            <BrandEmpty
              v-if="!loading && filteredSkills.length === 0"
              :text="search ? $t('skill.noMatch') : $t('skill.noSkill')"
              :hint="search || !currentProject ? '' : $t('skill.emptyHint')"
            />
          </div>
        </div>
      </template>

      <template #right>
        <SkillDetail
          :skill="selectedSkill"
          @refresh="loadSkills"
          @open-update="onOpenUpdate"
        />
      </template>
    </SplitLayout>

    <InstallDialog ref="installRef" :current-project="currentProject" :proxies="proxies" @success="loadSkills" />

    <!-- 安装日志 -->
    <el-dialog v-model="logVisible" :title="$t('skill.installLog')" width="760px" top="8vh">
      <div class="log-box">
        <pre v-if="logText" class="log-text">{{ logText }}</pre>
        <BrandEmpty v-else :text="$t('skill.noLog')" />
      </div>
      <template #footer>
        <el-button @click="logVisible = false">{{ $t('skill.close') }}</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, computed, watch, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Plus, Refresh, List, Delete, FolderOpened } from '@element-plus/icons-vue';
import { listProjectSkills, discoverSkills, getInstallLog, clearInstallLog } from '@/api/skill';
import { listProxies } from '@/api/proxy';
import { useProjectStore } from '@/composition/projectStore';
import SplitLayout from '@/components/layout/SplitLayout.vue';
import BrandEmpty from '@/components/brand/BrandEmpty.vue';
import InstallDialog from './install.vue';
import SkillDetail from './detail.vue';

const { t } = useI18n({ useScope: 'global' });
const { currentProjectId, currentProject, loadProjects } = useProjectStore();

const skills = ref([]);
const proxies = ref([]);
const loading = ref(false);
const discovering = ref(false);
const search = ref('');
const selectedId = ref(null);
const installRef = ref(null);
const logVisible = ref(false);
const logText = ref('');

const displayName = (s) => s.alias || s.name || s.slug;
const sourceName = (source) => {
  const key = `skill.source.${source || 'local'}`;
  const label = t(key);
  return label === key ? (source || 'local') : label;
};

const filteredSkills = computed(() => {
  const q = search.value.trim().toLowerCase();
  if (!q) return skills.value;
  return skills.value.filter((s) => [s.alias, s.name, s.slug, s.remark, s.description, ...(s.tags || [])]
    .join(' ').toLowerCase().includes(q));
});

const selectedSkill = computed(() => {
  if (!selectedId.value) return null;
  return skills.value.find((s) => s.id === selectedId.value) || null;
});

const loadSkills = async () => {
  const pid = currentProjectId.value;
  if (!pid) {
    skills.value = [];
    selectedId.value = null;
    return;
  }
  loading.value = true;
  try {
    const list = await listProjectSkills(pid);
    skills.value = Array.isArray(list) ? list : [];
    if (selectedId.value && !skills.value.some((s) => s.id === selectedId.value)) selectedId.value = null;
  } catch {
    skills.value = [];
  } finally {
    loading.value = false;
  }
};

// 顶部项目切换时刷新当前项目的 Skill 列表
watch(currentProjectId, () => {
  selectedId.value = null;
  loadSkills();
});

const selectSkill = (s) => {
  selectedId.value = s.id;
};

const openInstall = () => {
  if (!currentProject.value) return;
  installRef.value?.openInstall();
};

const onOpenUpdate = (skill) => {
  installRef.value?.openUpdate(skill);
};

const onDiscover = async () => {
  if (!currentProjectId.value) return;
  discovering.value = true;
  try {
    const res = await discoverSkills({ projectId: currentProjectId.value });
    const found = res?.found || 0;
    const added = res?.added || 0;
    if (added > 0) ElMessage.success(t('skill.discoverSuccess', { found, added }));
    else ElMessage.info(t('skill.discoverNone'));
    await loadSkills();
  } catch { /* 请求层已提示 */ } finally {
    discovering.value = false;
  }
};

const openLog = async () => {
  logVisible.value = true;
  try {
    const text = await getInstallLog();
    logText.value = typeof text === 'string' ? text : '';
  } catch { logText.value = ''; }
};

const onClearLog = async () => {
  try {
    await ElMessageBox.confirm(t('skill.confirmClearLog'), t('common.confirm_delete'), { type: 'warning' });
  } catch { return; }
  try {
    await clearInstallLog();
    logText.value = '';
    ElMessage.success(t('message.deleteSuccess'));
  } catch { /* 请求层已提示 */ }
};

onMounted(async () => {
  await Promise.all([
    loadProjects(),
    loadSkills(),
    listProxies().then((list) => { proxies.value = Array.isArray(list) ? list : []; }).catch(() => { proxies.value = []; }),
  ]);
});
</script>

<style scoped>
.skill-page {
  flex: 1;
  min-height: 0;
  overflow: hidden;
}
.panel-left {
  display: flex;
  flex-direction: column;
  gap: 8px;
  height: 100%;
  min-height: 0;
  padding: 12px;
  border-right: 1px solid var(--border);
  box-sizing: border-box;
}
.project-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  background: var(--el-fill-color-light);
  border-left: 3px solid var(--el-color-primary);
  border-radius: 4px;
  font-size: 12px;
}
.project-bar-icon {
  color: var(--el-color-primary);
  font-size: 16px;
  flex-shrink: 0;
}
.project-bar-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 2px;
}
.project-name {
  font-weight: 600;
  font-size: 13px;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.project-path {
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.project-none {
  color: var(--text-secondary);
}
.mono {
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
}
.toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}
.scroll-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-top: 4px;
}
.list-item {
  padding: 8px 10px;
  border-radius: 6px;
  border: 1px solid transparent;
  cursor: pointer;
  transition: background 0.15s ease;
}
.list-item:hover {
  background: var(--el-fill-color-light);
}
.list-item.active {
  background: var(--el-color-primary-light-9);
  border-color: var(--el-color-primary-light-5);
}
.item-main {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.item-name {
  font-weight: 600;
  font-size: 13px;
  color: var(--text-primary);
  word-break: break-all;
}
.item-sub {
  margin-top: 4px;
  font-size: 12px;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.log-box {
  max-height: 60vh;
  overflow: auto;
  background: var(--el-fill-color-light);
  border-radius: 6px;
  padding: 10px 12px;
}
.log-text {
  margin: 0;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-all;
}
</style>
