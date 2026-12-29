<!-- SyncConflictDialog.vue — 同步冲突合并弹窗：逐条合并（本地/远端/手动）+ 快速处理（全部以本地/远程为准） -->
<template>
  <el-dialog v-model="isShow" :title="$t('sync.conflictTitle')" width="900px" :close-on-click-modal="false">
    <div v-if="loading" v-loading="true" class="conflict-loading"></div>
    <div v-else-if="!rows.length" class="conflict-empty">{{ $t('sync.conflictEmpty') }}</div>
    <template v-else>
      <div class="conflict-toolbar">
        <div class="conflict-toolbar__left">
          <el-tag type="warning" size="small">{{ $t('sync.conflictPending', { n: rows.length }) }}</el-tag>
          <span class="conflict-toolbar__hint">{{ $t('sync.conflictHint') }}</span>
        </div>
        <el-radio-group v-model="mode" size="small">
          <el-radio-button value="step">{{ $t('sync.mergeStep') }}</el-radio-button>
          <el-radio-button value="quick">{{ $t('sync.mergeQuick') }}</el-radio-button>
        </el-radio-group>
      </div>

      <!-- 快速处理：一次性以一侧为准 -->
      <div v-if="mode === 'quick'" class="quick-panel">
        <p class="quick-desc">{{ $t('sync.quickDesc') }}</p>
        <div class="quick-actions">
          <el-button type="primary" :loading="quickLoading === 'local'" :disabled="!!quickLoading" @click="onQuick('local')">
            {{ $t('sync.keepAllLocal') }}
          </el-button>
          <el-button type="warning" :loading="quickLoading === 'remote'" :disabled="!!quickLoading" @click="onQuick('remote')">
            {{ $t('sync.keepAllRemote') }}
          </el-button>
        </div>
        <p class="quick-note">{{ $t('sync.quickNote') }}</p>
      </div>

      <!-- 逐条合并：一次只看一条，选定后立即生效 -->
      <div v-else class="step-panel">
        <el-progress :percentage="progressPct" :stroke-width="6" :show-text="false" />
        <div class="step-meta">
          <span class="step-count">{{ $t('sync.stepProgress', { i: index + 1, n: rows.length }) }}</span>
          <span class="step-target">
            <el-tag size="small">{{ current.table }}</el-tag>
            <span class="mono">{{ current.row_id }}</span>
          </span>
        </div>
        <div class="conflict-cols">
          <div class="conflict-col">
            <div class="conflict-col-label">{{ $t('sync.keepLocal') }}</div>
            <pre class="conflict-json">{{ pretty(current.local) }}</pre>
          </div>
          <div class="conflict-col">
            <div class="conflict-col-label">{{ $t('sync.keepRemote') }}</div>
            <pre class="conflict-json">{{ pretty(current.remote) }}</pre>
          </div>
        </div>
        <div v-if="diffFields.length" class="conflict-diff">
          <span class="conflict-diff__label">{{ $t('sync.diffFields') }}</span>
          <el-tag v-for="f in diffFields" :key="f" size="small" type="info" effect="plain">{{ f }}</el-tag>
        </div>
        <el-radio-group v-model="choice" class="conflict-choice">
          <el-radio value="local">{{ $t('sync.keepLocal') }}</el-radio>
          <el-radio value="remote">{{ $t('sync.keepRemote') }}</el-radio>
          <el-radio value="field" :disabled="!fieldRows.length">{{ $t('sync.mergeByField') }}</el-radio>
          <el-radio value="manual">{{ $t('sync.manualEdit') }}</el-radio>
        </el-radio-group>

        <!-- 按字段合并：逐字段选本地/远端，实时合成合并结果 -->
        <div v-if="choice === 'field'" class="field-merge">
          <el-table :data="fieldRows" size="small" border max-height="240">
            <el-table-column :label="$t('sync.fieldName')" prop="key" width="170" show-overflow-tooltip />
            <el-table-column :label="$t('sync.localValue')" min-width="190" show-overflow-tooltip>
              <template #default="{ row }">{{ textOf(row.local) }}</template>
            </el-table-column>
            <el-table-column :label="$t('sync.remoteValue')" min-width="190" show-overflow-tooltip>
              <template #default="{ row }">{{ textOf(row.remote) }}</template>
            </el-table-column>
            <el-table-column :label="$t('sync.pickSide')" width="132" align="center">
              <template #default="{ row }">
                <el-radio-group v-model="fieldChoice[row.key]" size="small">
                  <el-radio-button value="local">{{ $t('sync.fieldLocalShort') }}</el-radio-button>
                  <el-radio-button value="remote">{{ $t('sync.fieldRemoteShort') }}</el-radio-button>
                </el-radio-group>
              </template>
            </el-table-column>
          </el-table>
          <div class="merged-preview-label">{{ $t('sync.mergedPreview') }}</div>
          <pre class="conflict-json conflict-json--preview">{{ mergedPreview }}</pre>
        </div>

        <el-input v-if="choice === 'manual'" v-model="manualText" type="textarea" :rows="8" class="conflict-manual" />
        <div v-if="manualError" class="manual-error">{{ manualError }}</div>
      </div>
    </template>

    <template #footer>
      <el-button @click="isShow = false">{{ $t('common.cancel') }}</el-button>
      <template v-if="mode === 'step' && rows.length">
        <el-button :disabled="index === 0 || resolving" @click="goPrev">{{ $t('sync.prevOne') }}</el-button>
        <el-button :disabled="index >= rows.length - 1 || resolving" @click="goNext">{{ $t('sync.skipOne') }}</el-button>
        <el-button type="primary" :loading="resolving" @click="onApplyOne">{{ $t('sync.applyAndNext') }}</el-button>
      </template>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref, computed, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import { getConflicts, resolveConflicts } from '@/api/sync';
import { buildFieldRows, mergeByField, textOf } from '@/utils/conflictMerge';

const { t } = useI18n({ useScope: 'global' });
const emit = defineEmits(['resolved']);

const isShow = ref(false);
const loading = ref(false);
const projectId = ref('');
const rows = ref([]);
const total = ref(0);
const mode = ref('step');
const index = ref(0);
const choice = ref('local');
const manualText = ref('');
const manualError = ref('');
const resolving = ref(false);
const quickLoading = ref('');

const current = computed(() => rows.value[index.value] || {});
const progressPct = computed(() => (total.value ? Math.round(((total.value - rows.value.length) / total.value) * 100) : 0));
const pretty = (v) => JSON.stringify(v || {}, null, 2);
const diffFields = computed(() => {
  const l = current.value.local || {};
  const r = current.value.remote || {};
  return [...new Set([...Object.keys(l), ...Object.keys(r)])].filter((k) => JSON.stringify(l[k]) !== JSON.stringify(r[k]));
});

// 字段级 diff 与按字段合并的纯逻辑在 utils/conflictMerge.js（有单测）
const fieldRows = computed(() => buildFieldRows(current.value.local || {}, current.value.remote || {}));
const fieldChoice = ref({});
const buildMerged = () => mergeByField(current.value.local, current.value.remote, fieldChoice.value);

const mergedPreview = computed(() => {
  if (choice.value !== 'field') return '';
  try { return JSON.stringify(buildMerged(), null, 2); } catch { return ''; }
});

const resetChoice = () => {
  choice.value = 'local';
  manualError.value = '';
  manualText.value = pretty(current.value.local);
  fieldChoice.value = {};
};

const load = async () => {
  loading.value = true;
  try {
    rows.value = await getConflicts(projectId.value) || [];
    total.value = rows.value.length;
    index.value = 0;
    resetChoice();
  } catch { rows.value = []; total.value = 0; } finally { loading.value = false; }
};

watch(index, resetChoice);
watch(choice, (v) => { if (v === 'manual' && !manualText.value) manualText.value = pretty(current.value.local); });

const finish = (remaining) => {
  const n = Number(remaining) || 0;
  if (n > 0) ElMessage.warning(t('sync.mergePartial', { left: n }));
  else ElMessage.success(t('sync.mergeDone'));
  emit('resolved', { remaining: n });
  isShow.value = false;
};

const removeCurrent = () => {
  rows.value.splice(index.value, 1);
  if (index.value >= rows.value.length) index.value = Math.max(0, rows.value.length - 1);
  resetChoice();
};

const onApplyOne = async () => {
  const c = current.value;
  if (!c?.id) return;
  let manual;
  let picked = choice.value;
  if (picked === 'field') {
    // 逐字段选完后合成整行，后端仍按 manual 整行写回
    manual = buildMerged();
    picked = 'manual';
  } else if (picked === 'manual') {
    try {
      manual = JSON.parse(manualText.value);
      manualError.value = '';
    } catch {
      manualError.value = t('sync.manualInvalid');
      return;
    }
  }
  resolving.value = true;
  try {
    const r = await resolveConflicts(projectId.value, { resolutions: [{ id: c.id, choice: picked, manual }] });
    removeCurrent();
    if (!rows.value.length) finish(r?.remaining ?? 0);
  } catch { /* 错误已由 request 层提示 */ } finally { resolving.value = false; }
};

const onQuick = async (side) => {
  try {
    await ElMessageBox.confirm(
      side === 'local'
        ? t('sync.quickConfirmLocal', { n: rows.value.length })
        : t('sync.quickConfirmRemote', { n: rows.value.length }),
      t('sync.mergeQuick'),
      { type: 'warning', confirmButtonText: t('common.confirm'), cancelButtonText: t('common.cancel') },
    );
  } catch { return; /* 用户取消 */ }
  quickLoading.value = side;
  try {
    const r = await resolveConflicts(projectId.value, { strategy: side });
    finish(r?.remaining ?? 0);
  } catch { /* 错误已由 request 层提示 */ } finally { quickLoading.value = ''; }
};

const goPrev = () => { if (index.value > 0) index.value -= 1; };
const goNext = () => { if (index.value < rows.value.length - 1) index.value += 1; };

defineExpose({
  showDialog: async (pid) => {
    projectId.value = pid || '';
    mode.value = 'step';
    isShow.value = true;
    await load();
  },
});
</script>

<style scoped>
.conflict-loading { height: 120px; }
.conflict-empty { text-align: center; color: var(--text-tertiary); padding: 24px 0; }
.conflict-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
.conflict-toolbar__left { display: flex; align-items: center; gap: 8px; min-width: 0; }
.conflict-toolbar__hint { font-size: 12px; color: var(--text-tertiary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.step-meta { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 10px 0 8px; font-size: 12px; color: var(--text-secondary); }
.step-target { display: inline-flex; align-items: center; gap: 6px; }
.conflict-cols { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.conflict-col-label { font-size: 12px; color: var(--text-tertiary); margin-bottom: 4px; }
.conflict-json { margin: 0; padding: 8px; background: var(--el-fill-color-light); border-radius: 4px; font-size: 11px; line-height: 1.5; height: 240px; overflow: auto; white-space: pre-wrap; word-break: break-all; }
.conflict-diff { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 8px; }
.conflict-diff__label { font-size: 12px; color: var(--text-tertiary); }
.conflict-choice { margin-top: 10px; }
.field-merge { margin-top: 8px; }
.merged-preview-label { margin: 8px 0 4px; font-size: 12px; color: var(--text-tertiary); }
.conflict-json--preview { height: 140px; }
.conflict-manual { margin-top: 8px; font-family: monospace; }
.manual-error { margin-top: 6px; font-size: 12px; color: var(--el-color-danger); }
.quick-panel { padding: 8px 4px 4px; }
.quick-desc { margin: 0 0 12px; font-size: 13px; color: var(--text-secondary); }
.quick-actions { display: flex; gap: 10px; }
.quick-note { margin: 12px 0 0; font-size: 12px; color: var(--text-tertiary); line-height: 1.6; }
.mono { font-family: monospace; }
</style>
