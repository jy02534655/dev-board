<!-- index.vue — 约束管理（独立一级模块，需求 REQ-CONSMGR-002）
     左栏：权威约束（版本 + 「一~八」节标题）+ 各项目通用托管块状态与同步
     右栏：项目自定义约束编辑器（写入项目 AGENTS.md 独立托管块 dev-board:custom-constraints） -->
<template>
  <div v-loading="loading" class="page-view cons-page">
    <div class="cons-grid">
      <!-- 左栏：通用约束状态与同步 -->
      <div class="page-section cons-left">
        <div class="section-header">
          <span class="section-title">{{ $t('constraints.commonTitle') }}</span>
        </div>

        <div class="cons-head">
          <div class="cons-ver">
            <span class="cons-ver__label">{{ $t('constraints.authorityVersion') }}</span>
            <el-tag size="small" effect="dark" type="primary" class="mono">{{ authorityVersion || '—' }}</el-tag>
          </div>
          <div class="cons-counts" v-if="statusData">
            <span class="cons-count cons-count--ok">{{ $t('constraints.countLatest', { n: statusData.latest }) }}</span>
            <span class="cons-count cons-count--bad" v-if="statusData.outdated > 0">{{ $t('constraints.countOutdated', { n: statusData.outdated }) }}</span>
          </div>
          <div class="cons-head__ops">
            <el-button size="small" @click="fetchStatus()">{{ $t('common.refresh') }}</el-button>
            <el-button size="small" type="primary" :loading="syncing === true" :disabled="!statusData || statusData.outdated === 0" @click="syncAll(false)">
              {{ $t('constraints.syncAll') }}
            </el-button>
          </div>
        </div>

        <!-- 权威节标题预览（一 ~ 八） -->
        <div class="cons-sections" v-if="statusData?.section_titles?.length">
          <span class="cons-sections__label">{{ $t('constraints.sectionsLabel') }}</span>
          <el-tag v-for="s in statusData.section_titles" :key="s" size="small" type="info" effect="plain" class="cons-section-tag">{{ shortTitle(s) }}</el-tag>
        </div>

        <!-- 项目托管块状态列表 -->
        <el-table :data="rows" size="small" class="cons-table">
          <el-table-column :label="$t('common.name')" min-width="150">
            <template #default="{ row }">
              <span>{{ row.name }}</span>
              <el-tag v-if="row.kind === 'self'" size="small" type="warning" effect="plain" class="cons-kind-tag">{{ $t('constraints.kindSelf') }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column :label="$t('constraints.blockVersion')" width="112">
            <template #default="{ row }"><span class="mono">{{ row.block_version || '—' }}</span></template>
          </el-table-column>
          <el-table-column :label="$t('common.status')" width="118">
            <template #default="{ row }">
              <el-tag size="small" :type="statusTagType(row)" effect="light">{{ statusText(row) }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column :label="$t('common.actions')" width="140" align="right">
            <template #default="{ row }">
              <el-button
                v-if="row.kind !== 'self' && row.status !== 'latest'"
                size="small" link type="primary" :loading="syncing === row.project_id"
                @click="syncOne(row)">{{ $t('constraints.syncOne') }}
              </el-button>
              <el-button
                v-if="row.kind !== 'self'"
                size="small" link :disabled="syncing !== false"
                @click="dryRunOne(row)">{{ $t('constraints.dryRun') }}
              </el-button>
            </template>
          </el-table-column>
        </el-table>

        <p class="cons-hint">{{ $t('constraints.hint') }}</p>
      </div>

      <!-- 右栏：项目自定义约束编辑器 -->
      <div class="page-section cons-right">
        <div class="section-header">
          <span class="section-title">{{ $t('constraints.customTitle') }}</span>
          <el-select v-model="customProjectId" size="small" filterable :placeholder="$t('constraints.customProjectPlaceholder')" class="cons-proj-select">
            <el-option v-for="p in selectableProjects" :key="p.id" :label="p.name" :value="p.id" />
          </el-select>
        </div>

        <el-alert v-if="customProjectId && customInfo" :title="customInfo" :type="customInfoType" :closable="false" show-icon class="cons-alert" />
        <el-input
          v-model="customContent"
          type="textarea"
          :rows="16"
          :placeholder="$t('constraints.customPlaceholder')"
          :disabled="!customProjectId || customStatus === 'no_file'"
          class="cons-editor"
        />
        <div class="cons-editor__ops">
          <el-button size="small" :disabled="!customProjectId || customStatus === 'no_file'" @click="fetchCustom(true)">{{ $t('constraints.reloadFromDisk') }}</el-button>
          <el-button size="small" type="primary" :loading="savingCustom" :disabled="!customProjectId || customStatus === 'no_file'" @click="saveCustom">{{ $t('constraints.save') }}</el-button>
        </div>
        <p class="cons-hint">{{ $t('constraints.customHint') }}</p>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import { getConstraintsStatus, syncProjectConstraints, getCustomConstraints, saveCustomConstraints } from '@/api/constraints';

const { t } = useI18n({ useScope: 'global' });

// ─── 左栏：通用约束状态与同步 ───
const loading = ref(false);
const syncing = ref(false); // false=空闲；true=全部同步中；字符串=正在同步的项目 id
const authorityVersion = ref('');
const statusData = ref(null);

const rows = computed(() => statusData.value?.projects || []);

const statusText = (row) => {
  if (row.kind === 'self') return t('constraints.statusSource');
  const map = { latest: 'constraints.statusLatest', outdated: 'constraints.statusOutdated', no_block: 'constraints.statusNoBlock', no_file: 'constraints.statusNoFile', no_dir: 'constraints.statusNoDir' };
  return t(map[row.status] || 'constraints.statusNoDir');
};

const statusTagType = (row) => {
  if (row.kind === 'self') return 'warning';
  return { latest: 'success', outdated: 'danger', no_block: 'danger', no_file: 'danger', no_dir: 'info' }[row.status] || 'info';
};

// 「一、门禁互斥：先查……」→「一 门禁互斥」
const shortTitle = (s) => {
  const m = /^([一二三四五六七八九十]+)、([^：（]+?)(?:[（:].*)?$/.exec(s);
  return m ? `${m[1]} ${m[2]}` : s;
};

const fetchStatus = async () => {
  loading.value = true;
  try {
    const data = await getConstraintsStatus();
    statusData.value = data;
    authorityVersion.value = data?.version || '';
  } finally {
    loading.value = false;
  }
};

const applySyncResult = (data) => {
  ElMessage.success(t('constraints.syncDone', { n: data?.changed || 0, total: data?.total || 0 }));
};

const syncAll = async (dryRun) => {
  syncing.value = true;
  try {
    const data = await syncProjectConstraints({ dryRun });
    if (dryRun) ElMessage.info(t('constraints.dryRunDone'));
    else applySyncResult(data);
    await fetchStatus();
  } finally {
    syncing.value = false;
  }
};

const syncOne = async (row) => {
  syncing.value = row.project_id;
  try {
    const data = await syncProjectConstraints({ projectIds: [row.project_id] });
    applySyncResult(data);
    await fetchStatus();
  } finally {
    syncing.value = false;
  }
};

const dryRunOne = async (row) => {
  syncing.value = row.project_id;
  try {
    const data = await syncProjectConstraints({ projectIds: [row.project_id], dryRun: true });
    const r = data?.results?.[0];
    ElMessage.info(t('constraints.dryRunResult', { action: r?.action || '—' }));
  } finally {
    syncing.value = false;
  }
};

// ─── 右栏：项目自定义约束编辑器 ───
const customProjectId = ref('');
const customContent = ref('');
const customStatus = ref(''); // '' | ok | no_block | no_file
const savingCustom = ref(false);

const selectableProjects = computed(() => (statusData.value?.projects || []).filter((p) => p.kind !== 'test'));

const customInfo = computed(() => {
  if (customStatus.value === 'no_block') return t('constraints.customNoBlock');
  if (customStatus.value === 'no_file') return t('constraints.customNoFile');
  return '';
});
const customInfoType = computed(() => (customStatus.value === 'no_file' ? 'warning' : 'info'));

watch(customProjectId, (id) => { if (id) fetchCustom(); });

const fetchCustom = async (explicit = false) => {
  if (!customProjectId.value) return;
  try {
    const data = await getCustomConstraints(customProjectId.value);
    customContent.value = data?.content ?? '';
    customStatus.value = data?.status || '';
    if (explicit) ElMessage.success(t('constraints.reloadDone'));
  } catch {
    customStatus.value = 'no_file';
  }
};

const saveCustom = async () => {
  savingCustom.value = true;
  try {
    await saveCustomConstraints(customProjectId.value, customContent.value);
    customStatus.value = 'ok';
    ElMessage.success(t('constraints.saveDone'));
  } finally {
    savingCustom.value = false;
  }
};

onMounted(fetchStatus);
</script>

<style scoped>
.cons-grid { display: grid; grid-template-columns: minmax(400px, 1.1fr) minmax(320px, 1fr); gap: 12px; align-items: start; }
@media (max-width: 1100px) { .cons-grid { grid-template-columns: 1fr; } }

.cons-head { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
.cons-ver { display: inline-flex; align-items: center; gap: 8px; }
.cons-ver__label { font-size: 13px; color: var(--text-secondary); }
.cons-counts { display: inline-flex; gap: 10px; font-size: 12px; }
.cons-count--ok { color: var(--success); }
.cons-count--bad { color: var(--danger); }
.cons-head__ops { margin-left: auto; display: inline-flex; gap: 8px; }
.mono { font-family: ui-monospace, Consolas, monospace; }

.cons-sections { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin: 10px 0; }
.cons-sections__label { font-size: 12px; color: var(--text-tertiary); flex: none; margin-right: 4px; }
.cons-section-tag { font-size: 11px; }
.cons-kind-tag { margin-left: 6px; }

.cons-table { width: 100%; }
.cons-hint { margin: 10px 0 0; font-size: 12px; color: var(--text-tertiary); line-height: 1.6; }

.cons-proj-select { width: 200px; margin-left: auto; }
.cons-alert { margin-bottom: 8px; }
.cons-editor__ops { display: flex; justify-content: flex-end; gap: 8px; margin-top: 8px; }
</style>
