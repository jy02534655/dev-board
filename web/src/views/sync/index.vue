<!-- index.vue — 云端同步：当前项目状态卡片 + 全部项目卡片网格 -->
<template>
  <div class="page-view">
    <div class="page-section">
      <div class="section-header">
        <span class="section-title">{{ $t('sync.pageTitle') }}</span>
      </div>

      <!-- 当前项目 -->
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
            <el-tag v-if="state.last_status" size="small" :type="tagType(state.last_status)">{{ tagText(state.last_status) }}</el-tag>
            <span v-else>—</span>
          </el-descriptions-item>
          <el-descriptions-item :label="$t('sync.lastError')">
            <span v-if="state.last_error">{{ state.last_error }}</span>
            <span v-else>—</span>
          </el-descriptions-item>
        </el-descriptions>
        <div v-else class="current-empty">{{ $t('sync.noProject') }}</div>
      </el-card>

      <!-- 全部项目（卡片网格） -->
      <div class="section-header sync-list-head">
        <span class="section-title">{{ $t('sync.allProjects') }}</span>
      </div>
      <div v-loading="loading">
        <BrandEmpty v-if="projects.length === 0 && !loading" :text="$t('sync.allProjects')" :hint="$t('project.emptyHint')" />
        <div v-else class="card-grid">
          <el-card v-for="p in projects" :key="p.id" shadow="hover" class="sync-card">
            <div class="sync-card__head">
              <span class="sync-card__name" :title="p.name">{{ p.name }}</span>
              <el-tag v-if="p.id === currentProjectId" size="small" type="success" effect="light">{{ $t('project.card.current') }}</el-tag>
            </div>
            <div class="sync-card__id mono"><CopyId :text="p.id" /></div>
            <div class="sync-card__meta">
              <span class="sync-card__label">{{ $t('sync.provider') }}</span>
              <el-tag v-if="states[p.id]?.provider" size="small" effect="plain">{{ states[p.id].provider }}</el-tag>
              <span v-else class="muted">{{ $t('sync.notConfigured') }}</span>
            </div>
            <div class="sync-card__meta">
              <span class="sync-card__label">{{ $t('sync.lastSync') }}</span>
              <span>{{ states[p.id]?.last_sync_at ? formatFull(states[p.id].last_sync_at) : $t('sync.never') }}</span>
            </div>
            <div class="sync-card__meta">
              <span class="sync-card__label">{{ $t('sync.lastStatus') }}</span>
              <el-tag v-if="states[p.id]?.last_status" size="small" :type="tagType(states[p.id].last_status)">{{ tagText(states[p.id].last_status) }}</el-tag>
              <span v-else class="muted">—</span>
            </div>
            <div v-if="states[p.id]?.last_error" class="sync-card__error">{{ states[p.id].last_error }}</div>
            <div class="sync-card__footer">
              <el-button size="small" type="primary" @click="openDialog(p.id)">{{ $t('sync.openSettings') }}</el-button>
            </div>
          </el-card>
        </div>
      </div>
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
import BrandEmpty from '@/components/brand/BrandEmpty.vue';
import CopyId from '@/components/CopyId.vue';

const { t } = useI18n({ useScope: 'global' });
const { currentProjectId } = useProjectStore();

const projects = ref([]);
const states = ref({});
const loading = ref(false);
const dialogRef = ref(null);

const currentName = computed(() => projects.value.find((p) => p.id === currentProjectId.value)?.name || '');
const state = computed(() => (currentProjectId.value ? states.value[currentProjectId.value] : null));

const tagType = (status) => ({ ok: 'success', error: 'danger', configured: 'info' }[status] || 'info');
const tagText = (status) => ({ ok: t('sync.tagOk'), error: t('sync.tagError'), configured: t('sync.tagConfigured') }[status] || status);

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
.current-card { margin-bottom: 18px; }
.current-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
.current-name { font-size: 16px; font-weight: 600; color: var(--text-primary); }
.current-sub { font-size: 12px; color: var(--text-tertiary); margin-top: 2px; }
.current-state { margin-top: 4px; }
.current-empty { color: var(--text-tertiary); font-size: 13px; }
.sync-list-head { margin-top: 4px; }
.sync-card { display: flex; flex-direction: column; }
.sync-card__head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 6px; }
.sync-card__name { font-size: 14px; font-weight: 600; color: var(--text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sync-card__id { font-size: 12px; color: var(--text-secondary); margin-bottom: 10px; }
.sync-card__meta { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; color: var(--text-secondary); margin-bottom: 8px; }
.sync-card__label { color: var(--text-tertiary); flex: none; }
.sync-card__error { font-size: 12px; color: var(--el-color-danger); margin-top: -2px; margin-bottom: 8px; word-break: break-all; }
.sync-card__footer { display: flex; align-items: center; justify-content: flex-end; margin-top: auto; padding-top: 10px; border-top: 1px dashed var(--border); }
.muted { color: var(--text-tertiary); font-size: 12px; }
</style>
