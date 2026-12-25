<!-- index.vue — 云端同步：项目同步状态总览 + 打开同步设置 -->
<template>
  <div class="page-view">
    <div class="page-section">
      <div class="section-header">
        <span class="section-title">{{ $t('sync.pageTitle') }}</span>
      </div>

      <el-card shadow="never" class="current-card">
        <div class="current-head">
          <div>
            <div class="current-name">{{ currentName || $t('sync.noProject') }}</div>
            <div class="current-sub">{{ $t('sync.currentProject') }}</div>
          </div>
          <el-button type="primary" size="small" :disabled="!currentProjectId" @click="openDialog(currentProjectId)">
            <el-icon><Share /></el-icon>{{ $t('sync.openSettings') }}
          </el-button>
        </div>
        <el-descriptions v-if="state" :column="2" border size="small" class="current-state">
          <el-descriptions-item :label="$t('sync.provider')">
            {{ state.provider || $t('sync.notConfigured') }}
          </el-descriptions-item>
          <el-descriptions-item :label="$t('sync.lastSync')">
            {{ state.last_sync_at ? formatFull(state.last_sync_at) : $t('sync.never') }}
          </el-descriptions-item>
          <el-descriptions-item :label="$t('sync.lastStatus')">
            <el-tag v-if="state.last_status" size="small" :type="tagType">{{ tagText }}</el-tag>
            <span v-else>—</span>
          </el-descriptions-item>
          <el-descriptions-item :label="$t('sync.lastError')">
            <span v-if="state.last_error">{{ state.last_error }}</span>
            <span v-else>—</span>
          </el-descriptions-item>
        </el-descriptions>
        <div v-else class="current-empty">{{ $t('sync.noProject') }}</div>
      </el-card>

      <el-card shadow="never" class="list-card">
        <div class="list-head">
          <span class="list-title">{{ $t('sync.allProjects') }}</span>
          <el-button size="small" link @click="load">{{ $t('common.refresh') }}</el-button>
        </div>
        <el-table :data="projects" v-loading="loading" size="small">
          <el-table-column :label="$t('project.name')" min-width="200" show-overflow-tooltip>
            <template #default="{ row }">
              <span>{{ row.name }}</span>
              <el-tag v-if="row.id === currentProjectId" size="small" type="success" effect="light" style="margin-left:8px">{{ $t('project.card.current') }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column :label="$t('sync.provider')" width="160">
            <template #default="{ row }">
              <el-tag v-if="states[row.id]?.provider" size="small" effect="plain">{{ states[row.id].provider }}</el-tag>
              <span v-else class="muted">{{ $t('sync.notConfigured') }}</span>
            </template>
          </el-table-column>
          <el-table-column :label="$t('sync.lastSync')" width="180">
            <template #default="{ row }">
              {{ states[row.id]?.last_sync_at ? formatFull(states[row.id].last_sync_at) : $t('sync.never') }}
            </template>
          </el-table-column>
          <el-table-column :label="$t('common.actions')" width="140">
            <template #default="{ row }">
              <el-button size="small" link type="primary" @click="openDialog(row.id)">{{ $t('sync.openSettings') }}</el-button>
            </template>
          </el-table-column>
        </el-table>
      </el-card>
    </div>

    <SyncDialog ref="dialogRef" />
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { Share } from '@element-plus/icons-vue';
import { getAllProjects } from '@/api/project';
import { getSyncState } from '@/api/sync';
import { useProjectStore } from '@/composition/projectStore';
import SyncDialog from '@/components/sync/SyncDialog.vue';

const { t } = useI18n({ useScope: 'global' });
const { currentProjectId } = useProjectStore();

const projects = ref([]);
const states = ref({});
const loading = ref(false);
const dialogRef = ref(null);

const currentName = computed(() => projects.value.find((p) => p.id === currentProjectId.value)?.name || '');
const state = computed(() => (currentProjectId.value ? states.value[currentProjectId.value] : null));
const tagType = computed(() => ({ ok: 'success', error: 'danger', configured: 'info' }[state.value?.last_status] || 'info'));
const tagText = computed(() => ({ ok: t('sync.tagOk'), error: t('sync.tagError'), configured: t('sync.tagConfigured') }[state.value?.last_status] || state.value?.last_status));

const formatFull = (iso) => {
  try { return new Date(iso).toLocaleString('zh-CN', { hour12: false }); } catch { return iso; }
};

const load = async () => {
  loading.value = true;
  try {
    projects.value = await getAllProjects() || [];
    const entries = await Promise.all(projects.value.map(async (p) => {
      try {
        const s = await getSyncState(p.id);
        return [p.id, s || {}];
      } catch { return [p.id, {}]; }
    }));
    states.value = Object.fromEntries(entries);
  } finally { loading.value = false; }
};

const openDialog = (pid) => { dialogRef.value?.showDialog(pid); };

onMounted(load);
</script>

<style scoped>
.current-card { margin-bottom: 14px; }
.current-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
.current-name { font-size: 16px; font-weight: 600; color: var(--text-primary); }
.current-sub { font-size: 12px; color: var(--text-tertiary); margin-top: 2px; }
.current-state { margin-top: 4px; }
.current-empty { color: var(--text-tertiary); font-size: 13px; }
.list-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
.list-title { font-size: 13px; font-weight: 600; color: var(--text-primary); }
.muted { color: var(--text-tertiary); font-size: 12px; }
</style>
