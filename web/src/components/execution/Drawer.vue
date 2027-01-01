<!-- Drawer.vue — 执行详情抽屉：SSE 实时日志 + 摘要 + 对比 + 重放 -->
<template>
  <el-drawer v-model="visible" :title="titleText" size="56%" direction="rtl" append-to-body @close="onClose">
    <div class="exec-drawer">
      <!-- 摘要条 -->
      <div class="exec-summary">
        <div class="exec-summary__status">
          <el-tag size="small" :type="statusType" effect="dark">{{ statusLabel }}</el-tag>
          <span v-if="summary.exit_code !== null && summary.exit_code !== undefined" class="mono">exit {{ summary.exit_code }}</span>
          <span v-if="summary.duration_ms" class="mono">{{ (summary.duration_ms / 1000).toFixed(1) }}s</span>
          <span v-if="summary.attempt > 1" class="mono">{{ $t('testrun.execAttempt', { n: summary.attempt, max: summary.max_attempts }) }}</span>
        </div>
        <div class="exec-summary__liner">{{ summary.one_liner || '-' }}</div>
        <div class="exec-summary__meta mono">
          <span v-if="summary.trigger_source">{{ $t('testrun.trigger.' + summary.trigger_source) }}</span>
          <span v-if="summary.stdout_lines !== undefined">{{ $t('testrun.execStdoutLines', { n: summary.stdout_lines }) }}</span>
          <span v-if="summary.output_bytes !== undefined">{{ (summary.output_bytes / 1024).toFixed(1) }} KB</span>
          <span v-if="summary.truncated" class="warn">{{ $t('testrun.truncated') }}</span>
        </div>
      </div>

      <!-- 工具条 -->
      <div class="exec-tools">
        <el-input v-model="filter" clearable size="small" :placeholder="$t('testrun.filterOutputPlaceholder')" class="exec-tools__filter" />
        <el-button size="small" @click="copySummary">{{ $t('testrun.copySummary') }}</el-button>
        <el-button size="small" :disabled="!canCompare" @click="doCompare">{{ $t('testrun.compareBtn') }}</el-button>
        <el-button size="small" :disabled="!canReplay" @click="doReplay">{{ $t('testrun.replay') }}</el-button>
        <el-button size="small" @click="openLog">{{ $t('testrun.fullLog') }}</el-button>
      </div>

      <!-- 日志区 -->
      <!-- 日志文本经 escapeHtml 转义后拼接固定 span -->
      <!-- eslint-disable-next-line vue/no-v-html -->
      <div ref="logBox" class="exec-log" v-html="logHtml"></div>

      <!-- 对比结果 -->
      <el-dialog v-model="compareVisible" :title="$t('testrun.compareResult')" width="720px" append-to-body>
        <pre class="exec-diff">{{ compareText }}</pre>
        <template #footer>
          <div class="detail-actions">
            <el-button @click="compareVisible = false">{{ $t('common.close') }}</el-button>
          </div>
        </template>
      </el-dialog>
    </div>
  </el-drawer>
</template>

<script setup>
import { ref, computed, watch, nextTick, onUnmounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import { streamRun } from '@/api/testrun';
import { ajaxBack, ajaxPostBack } from '@/utils/request';
import { escapeHtml } from '@/utils/escapeHtml';

const props = defineProps({ runId: { type: String, default: '' }, projectId: { type: String, default: '' } });
const emit = defineEmits(['closed']);

const { t } = useI18n({ useScope: 'global' });

const visible = ref(false);
const lines = ref([]); // { stream, text }
const filter = ref('');
const summary = ref({});
const status = ref('');
const compareVisible = ref(false);
const compareText = ref('');
const logBox = ref(null);

let cancelStream = null;

const statusType = computed(() => ({
  running: 'warning', queued: 'info', retrying: 'warning', passed: 'success',
  failed: 'danger', skipped: 'info', error: 'danger',
}[status.value] || 'info'));
const statusLabel = computed(() => {
  const map = { running: 'testrun.status.running', queued: 'testrun.status.queued', retrying: 'testrun.status.retrying', passed: 'testrun.status.passed', failed: 'testrun.status.failed', skipped: 'testrun.status.skipped', error: 'testrun.status.error' };
  return t(map[status.value] || status.value);
});
const titleText = computed(() => `${t('testrun.outputTitle')} · ${props.runId}`);
const canCompare = computed(() => status.value && !['running', 'queued', 'retrying'].includes(status.value));
const canReplay = computed(() => status.value === 'failed' || status.value === 'passed');

const logHtml = computed(() => {
  const kw = filter.value.trim().toLowerCase();
  const sel = kw ? lines.value.filter((l) => l.text.toLowerCase().includes(kw)) : lines.value;
  return sel.map((l) => {
    const cls = l.stream === 'stderr' ? 'err' : '';
    const html = escapeHtml(l.text);
    return `<span class="${cls}">${html || '&nbsp;'}</span>`;
  }).join('\n') || '<span class="muted">-</span>';
});

watch(() => props.runId, (id) => {
  if (!id) {
    // 外部把 runId 置空（关闭 / 页面切走）：抽屉同步收起，避免留下一个空标题的悬浮层
    visible.value = false;
    cancelStream?.();
    cancelStream = null;
    return;
  }
  visible.value = true;
  lines.value = [];
  summary.value = {};
  status.value = '';
  cancelStream?.();
  cancelStream = streamRun(id, {
    onEvent: (event, data) => {
      if (event === 'log') lines.value.push({ stream: data.stream || 'stdout', text: data.text || '' });
      else if (event === 'status') status.value = data.status || '';
      else if (event === 'end') {
        status.value = data.summary?.status || status.value;
        summary.value = data.summary || {};
        if (data.output_tail) lines.value.push({ stream: 'stdout', text: data.output_tail });
      }
    },
  });
  scrollToEnd();
}, { immediate: true });

watch(lines, () => nextTick(scrollToEnd), { deep: true });

function scrollToEnd() {
  const el = logBox.value;
  if (el) el.scrollTop = el.scrollHeight;
}

function onClose() {
  cancelStream?.();
  cancelStream = null;
  emit('closed');
}

async function copySummary() {
  const text = summary.value.one_liner || props.runId;
  try { await navigator.clipboard.writeText(text); ElMessage.success(t('testrun.copied')); }
  catch { ElMessage.warning(t('testrun.copyManual')); }
}

async function doCompare() {
  try {
    const r = await ajaxBack(`/test-runs/${encodeURIComponent(props.runId)}/compare`, { base: 'prev', project_id: props.projectId || undefined });
    const d = r?.data || {};
    const rows = [
      `${t('testrun.compare.base')}: ${d.base?.status} · ${((d.base?.duration_ms || 0) / 1000).toFixed(1)}s`,
      `${t('testrun.compare.target')}: ${d.target?.status} · ${((d.target?.duration_ms || 0) / 1000).toFixed(1)}s`,
      `${t('testrun.compare.durationDelta')}: ${((d.duration_delta_ms || 0) / 1000).toFixed(1)}s`,
      `${t('testrun.compare.exitChanged')}: ${d.exit_changed ? '✓' : '✗'}`,
    ];
    if (d.env_diff && Object.keys(d.env_diff).length) {
      rows.push(t('testrun.compare.envDiff') + ': ' + Object.entries(d.env_diff).map(([k, v]) => `${k}: ${v[0]} → ${v[1]}`).join('；'));
    }
    if (d.output_diff?.first_divergence) {
      rows.push(`${t('testrun.compare.firstDivergence')}: ${t('testrun.compare.lineNo', { line: d.output_diff.first_divergence.line })}`);
    }
    compareText.value = rows.join('\n');
    compareVisible.value = true;
  } catch { /* 错误已由 request 提示 */ }
}

async function doReplay() {
  try {
    await ajaxPostBack(`/test-runs/${encodeURIComponent(props.runId)}/replay`, { confirm: true, project_id: props.projectId || undefined });
    ElMessage.success(t('testrun.replayStarted'));
    lines.value.push({ stream: 'stdout', text: t('testrun.replayQueued') });
  } catch { /* 错误已由 request 提示 */ }
}

function openLog() {
  window.open(`/api/test-runs/${encodeURIComponent(props.runId)}/log`, '_blank');
}

onUnmounted(() => cancelStream?.());
</script>

<style scoped>
.exec-drawer { display: flex; flex-direction: column; height: 100%; }
.exec-summary { padding: 12px 16px; border-bottom: 1px solid var(--border); background: var(--bg-secondary); }
.exec-summary__status { display: flex; align-items: center; gap: 10px; margin-bottom: 6px; }
.exec-summary__liner { font-size: 13px; color: var(--text-primary); margin-bottom: 4px; }
.exec-summary__meta { font-size: 11px; color: var(--text-tertiary); display: flex; gap: 12px; flex-wrap: wrap; }
.exec-summary__meta .warn { color: var(--el-color-warning); }
.exec-tools { display: flex; gap: 8px; padding: 10px 16px; border-bottom: 1px solid var(--border); flex-wrap: wrap; }
.exec-tools__filter { width: 220px; }
.exec-log { flex: 1; overflow: auto; padding: 12px 16px; font-size: 12px; line-height: 1.6; white-space: pre-wrap; word-break: break-all; color: var(--text-primary); }
.exec-log .err { color: var(--el-color-danger); }
.exec-log .muted { color: var(--text-tertiary); }
.exec-diff { max-height: 60vh; overflow: auto; font-size: 12px; line-height: 1.6; background: var(--bg-secondary); padding: 12px; border-radius: var(--radius-sm); }
.mono { font-family: var(--font-mono, monospace); }
</style>
