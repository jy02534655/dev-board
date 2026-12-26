<!-- SyncProgressDialog.vue — 同步进度流式弹窗（SSE 分阶段） -->
<template>
  <el-dialog v-model="isShow" :title="$t('sync.progressTitle')" width="560px" :close-on-click-modal="false" :show-close="!running">
    <div class="progress-body">
      <div v-for="s in stages" :key="s.key" class="progress-stage" :class="{ active: current === s.key, done: doneStages.has(s.key) }">
        <span class="progress-dot"></span>
        <span class="progress-label">{{ s.label }}</span>
        <span class="progress-extra">{{ extraText(s.key) }}</span>
      </div>
      <div v-if="errorMsg" class="progress-error">{{ errorMsg }}</div>
      <div v-if="conflictCount > 0" class="progress-conflict">
        {{ $t('sync.conflictFound', { n: conflictCount }) }}
      </div>
    </div>
    <template #footer>
      <div class="detail-actions">
        <el-button :disabled="running" @click="isShow = false">{{ $t('common.close') }}</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { syncStream } from '@/api/sync';

const { t } = useI18n({ useScope: 'global' });
const emit = defineEmits(['done', 'conflict']);

const isShow = ref(false);
const projectId = ref('');
const provider = ref('');
const running = ref(false);
const current = ref('');
const doneStages = ref(new Set());
const extras = ref({});
const errorMsg = ref('');
const conflictCount = ref(0);

const stageMap = [
  { key: 'export', label: 'sync.stageExport' },
  { key: 'push', label: 'sync.stagePush' },
  { key: 'pull', label: 'sync.stagePull' },
  { key: 'merge', label: 'sync.stageMerge' },
  { key: 'apply', label: 'sync.stageApply' },
];
const stages = computed(() => stageMap.map((s) => ({ key: s.key, label: t(s.label) })));
const extraText = (key) => {
  const e = extras.value[key];
  if (!e) return '';
  if (key === 'push') return e.pushed != null ? `${t('sync.pushed')} ${e.pushed}` : '';
  if (key === 'pull') return e.pulled != null ? `${t('sync.pulled')} ${e.pulled}` : '';
  if (key === 'merge') return e.conflicts ? t('sync.conflictShort', { n: e.conflicts }) : `${t('sync.remoteWins')} ${e.stats?.remoteWins ?? 0} / ${t('sync.localWins')} ${e.stats?.localWins ?? 0}`;
  if (key === 'apply') return e.written ? Object.entries(e.written).map(([k, v]) => `${k}:${v}`).join(' · ') : '';
  return '';
};

const run = async () => {
  running.value = true;
  errorMsg.value = '';
  conflictCount.value = 0;
  doneStages.value = new Set();
  current.value = 'export';
  extras.value = {};
  try {
    for await (const { event, data } of syncStream(projectId.value, provider.value)) {
      if (event === 'progress') {
        current.value = data.stage;
        if (data.pushed != null || data.pulled != null || data.stats || data.written || data.conflicts != null) {
          extras.value = { ...extras.value, [data.stage]: data };
        }
        if (['export', 'push', 'pull', 'merge', 'apply'].includes(data.stage)) doneStages.value.add(data.stage);
      } else if (event === 'conflict') {
        conflictCount.value = data.conflicts || 0;
      } else if (event === 'done') {
        doneStages.value.add('done');
        emit('done', data);
        break;
      } else if (event === 'error') {
        errorMsg.value = data.message || t('sync.syncFailed');
      }
    }
  } catch (e) {
    errorMsg.value = e?.message || String(e);
  } finally {
    running.value = false;
  }
};

defineExpose({
  showDialog: (pid, prov) => {
    projectId.value = pid || '';
    provider.value = prov || '';
    isShow.value = true;
    run();
  },
});
</script>

<style scoped>
.progress-body { display: flex; flex-direction: column; gap: 4px; }
.progress-stage { display: flex; align-items: center; gap: 10px; padding: 8px 4px; font-size: 13px; color: var(--text-tertiary); }
.progress-stage.active { color: var(--text-primary); font-weight: 600; }
.progress-stage.done { color: var(--text-secondary); }
.progress-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--border); flex: none; }
.progress-stage.active .progress-dot { background: var(--el-color-primary); }
.progress-stage.done .progress-dot { background: var(--el-color-success); }
.progress-label { flex: none; white-space: nowrap; }
.progress-extra { font-size: 12px; color: var(--text-tertiary); flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.progress-error { margin-top: 10px; font-size: 12px; color: var(--el-color-danger); }
.progress-conflict { margin-top: 10px; font-size: 13px; color: var(--el-color-warning); font-weight: 600; }
</style>
