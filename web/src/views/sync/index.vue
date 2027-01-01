<!-- index.vue — 云端同步：全部项目卡片网格 + 全部同步 + 同步记录 -->
<template>
  <div class="page-view">
    <div class="page-section">
      <div class="section-header">
        <span class="section-title">{{ $t('sync.pageTitle') }}</span>
        <span class="section-count">{{ projects.length }}</span>
      </div>
      <div class="section-actions">
        <el-button type="primary" size="small" :loading="syncingAll" :disabled="!projects.length" @click="syncAll">
          <el-icon><Refresh /></el-icon>{{ $t('sync.syncAll') }}
        </el-button>
        <el-button size="small" @click="load">{{ $t('common.refresh') }}</el-button>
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
            <div class="sync-card__rows">
              <div class="sync-row">
                <span class="sync-row__label">{{ $t('sync.provider') }}</span>
                <el-tag v-if="states[p.id]?.provider" size="small" effect="plain">{{ states[p.id].provider }}</el-tag>
                <el-tag v-else size="small" type="info" effect="plain">{{ $t('sync.notConfigured') }}</el-tag>
              </div>
              <div class="sync-row">
                <span class="sync-row__label">{{ $t('sync.lastSync') }}</span>
                <span class="sync-row__value">{{ states[p.id]?.last_sync_at ? formatFull(states[p.id].last_sync_at) : $t('sync.never') }}</span>
              </div>
              <div class="sync-row">
                <span class="sync-row__label">{{ $t('sync.lastStatus') }}</span>
                <el-tag v-if="states[p.id]?.last_status" size="small" :type="tagType(states[p.id].last_status)">{{ tagText(states[p.id].last_status) }}</el-tag>
                <el-tag v-else size="small" type="info" effect="plain">—</el-tag>
              </div>
            </div>
            <div v-if="states[p.id]?.last_error" class="sync-card__error">{{ states[p.id].last_error }}</div>
            <div class="sync-card__footer">
              <el-button size="small" link type="primary" @click="openLog(p.id)">{{ $t('sync.openLog') }}</el-button>
              <el-button v-if="states[p.id]?.pending_conflicts" size="small" type="warning" @click="openConflict(p.id)">
                <el-icon><Warning /></el-icon>{{ $t('sync.mergeConflict', { n: states[p.id].pending_conflicts }) }}
              </el-button>
              <el-button v-if="states[p.id]?.provider" size="small" type="success" :loading="syncingId === p.id" @click="syncOne(p)">
                  <el-icon><Refresh /></el-icon>{{ $t('sync.syncNow') }}
                </el-button>
              <el-button v-if="states[p.id]?.provider" size="small" type="warning" :loading="restoringId === p.id" @click="restoreOne(p)">
                  <el-icon><Download /></el-icon>{{ $t('sync.restore') }}
                </el-button>
              <el-button size="small" type="primary" @click="openDialog(p.id)">{{ $t('sync.openSettings') }}</el-button>
            </div>
          </el-card>
        </div>
      </div>
    </div>

    <SyncDialog ref="dialogRef" @synced="load" />
    <SyncLogDialog ref="logRef" />
    <SyncProgressDialog ref="progressRef" @done="onSyncDone" />
    <SyncConflictDialog ref="conflictRef" @resolved="onConflictsResolved" />
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { Refresh, Download, Warning } from '@element-plus/icons-vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { getAllProjects } from '@/api/project';
import { getSyncState, syncNow, restoreFromCloud } from '@/api/sync';
import { useProjectStore } from '@/composition/projectStore';
import SyncDialog from '@/components/sync/SyncDialog.vue';
import SyncLogDialog from '@/components/sync/SyncLogDialog.vue';
import SyncProgressDialog from '@/components/sync/SyncProgressDialog.vue';
import SyncConflictDialog from '@/components/sync/SyncConflictDialog.vue';
import BrandEmpty from '@/components/brand/BrandEmpty.vue';
import CopyId from '@/components/CopyId.vue';

const { t } = useI18n({ useScope: 'global' });
const { currentProjectId } = useProjectStore();

const projects = ref([]);
const states = ref({});
const loading = ref(false);
const syncingAll = ref(false);
const syncingId = ref('');
const restoringId = ref('');
const dialogRef = ref(null);
const logRef = ref(null);
const progressRef = ref(null);
const conflictRef = ref(null);
const conflictProjectId = ref('');

const tagType = (status) => ({ ok: 'success', error: 'danger', conflict: 'warning', configured: 'info' }[status] || 'info');
const tagText = (status) => ({
  ok: t('sync.tagOk'), error: t('sync.tagError'), conflict: t('sync.tagConflict'), configured: t('sync.tagConfigured'),
}[status] || status);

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
const openLog = (pid) => { logRef.value?.showDialog(pid); };
const openConflict = (pid) => {
  conflictProjectId.value = pid;
  conflictRef.value?.showDialog(pid);
};

// 单项目立即同步（卡片按钮）：流式进度弹窗，完成后刷新；若有冲突转手动合并弹窗
const syncOne = (p) => {
  syncingId.value = p.id;
  progressRef.value?.showDialog(p.id, states.value[p.id]?.provider || '');
};

const onSyncDone = async (data) => {
  const pid = syncingId.value; // 冲突弹窗必须打开到刚同步的项目，而不是当前选中项目
  syncingId.value = '';
  if (data?.conflicts?.length) {
    openConflict(pid);
    return;
  }
  ElMessage.success(t('sync.syncDone'));
  await load();
};

// 冲突处理完：全部解决后自动同步一次，把本地定版结果推到云端
const onConflictsResolved = async ({ remaining } = {}) => {
  const pid = conflictProjectId.value;
  await load();
  if (remaining) return;
  const p = projects.value.find((x) => x.id === pid);
  if (p && states.value[pid]?.provider) {
    ElMessage.info(t('sync.syncAfterMerge'));
    syncingId.value = pid;
    progressRef.value?.showDialog(pid, states.value[pid]?.provider || '');
  }
};

// 单项目从云端恢复（卡片按钮，需二次确认）
const restoreOne = async (p) => {
  try {
    await ElMessageBox.confirm(
      t('sync.restoreConfirm'),
      t('sync.restore'),
      { type: 'warning', confirmButtonText: t('sync.restore'), cancelButtonText: t('common.cancel') },
    );
  } catch { return; /* 用户取消 */ }
  restoringId.value = p.id;
  try {
    await restoreFromCloud(p.id);
    ElMessage.success(t('sync.restoreDone'));
    await load();
  } catch { /* 错误已由 request 层提示 */ } finally { restoringId.value = ''; }
};

// 全部同步：逐个项目同步（未配置的项目会返回提示，不中断整体）
const syncAll = async () => {
  syncingAll.value = true;
  const results = [];
  try {
    for (const p of projects.value) {
      try {
        const r = await syncNow(p.id);
        results.push({ name: p.name, ok: true, data: r });
      } catch (e) {
        results.push({ name: p.name, ok: false, error: e?.message || String(e) });
      }
    }
    const okCount = results.filter((r) => r.ok).length;
    ElMessage.success(t('sync.syncAllDone', { ok: okCount, total: results.length }));
    await load();
  } finally { syncingAll.value = false; }
};

onMounted(load);
</script>

<style scoped>
.sync-card { display: flex; flex-direction: column; }
.sync-card__head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 4px; }
.sync-card__name { font-size: 14px; font-weight: 600; color: var(--text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; min-width: 0; }
.sync-card__id { font-size: 12px; color: var(--text-secondary); margin-bottom: 12px; }
.sync-card__rows { display: flex; flex-direction: column; gap: 8px; margin-bottom: 12px; }
.sync-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; color: var(--text-secondary); }
.sync-row__label { color: var(--text-tertiary); flex: none; }
.sync-row__value { text-align: right; }
.sync-card__error {
  font-size: 12px; color: var(--el-color-danger); line-height: 1.5;
  margin-top: 10px; margin-bottom: 12px; padding: 6px 8px; border-radius: 4px;
  background: color-mix(in srgb, var(--el-color-danger) 7%, transparent);
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
  word-break: break-all;
}
.sync-card__footer { display: flex; align-items: center; justify-content: flex-end; gap: 8px; margin-top: auto; padding-top: 12px; border-top: 1px dashed var(--border); }
.sync-card__footer .el-button + .el-button { margin-left: 0; }
</style>
