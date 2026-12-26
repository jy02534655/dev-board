<!-- SyncLogDialog.vue — 同步记录：分页表格 + 清除 -->
<template>
  <el-dialog v-model="isShow" :title="$t('sync.logTitle')" width="760px">
    <div class="log-head">
      <el-button size="small" type="danger" plain :loading="clearing" @click="onClear">{{ $t('sync.clearLog') }}</el-button>
    </div>
    <el-table :data="rows" size="small" v-loading="loading" empty-text="">
      <el-table-column :label="$t('sync.logTime')" width="170">
        <template #default="{ row }">{{ formatTime(row.started_at) }}</template>
      </el-table-column>
      <el-table-column :label="$t('sync.logStatus')" width="90">
        <template #default="{ row }">
          <el-tag size="small" :type="statusTagType(row.status)">{{ statusText(row.status) }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column :label="$t('sync.logPushed')" width="90" prop="pushed" />
      <el-table-column :label="$t('sync.logPulled')" width="90" prop="pulled" />
      <el-table-column :label="$t('sync.logDuration')" width="100">
        <template #default="{ row }">{{ row.duration_ms != null ? (row.duration_ms / 1000).toFixed(1) + 's' : '—' }}</template>
      </el-table-column>
      <el-table-column :label="$t('sync.logError')" min-width="220" show-overflow-tooltip>
        <template #default="{ row }">
          <div v-if="row.error" class="log-error-cell">
            <span class="log-error">{{ row.error }}</span>
            <el-button size="small" link :icon="CopyDocument" @click="copyError(row)">{{ $t('sync.copyError') }}</el-button>
          </div>
          <span v-else class="log-error">—</span>
        </template>
      </el-table-column>
    </el-table>

    <div v-if="total > 0" class="log-pager">
      <el-pagination
        v-model:current-page="page"
        :page-size="limit"
        :total="total"
        layout="total, prev, pager, next"
        small
        @current-change="load"
      />
    </div>
    <div v-else class="log-empty">{{ $t('sync.logEmpty') }}</div>
    <template #footer>
      <div class="detail-actions">
        <el-button @click="isShow = false">{{ $t('common.close') }}</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import { CopyDocument } from '@element-plus/icons-vue';
import { getSyncLog, clearSyncLog } from '@/api/sync';

const { t } = useI18n({ useScope: 'global' });

const isShow = ref(false);
const projectId = ref('');
const rows = ref([]);
const total = ref(0);
const page = ref(1);
const limit = ref(10);
const loading = ref(false);
const clearing = ref(false);

const formatTime = (iso) => {
  try { return new Date(iso).toLocaleString('zh-CN', { hour12: false }); } catch { return iso || '—'; }
};

const statusTagType = (s) => (s === 'ok' ? 'success' : (s === 'resolved' || s === 'push') ? 'warning' : 'danger');
const statusText = (s) => (s === 'ok' ? t('sync.tagOk')
  : s === 'resolved' ? t('sync.tagResolved')
    : s === 'push' ? t('sync.tagPushed')
      : t('sync.tagError'));

const load = async () => {
  if (!projectId.value) return;
  loading.value = true;
  try {
    const r = await getSyncLog(projectId.value, page.value, limit.value);
    rows.value = r.data || [];
    total.value = r.total || 0;
  } catch { rows.value = []; total.value = 0; } finally { loading.value = false; }
};

const copyError = async (row) => {
  try {
    await navigator.clipboard.writeText(row.error || '');
    ElMessage.success(t('sync.copiedError'));
  } catch { ElMessage.error(t('sync.copyFail')); }
};

const onClear = () => {
  ElMessageBox.confirm(t('sync.clearLogConfirm'), t('common.confirm'), { type: 'warning' })
    .then(async () => {
      clearing.value = true;
      try {
        await clearSyncLog(projectId.value);
        ElMessage.success(t('message.deleteSuccess'));
        page.value = 1;
        await load();
      } catch { /* 错误已由 request 层提示 */ } finally { clearing.value = false; }
    }).catch(() => {});
};

defineExpose({
  showDialog: (pid) => {
    projectId.value = pid || '';
    page.value = 1;
    isShow.value = true;
    load();
  },
});
</script>

<style scoped>
.log-head { display: flex; justify-content: flex-end; margin-bottom: 10px; }
.log-pager { display: flex; justify-content: flex-end; margin-top: 10px; }
.log-empty { color: var(--text-tertiary); font-size: 13px; text-align: center; padding: 18px 0; }
.log-error-cell { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.log-error-cell .el-button { flex: none; }
.log-error { color: var(--el-color-danger); font-size: 12px; }
</style>
