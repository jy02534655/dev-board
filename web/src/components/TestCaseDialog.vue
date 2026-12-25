<!-- TestCaseDialog.vue — 测试用例明细弹窗：计划详情 / 需求闭环明细共用 -->
<template>
  <el-dialog
    v-model="visible"
    :title="$t('plan.tcDetailTitle')"
    width="min(760px, 94vw)"
    top="6vh"
    append-to-body
    @close="onClose"
  >
    <template v-if="data">
      <div class="tc-head">
        <span class="mono tc-id">{{ caseKey }}</span>
        <span v-if="caseTitle" class="tc-title">{{ caseTitle }}</span>
      </div>
      <div v-if="data.planId" class="tc-from">
        <span class="tc-from__label">{{ $t('plan.caseOfPlan') }}</span>
        <span class="mono">{{ data.planId }}</span>
        <span v-if="data.planTitle" class="tc-from__title">{{ data.planTitle }}</span>
      </div>
      <div v-if="detail" class="tc-body" v-html="renderMarkdown(detail)"></div>
      <el-descriptions v-else-if="fields.length" :column="1" border size="small">
        <el-descriptions-item v-for="f in fields" :key="f.label" :label="f.label">
          <span class="tc-field" v-html="inlineMd(f.value)"></span>
        </el-descriptions-item>
      </el-descriptions>
      <div v-else class="tc-empty">{{ $t('plan.tcNoDetail') }}</div>
    </template>
    <template #footer>
      <el-button @click="visible = false">{{ $t('common.close') }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, ref } from 'vue';
import { renderMarkdown } from '@/components/file/utils';

const visible = ref(false);
const data = ref(null);

// data: { planId, planTitle, tc, index }
const caseKey = computed(() => {
  const tc = data.value?.tc;
  if (typeof tc === 'string') return tc;
  return tc?.id || tc?.name || `#${(data.value?.index || 0) + 1}`;
});
const caseTitle = computed(() => {
  const tc = data.value?.tc;
  if (!tc || typeof tc !== 'object') return '';
  return tc.title || '';
});
const detail = computed(() => {
  const tc = data.value?.tc;
  if (!tc || typeof tc !== 'object') return '';
  return typeof tc.detail === 'string' ? tc.detail : '';
});
const fields = computed(() => {
  const tc = data.value?.tc;
  if (!tc || typeof tc !== 'object') return [];
  return Object.entries(tc)
    .filter(([k, v]) => k !== 'detail' && v !== '' && v !== null && v !== undefined)
    .map(([k, v]) => ({
      label: k,
      value: typeof v === 'object' ? JSON.stringify(v) : String(v),
    }));
});

const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
const inlineMd = (s) => escapeHtml(s)
  .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

const show = ({ planId = '', planTitle = '', tc = null, index = 0 } = {}) => {
  data.value = { planId, planTitle, tc, index };
  visible.value = true;
};
const hide = () => { visible.value = false; };
const onClose = () => { data.value = null; };

defineExpose({ show, hide });
</script>

<style scoped>
.tc-head { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.tc-id { font-size: 15px; font-weight: 700; color: var(--text-primary); }
.tc-title { font-size: 14px; color: var(--text-secondary); }
.tc-from { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 6px; font-size: 12px; color: var(--text-tertiary); }
.tc-from__label { color: var(--text-secondary); }
.tc-from__title { max-width: 420px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tc-body { margin-top: 12px; max-height: 56vh; overflow-y: auto; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--bg-secondary); font-size: 13px; line-height: 1.75; word-break: break-word; }
.tc-body :deep(h1), .tc-body :deep(h2), .tc-body :deep(h3), .tc-body :deep(h4) { font-size: 14px; margin: 10px 0 6px; }
.tc-body :deep(p), .tc-body :deep(ul), .tc-body :deep(ol) { margin: 0 0 8px; }
.tc-body :deep(pre) { white-space: pre-wrap; word-break: break-word; background: var(--bg-card, #fff); padding: 8px; border-radius: 4px; }
.tc-body :deep(code) { background: var(--bg-card, #fff); padding: 1px 4px; border-radius: 3px; }
.tc-field { white-space: pre-wrap; word-break: break-word; }
.tc-empty { margin-top: 12px; font-size: 12px; color: var(--text-tertiary); }
</style>
