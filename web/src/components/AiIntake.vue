<!-- AiIntake.vue — AI 辅助录入：多轮对话 + 可编辑表单 + 模型切换 + 思考过程 -->
<template>
  <el-dialog v-model="isShow" :fullscreen="true" :show-close="false" :title="$t('ai.title')" @close="onClose">
    <div v-if="!configured" class="ai-empty">
      {{ $t('ai.notConfigured') }}
    </div>
    <template v-else>
      <div class="ai-layout">
        <!-- 左栏：对话 -->
        <div class="ai-left">
          <div class="model-bar">
            <span class="model-label">{{ $t('ai.model') }}</span>
            <el-select v-model="activeModelId" size="small" style="width: 180px" @change="onModelChange">
              <el-option v-for="m in models" :key="m.id" :label="m.name || m.id" :value="m.id" />
            </el-select>
          </div>

          <div ref="chatScroll" class="chat-history">
            <div v-if="!messages.length" class="chat-empty">{{ $t('ai.hint') }}</div>
            <template v-for="(msg, i) in messages" :key="i">
              <div class="chat-msg" :class="'chat-' + msg.role">
                <div class="chat-role">{{ msg.role === 'user' ? $t('ai.you') : $t('ai.ai') }}</div>
                <div class="chat-text">{{ msg.content }}</div>
              </div>
              <div v-if="msg.reasoning" class="chat-reasoning">
                <el-collapse>
                  <el-collapse-item :title="$t('ai.thinking')" name="r">
                    <div class="reasoning-text">{{ msg.reasoning }}</div>
                  </el-collapse-item>
                </el-collapse>
              </div>
            </template>
            <div v-if="loading" class="chat-loading">{{ $t('ai.thinking') }}...</div>
          </div>

          <div class="chat-input-bar">
            <el-input
              v-model="instruction"
              type="textarea"
              :rows="3"
              :placeholder="$t('ai.placeholder')"
              :disabled="loading"
              @keydown.enter.prevent="onSend"
            />
            <el-button type="primary" :loading="loading" :disabled="!instruction.trim()" @click="onSend">
              <el-icon><MagicStick /></el-icon>{{ $t('ai.extract') }}
            </el-button>
          </div>
        </div>

        <!-- 右栏：表单 -->
        <div class="ai-right">
          <div v-if="!ready" class="ai-form-empty">{{ $t('ai.collecting') }}</div>
          <template v-else-if="!form">
            <div class="ai-form-empty">{{ $t('ai.formEmpty') }}</div>
          </template>
          <template v-else>
            <div class="ai-form-label">{{ $t('ai.formLabel') }}</div>
            <el-form label-width="90px" :model="form" class="ai-form">
              <el-form-item v-for="f in fields" :key="f.key" :label="$t('ai.fields.' + f.key)">
                <el-select v-if="f.type === 'select'" v-model="form[f.key]" clearable>
                  <el-option v-for="o in f.options" :key="o" :label="o" :value="o" />
                </el-select>
                <el-input v-else v-model="form[f.key]" type="textarea" :autosize="{ minRows: f.key === 'description' || f.key === 'summary' || f.key === 'acceptance' || f.key === 'basis' ? 3 : 1 }" />
              </el-form-item>
            </el-form>
          </template>
        </div>
      </div>
    </template>
    <template #footer>
      <el-button @click="hideDialog">{{ $t('common.cancel') }}</el-button>
      <el-button type="primary" :disabled="!form" :loading="applying" @click="onApply">{{ $t('ai.apply') }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref, computed, nextTick } from 'vue';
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

// 对话状态
const instruction = ref('');
const loading = ref(false);
const applying = ref(false);
const configured = ref(false);
const ready = ref(false); // AI 是否已收集到足够信息
const messages = ref([]); // [{ role, content, reasoning? }]
const chatScroll = ref(null);

// 表单状态
const form = ref(null);

// 模型配置
const models = ref([]);
const activeModelId = ref('');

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

const loadModels = async () => {
  try {
    const cfg = await ajaxBack('/ai/config');
    models.value = cfg?.models || [];
    activeModelId.value = cfg?.active || (models.value[0]?.id || '');
  } catch { /* 忽略 */ }
};

const onModelChange = async () => {
  try {
    await ajaxPostBack('/ai/config/active', { id: activeModelId.value });
  } catch { /* 忽略 */ }
};

const onSend = async () => {
  if (!instruction.value.trim() || loading.value) return;
  const userMsg = instruction.value.trim();
  instruction.value = '';
  loading.value = true;

  messages.value.push({ role: 'user', content: userMsg });
  await scrollToBottom();

  try {
    const history = messages.value.slice(0, -1).map((m) => ({
      role: m.role,
      content: m.content,
    }));
    const data = await ajaxPostBack('/ai/extract', {
      entity: props.entity,
      project_id: props.projectId || undefined,
      text: userMsg,
      history,
    });
    // AI 可能返回 { entity, mode, schema: { response, ready, ...fields } } 或直接 { ...fields }
    const fields = (data && data.schema && typeof data.schema === 'object') ? data.schema : data;
    // ready=true 或 AI 返回了 title 等结构化字段，视为信息已足够
    const hasStructuredFields = fields && (fields.title || fields.description || fields.summary);
    const isReady = fields?.ready === true || hasStructuredFields;
    // 显示自然语言回复而非原始 JSON
    const aiContent = fields?.response || fields?.title || '(请补充信息)';
    messages.value.push({
      role: 'assistant',
      content: aiContent,
      reasoning: data?.reasoning || null,
    });
    // ready 时显示表单
    if (isReady) {
      ready.value = true;
      const { response, ready: _r, ...formData } = fields || {};
      if (form.value) {
        for (const [k, v] of Object.entries(formData)) {
          if (v !== undefined && v !== null && v !== '') form.value[k] = v;
        }
      } else {
        form.value = formData;
      }
    }
    await scrollToBottom();
  } catch { /* 错误已由 request 层提示 */ } finally { loading.value = false; }
};

const scrollToBottom = async () => {
  await nextTick();
  if (chatScroll.value) chatScroll.value.scrollTop = chatScroll.value.scrollHeight;
};

const onApply = async () => {
  if (!form.value) return;
  applying.value = true;
  try {
    emit('extracted', { entity: props.entity, data: { ...form.value } });
    hideDialog();
  } finally { applying.value = false; }
};

const checkStatus = async () => {
  try { configured.value = !!(await ajaxBack('/ai/status'))?.configured; } catch { configured.value = false; }
};

const show = () => {
  instruction.value = '';
  form.value = null;
  ready.value = false;
  messages.value = [];
  showDialog();
  checkStatus();
  loadModels();
};
const onClose = () => {
  instruction.value = '';
  form.value = null;
  ready.value = false;
  messages.value = [];
  emit('closed');
};

defineExpose({ show, hideDialog });
</script>

<style scoped>
.ai-layout { display: grid; grid-template-columns: 340px 1fr; gap: 16px; height: calc(100vh - 140px); }
.ai-left { display: flex; flex-direction: column; gap: 10px; overflow: hidden; }
.ai-right { display: flex; flex-direction: column; overflow-y: auto; padding-left: 4px; border-left: 1px solid var(--border); }

.model-bar { display: flex; align-items: center; gap: 8px; flex: none; }
.model-label { font-size: 12px; color: var(--text-secondary); white-space: nowrap; }

.chat-history { flex: 1; overflow-y: auto; padding-right: 4px; display: flex; flex-direction: column; gap: 8px; }
.chat-empty { font-size: 12px; color: var(--text-tertiary); line-height: 1.6; padding: 8px 0; }
.chat-msg { padding: 8px 10px; border-radius: 6px; font-size: 12px; line-height: 1.5; }
.chat-user { background: var(--bg-hover, #f0f0f0); }
.chat-assistant { background: var(--bg-active, #e8f5e9); }
.chat-role { font-size: 10px; color: var(--text-tertiary); margin-bottom: 4px; text-transform: uppercase; }
.chat-text { white-space: pre-wrap; word-break: break-word; font-family: Consolas, Monaco, monospace; font-size: 11px; }
.chat-reasoning { margin: 2px 0 8px; }
.reasoning-text { font-size: 11px; color: var(--text-tertiary); white-space: pre-wrap; line-height: 1.5; max-height: 200px; overflow-y: auto; }
.chat-loading { font-size: 12px; color: var(--text-tertiary); padding: 4px 0; }

.chat-input-bar { display: flex; flex-direction: column; gap: 8px; flex: none; }
.chat-input-bar .el-button { align-self: flex-end; }

.ai-form-label { font-size: 12px; color: var(--text-secondary); margin-bottom: 10px; }
.ai-form { max-height: calc(100vh - 220px); overflow-y: auto; }
.ai-form-empty { display: flex; align-items: center; justify-content: center; height: 100%; color: var(--text-tertiary); font-size: 13px; }
.ai-empty { font-size: 13px; color: var(--text-secondary); padding: 20px 0; }
:deep(.el-dialog) { display: flex; flex-direction: column; }
:deep(.el-dialog__header) { flex: none; }
:deep(.el-dialog__body) { flex: 1; min-height: 0; overflow: hidden; padding: 16px 20px; }
:deep(.el-dialog__footer) { flex: none; }
</style>
