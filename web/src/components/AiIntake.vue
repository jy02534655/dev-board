<!-- AiIntake.vue — AI 辅助录入：粘贴自由文本 → AI 提取结构化字段（只提取不落库，结果交回父组件填充表单） -->
<template>
  <el-dialog v-model="isShow" :title="$t('ai.title')" width="680px" @close="onClose">
    <div v-if="!configured" class="ai-empty">
      {{ $t('ai.notConfigured') }}
    </div>
    <template v-else>
      <div class="ai-hint">{{ $t('ai.hint') }}</div>
      <el-input
        v-model="text"
        type="textarea"
        :rows="10"
        class="mono-input"
        :placeholder="$t('ai.placeholder')"
      />
      <div class="ai-actions">
        <el-button type="primary" :loading="loading" @click="runExtract">
          <el-icon><MagicStick /></el-icon>{{ $t('ai.extract') }}
        </el-button>
      </div>
      <div v-if="result" class="ai-result">
        <div class="ai-result__label">{{ $t('ai.resultLabel') }}</div>
        <pre class="ai-result__json">{{ resultJson }}</pre>
      </div>
    </template>
    <template #footer>
      <el-button @click="hideDialog">{{ $t('common.cancel') }}</el-button>
      <el-button type="primary" :disabled="!result" @click="onApply">{{ $t('ai.apply') }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import { MagicStick } from '@element-plus/icons-vue';
import { ajaxBack, ajaxPostBack } from '@/utils/request';
import { compositionDialogBase } from '@/composition/dialog/Base';

const { t } = useI18n({ useScope: 'global' });
const props = defineProps({
  entity: { type: String, default: 'bug' }, // bug | requirement
  projectId: { type: String, default: '' },
});
const emit = defineEmits(['extracted', 'closed']);

const { isShow, showDialog, hideDialog } = compositionDialogBase();
const text = ref('');
const loading = ref(false);
const result = ref(null);
const configured = ref(false);

const resultJson = computed(() => {
  if (!result.value) return '';
  try { return JSON.stringify(result.value, null, 2); } catch { return ''; }
});

const checkStatus = async () => {
  try { configured.value = !!(await ajaxBack('/ai/status'))?.configured; } catch { configured.value = false; }
};

const runExtract = async () => {
  if (!text.value.trim()) return ElMessage.warning(t('ai.textRequired'));
  loading.value = true;
  try {
    const data = await ajaxPostBack('/ai/extract', {
      entity: props.entity,
      project_id: props.projectId || undefined,
      text: text.value,
    });
    result.value = data;
  } catch { /* 错误已由 request 层提示 */ } finally { loading.value = false; }
};

const onApply = () => {
  emit('extracted', { entity: props.entity, data: result.value });
  hideDialog();
};

const show = () => { text.value = ''; result.value = null; showDialog(); checkStatus(); };
const onClose = () => { text.value = ''; result.value = null; emit('closed'); };

defineExpose({ show, hideDialog });
</script>

<style scoped>
.ai-empty { font-size: 13px; color: var(--text-secondary); padding: 20px 0; }
.ai-hint { font-size: 12px; color: var(--text-tertiary); margin-bottom: 10px; line-height: 1.6; }
.mono-input :deep(textarea) { font-family: Consolas, Monaco, monospace; font-size: 12px; }
.ai-actions { margin-top: 12px; }
.ai-result { margin-top: 14px; }
.ai-result__label { font-size: 12px; color: var(--text-secondary); margin-bottom: 6px; }
.ai-result__json {
  font-size: 12px; line-height: 1.6; background: var(--bg-secondary); border: 1px solid var(--border);
  border-radius: var(--radius-sm); padding: 10px 12px; max-height: 260px; overflow: auto; margin: 0;
}
</style>
