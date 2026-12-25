<!-- ConstraintsDialog.vue — 约束管理面板（需求 REQ-CONSMGR-001）：托管块版本盘点 + 单项目/全部同步 -->
<template>
  <el-dialog v-model="visible" :title="$t('constraints.title')" width="720px" top="6vh" destroy-on-close>
    <div v-loading="loading" class="cons-wrap">
      <!-- 顶部：权威版本 + 状态统计 -->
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
          <el-button size="small" @click="fetchStatus(true)">{{ $t('common.refresh') }}</el-button>
          <el-button size="small" type="primary" :loading="syncing" :disabled="!statusData || statusData.outdated === 0" @click="syncAll(false)">
            {{ $t('constraints.syncAll') }}
          </el-button>
        </div>
      </div>

      <!-- 权威节标题预览（一 ~ 八） -->
      <div class="cons-sections" v-if="statusData?.section_titles?.length">
        <span class="cons-sections__label">{{ $t('constraints.sectionsLabel') }}</span>
        <el-tag v-for="s in statusData.section_titles" :key="s" size="small" type="info" effect="plain" class="cons-section-tag">
          {{ shortTitle(s) }}
        </el-tag>
      </div>

      <!-- 项目托管块状态列表 -->
      <el-table :data="rows" size="small" class="cons-table">
        <el-table-column :label="$t('project.name')" min-width="160">
          <template #default="{ row }">
            <span>{{ row.name }}</span>
            <el-tag v-if="row.kind === 'self'" size="small" type="warning" effect="plain" class="cons-kind-tag">{{ $t('constraints.kindSelf') }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column :label="$t('constraints.blockVersion')" width="120">
          <template #default="{ row }">
            <span class="mono">{{ row.block_version || '—' }}</span>
          </template>
        </el-table-column>
        <el-table-column :label="$t('common.status')" width="140">
          <template #default="{ row }">
            <el-tag size="small" :type="statusTagType(row)" effect="light">{{ statusText(row) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column :label="$t('common.actions')" width="150" align="right">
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
    <template #footer>
      <el-button @click="visible = false">{{ $t('common.close') }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import { getConstraintsStatus, syncProjectConstraints } from '@/api/constraints';

const { t } = useI18n({ useScope: 'global' });

const visible = ref(false);
const loading = ref(false);
const syncing = ref(false); // false = 空闲；true = 全部同步中；字符串 = 正在同步的项目 id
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
  const changed = data?.changed || 0;
  const total = data?.total || 0;
  ElMessage.success(t('constraints.syncDone', { n: changed, total }));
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

const showDialog = () => {
  visible.value = true;
  fetchStatus();
};

defineExpose({ showDialog });
</script>

<style scoped>
.cons-wrap { display: flex; flex-direction: column; gap: 12px; min-height: 120px; }
.cons-head { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
.cons-ver { display: inline-flex; align-items: center; gap: 8px; }
.cons-ver__label { font-size: 13px; color: var(--text-secondary); }
.cons-counts { display: inline-flex; gap: 10px; font-size: 12px; }
.cons-count--ok { color: var(--success); }
.cons-count--bad { color: var(--danger); }
.cons-head__ops { margin-left: auto; display: inline-flex; gap: 8px; }
.mono { font-family: ui-monospace, Consolas, monospace; }

.cons-sections { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.cons-sections__label { font-size: 12px; color: var(--text-tertiary); flex: none; margin-right: 4px; }
.cons-section-tag { font-size: 11px; }
.cons-kind-tag { margin-left: 6px; }

.cons-table { width: 100%; }
.cons-hint { margin: 0; font-size: 12px; color: var(--text-tertiary); line-height: 1.6; }
</style>
