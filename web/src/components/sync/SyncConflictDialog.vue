<!-- SyncConflictDialog.vue — 同步冲突手动合并弹窗 -->
<template>
  <el-dialog v-model="isShow" :title="$t('sync.conflictTitle')" width="820px" :close-on-click-modal="false">
    <div v-if="!rows.length" class="conflict-empty">{{ $t('sync.conflictEmpty') }}</div>
    <div v-else class="conflict-list">
      <div v-for="(c, i) in rows" :key="i" class="conflict-item">
        <div class="conflict-head">
          <el-tag size="small">{{ c.table }}</el-tag>
          <span class="conflict-id mono">{{ c.row_id }}</span>
        </div>
        <div class="conflict-cols">
          <div class="conflict-col">
            <div class="conflict-col-label">{{ $t('sync.keepLocal') }}</div>
            <pre class="conflict-json">{{ JSON.stringify(c.local, null, 2) }}</pre>
          </div>
          <div class="conflict-col">
            <div class="conflict-col-label">{{ $t('sync.keepRemote') }}</div>
            <pre class="conflict-json">{{ JSON.stringify(c.remote, null, 2) }}</pre>
          </div>
        </div>
        <div class="conflict-actions">
          <el-radio-group v-model="choices[i]">
            <el-radio value="local">{{ $t('sync.keepLocal') }}</el-radio>
            <el-radio value="remote">{{ $t('sync.keepRemote') }}</el-radio>
            <el-radio value="manual">{{ $t('sync.manualEdit') }}</el-radio>
          </el-radio-group>
          <el-input
            v-if="choices[i] === 'manual'"
            v-model="manualText[i]"
            type="textarea"
            :rows="6"
            class="conflict-manual"
          />
        </div>
      </div>
    </div>
    <template #footer>
      <el-button @click="isShow = false">{{ $t('common.cancel') }}</el-button>
      <el-button type="primary" :loading="resolving" :disabled="!rows.length" @click="onResolve">{{ $t('sync.resolveMerge') }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import { resolveConflicts } from '@/api/sync';

const { t } = useI18n({ useScope: 'global' });
const emit = defineEmits(['resolved']);

const isShow = ref(false);
const projectId = ref('');
const rows = ref([]);
const choices = ref([]);
const manualText = ref([]);
const resolving = ref(false);

const load = async () => {
  const { getConflicts } = await import('@/api/sync');
  rows.value = await getConflicts(projectId.value) || [];
  choices.value = rows.value.map(() => 'local');
  manualText.value = rows.value.map((c) => JSON.stringify(c.local, null, 2));
};

const onResolve = async () => {
  const resolutions = rows.value.map((c, i) => {
    const choice = choices.value[i];
    if (choice === 'manual') {
      try { return { table: c.table, row_id: c.row_id, choice, manual: JSON.parse(manualText.value[i]) }; }
      catch { return null; }
    }
    return { table: c.table, row_id: c.row_id, choice };
  }).filter(Boolean);
  resolving.value = true;
  try {
    await resolveConflicts(projectId.value, resolutions);
    ElMessage.success(t('sync.mergeDone'));
    emit('resolved');
    isShow.value = false;
  } catch { /* 错误已由 request 层提示 */ } finally { resolving.value = false; }
};

defineExpose({
  showDialog: async (pid) => {
    projectId.value = pid || '';
    isShow.value = true;
    await load();
  },
});
</script>

<style scoped>
.conflict-empty { text-align: center; color: var(--text-tertiary); padding: 24px 0; }
.conflict-list { display: flex; flex-direction: column; gap: 14px; max-height: 60vh; overflow-y: auto; }
.conflict-item { border: 1px solid var(--border); border-radius: 6px; padding: 10px 12px; }
.conflict-head { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
.conflict-id { font-size: 12px; color: var(--text-secondary); }
.conflict-cols { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.conflict-col-label { font-size: 12px; color: var(--text-tertiary); margin-bottom: 4px; }
.conflict-json { margin: 0; padding: 8px; background: var(--el-fill-color-light); border-radius: 4px; font-size: 11px; line-height: 1.5; max-height: 160px; overflow: auto; white-space: pre-wrap; word-break: break-all; }
.conflict-actions { margin-top: 8px; display: flex; flex-direction: column; gap: 8px; }
.conflict-manual { font-family: monospace; }
</style>
