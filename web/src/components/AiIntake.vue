<!-- AiIntake.vue — AI 辅助录入：粘贴自由文本 → AI 提取 → 可编辑表单 → 确认后创建 -->
<template>
  <el-dialog v-model="isShow" :title="$t('ai.title')" width="720px" @close="onClose">
    <div v-if="!configured" class="ai-empty">
      {{ $t('ai.notConfigured') }}
    </div>
    <template v-else>
      <div class="ai-hint">{{ $t('ai.hint') }}</div>
      <el-input
        v-model="text"
        type="textarea"
        :rows="9"
        class="mono-input"
        :placeholder="$t('ai.placeholder')"
      />
      <div class="ai-actions">
        <el-button type="primary" :loading="loading" @click="runExtract">
          <el-icon><MagicStick /></el-icon>{{ $t('ai.extract') }}
        </el-button>
      </div>

      <!-- 提取结果：可编辑表单（与正常录入一致，确认后才入库） -->
      <el-form v-if="form" label-width="90px" class="ai-form" :model="form">
        <el-form-item v-for="f in fields" :key="f.key" :label="$t('ai.fields.' + f.key)">
          <el-select v-if="f.type === 'select'" v-model="form[f.key]" clearable>
            <el-option v-for="o in f.options" :key="o" :label="o" :value="o" />
          </el-select>
          <el-input v-else v-model="form[f.key]" type="textarea" :autosize="{ minRows: f.key === 'description' || f.key === 'summary' || f.key === 'acceptance' ? 3 : 1 }" />
        </el-form-item>
      </el-form>
    </template>
    <template #footer>
      <el-button @click="hideDialog">{{ $t('common.cancel') }}</el-button>
      <el-button type="primary" :disabled="!form" :loading="applying" @click="onApply">{{ $t('ai.apply') }}</el-button>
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
  entity: { type: String, default: 'bug' }, // bug | requirement | plan
  projectId: { type: String, default: '' },
});
const emit = defineEmits(['extracted', 'closed']);

const { isShow, showDialog, hideDialog } = compositionDialogBase();
const text = ref('');
const loading = ref(false);
const applying = ref(false);
const form = ref(null);
const configured = ref(false);

const fieldDefs = {
  bug: [
    { key: 'title', type: 'text' },
    { key: 'type', type: 'text' },
    { key: 'severity', type: 'select', options: ['critical', 'high', 'normal', 'low'] },
    { key: 'description', type: 'text' },
    { key: 'steps', type: 'text' },
    { key: 'expected', type: 'text' },
    { key: 'actual', type: 'text' },
  ],
  requirement: [
    { key: 'title', type: 'text' },
    { key: 'category', type: 'text' },
    { key: 'basis', type: 'text' },
    { key: 'impl_status', type: 'text' },
    { key: 'related', type: 'text' },
  ],
  plan: [
    { key: 'title', type: 'text' },
    { key: 'category', type: 'text' },
    { key: 'priority', type: 'select', options: ['P0', 'P1', 'P2', 'P3'] },
    { key: 'status', type: 'select', options: ['planning', 'in_progress', 'done', 'archived'] },
    { key: 'summary', type: 'text' },
    { key: 'acceptance', type: 'text' },
  ],
};
const fields = computed(() => fieldDefs[props.entity] || []);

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
    form.value = { ...(data || {}) };
  } catch { /* 错误已由 request 层提示 */ } finally { loading.value = false; }
};

const onApply = async () => {
  if (!form.value) return;
  applying.value = true;
  try {
    // 交给父组件按 entity 创建（bug/requirement/plan 各自的落库逻辑）
    emit('extracted', { entity: props.entity, data: { ...form.value } });
    hideDialog();
  } finally { applying.value = false; }
};

const show = () => { text.value = ''; form.value = null; showDialog(); checkStatus(); };
const onClose = () => { text.value = ''; form.value = null; emit('closed'); };

defineExpose({ show, hideDialog });
</script>

<style scoped>
.ai-empty { font-size: 13px; color: var(--text-secondary); padding: 20px 0; }
.ai-hint { font-size: 12px; color: var(--text-tertiary); margin-bottom: 10px; line-height: 1.6; }
.mono-input :deep(textarea) { font-family: Consolas, Monaco, monospace; font-size: 12px; }
.ai-actions { margin-top: 12px; }
.ai-form { margin-top: 16px; border-top: 1px solid var(--border); padding-top: 14px; }
</style>
