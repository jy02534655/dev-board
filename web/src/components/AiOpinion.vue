<!-- AiOpinion.vue — AI 意见：针对具体记录生成评审意见（Markdown），可保存到记录、可复制 -->
<template>
  <el-dialog v-model="isShow" :fullscreen="true" :show-close="false" :title="$t('ai.opinionTitle', { entity: entityLabel })" @close="onClose">
    <div v-if="!configured" class="ai-empty">
      {{ $t('ai.notConfigured') }}
    </div>
    <template v-else>
    <div class="ai-hint">{{ $t('ai.opinionHint') }}</div>
    <el-input
      v-model="instruction"
      type="textarea"
      :rows="2"
      :placeholder="$t('ai.opinionPlaceholder')"
    />
    <div class="ai-actions">
      <el-button type="primary" :loading="loading" @click="run">
        <el-icon><MagicStick /></el-icon>{{ $t('ai.generate') }}
      </el-button>
      <el-button v-if="result && entity !== 'plan'" :loading="saving" type="success" @click="save">{{ $t('ai.saveToRecord') }}</el-button>
    </div>
    <div v-if="result" class="ai-result">
      <div class="ai-result__label">
        {{ $t('ai.resultLabel') }}
        <el-tag v-if="saved" size="small" type="success" effect="plain">{{ $t('ai.saved') }}</el-tag>
      </div>
      <div class="ai-result__text">{{ result }}</div>
      <div class="ai-result__ops">
        <el-button size="small" @click="copy">{{ $t('ai.copy') }}</el-button>
      </div>
    </div>
    </template>
    <template #footer>
      <el-button @click="hideDialog">{{ $t('common.close') }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import { MagicStick } from '@element-plus/icons-vue';
import { getAiOpinion } from '@/api/ai';
import { saveBugAiOpinion } from '@/api/bug';
import { saveRequirementAiOpinion } from '@/api/library';
import { ajaxBack } from '@/utils/request';
import { compositionDialogBase } from '@/composition/dialog/Base';

const { t } = useI18n({ useScope: 'global' });
const props = defineProps({
  entity: { type: String, default: 'bug' }, // bug | plan | requirement
  id: { type: String, default: '' },
  projectId: { type: String, default: '' },
});
const entityLabel = computed(() => ({
  bug: t('bug.title'), plan: t('plan.title'), requirement: t('lib.tabs.requirement'),
}[props.entity] || props.entity));

const { isShow, showDialog, hideDialog } = compositionDialogBase();
const instruction = ref('');
const loading = ref(false);
const saving = ref(false);
const result = ref('');
const saved = ref(false);
const configured = ref(false);

const checkStatus = async () => {
  try { configured.value = !!(await ajaxBack('/ai/status'))?.configured; } catch { configured.value = false; }
};

const run = async () => {
  loading.value = true;
  saved.value = false;
  try {
    const data = await getAiOpinion({
      entity: props.entity,
      id: props.id,
      project_id: props.projectId || undefined,
      instruction: instruction.value,
    });
    result.value = data?.opinion || '';
  } catch { /* 错误已由 request 层提示 */ } finally { loading.value = false; }
};

const save = async () => {
  if (!result.value) return;
  saving.value = true;
  try {
    if (props.entity === 'bug') await saveBugAiOpinion(props.id, result.value, props.projectId);
    else if (props.entity === 'requirement') await saveRequirementAiOpinion(props.id, result.value, props.projectId);
    saved.value = true;
    ElMessage.success(t('ai.savedToast'));
  } catch { /* 错误已由 request 层提示 */ } finally { saving.value = false; }
};

const copy = async () => {
  try { await navigator.clipboard.writeText(result.value); ElMessage.success(t('ai.copied')); }
  catch { ElMessage.warning(t('ai.copyManual')); }
};

const show = () => { instruction.value = ''; result.value = ''; saved.value = false; showDialog(); checkStatus(); };
const onClose = () => { instruction.value = ''; result.value = ''; saved.value = false };

defineExpose({ show, hideDialog });
</script>

<style scoped>
.ai-empty { font-size: 13px; color: var(--text-secondary); padding: 20px 0; }
.ai-hint { font-size: 12px; color: var(--text-tertiary); margin-bottom: 10px; line-height: 1.6; }
.ai-actions { margin-top: 12px; display: flex; gap: 8px; }
.ai-result { margin-top: 14px; }
.ai-result__label { font-size: 12px; color: var(--text-secondary); margin-bottom: 6px; display: flex; align-items: center; gap: 8px; }
.ai-result__text {
  font-size: 13px; line-height: 1.7; color: var(--text-primary); white-space: pre-wrap;
  background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-sm);
  padding: 12px 14px; max-height: 46vh; overflow: auto;
}
.ai-result__ops { margin-top: 8px; text-align: right; }
</style>
