<!-- AiUpdate.vue — AI 辅助更新：多轮对话 + 字段对比可编辑 + 模型切换 + 思考过程 -->
<template>
  <el-dialog v-model="isShow" :fullscreen="true" :show-close="false" :title="$t('ai.updateTitle')" @close="onClose">
    <div class="update-layout">
      <!-- 左栏：对话输入 -->
      <div class="update-left">
        <!-- 模型切换 -->
        <div class="model-bar">
          <span class="model-label">{{ $t('ai.model') }}</span>
          <el-select v-model="activeModelId" size="small" style="width: 180px" @change="onModelChange">
            <el-option v-for="m in models" :key="m.id" :label="m.name || m.id" :value="m.id" />
          </el-select>
        </div>

        <!-- 对话历史 -->
        <div ref="chatScroll" class="chat-history">
          <div v-if="!messages.length" class="chat-empty">{{ $t('ai.updateHint') }}</div>
          <template v-for="(msg, i) in messages" :key="i">
            <div class="chat-msg" :class="'chat-' + msg.role">
              <div class="chat-role">{{ msg.role === 'user' ? $t('ai.you') : $t('ai.ai') }}</div>
              <div class="chat-text">{{ msg.content }}</div>
            </div>
            <!-- 思考过程 -->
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

        <!-- 输入框 -->
        <div class="chat-input-bar">
          <el-input
            v-model="instruction"
            type="textarea"
            :rows="3"
            :placeholder="$t('ai.updatePlaceholder')"
            :disabled="loading"
            @keydown.enter.prevent="onSend"
          />
          <el-button type="primary" :loading="loading" :disabled="!instruction.trim()" @click="onSend">
            <el-icon><MagicStick /></el-icon>{{ $t('ai.generateUpdate') }}
          </el-button>
        </div>
      </div>

      <!-- 右栏：字段对比编辑 -->
      <div class="update-right">
        <div v-if="!form && !hasStructured" class="update-empty">{{ $t('ai.updateEmpty') }}</div>
        <div v-else-if="!form" class="update-empty">{{ $t('ai.updateCollecting') }}</div>
        <template v-else>
          <div class="update-form-label">{{ $t('ai.updateFormLabel') }}</div>
          <el-form label-width="100px" :model="form" class="update-form">
            <el-form-item v-for="f in fields" :key="f.key" :label="$t('ai.fields.' + f.key)">
              <el-select v-if="f.type === 'select'" v-model="form[f.key]" clearable>
                <el-option v-for="o in f.options" :key="o" :label="o" :value="o" />
              </el-select>
              <el-input
                v-else
                v-model="form[f.key]"
                type="textarea"
                :autosize="{ minRows: f.key === 'description' || f.key === 'summary' || f.key === 'acceptance' || f.key === 'steps' || f.key === 'basis' ? 3 : 1 }"
              />
              <div v-if="originals[f.key] && form[f.key] !== originals[f.key]" class="field-diff">
                <span class="field-diff__old">{{ originals[f.key] }}</span>
                <span class="field-diff__arrow">→</span>
                <span class="field-diff__new">{{ form[f.key] }}</span>
              </div>
              <div v-if="fieldError(f.key)" class="field-error">{{ fieldError(f.key) }}</div>
            </el-form-item>
          </el-form>

          <!-- 变更说明 -->
          <div v-if="changes.length" class="update-changes">
            <div class="update-changes__label">{{ $t('ai.changesLabel') }}</div>
            <div v-for="(c, i) in changes" :key="i" class="change-item">
              <span class="change-field">{{ c.field }}</span>
              <span class="change-arrow">→</span>
              <span class="change-reason">{{ c.reason }}</span>
            </div>
          </div>
        </template>
      </div>
    </div>

    <template #footer>
      <el-button @click="hideDialog">{{ $t('common.close') }}</el-button>
      <el-button type="primary" :disabled="!form || !hasChanges" :loading="applying" @click="onApply">
        {{ $t('ai.applyUpdate') }}
      </el-button>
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
  entity: { type: String, default: 'bug' }, // bug | plan | requirement
  id: { type: String, default: '' },
  projectId: { type: String, default: '' },
});
const emit = defineEmits(['updated', 'closed']);

const { isShow, showDialog, hideDialog } = compositionDialogBase();

// 对话状态
const instruction = ref('');
const loading = ref(false);
const applying = ref(false);
const messages = ref([]); // [{ role: 'user'|'assistant', content, reasoning? }]
const chatScroll = ref(null);

// 表单状态
const form = ref(null);
const originals = ref({});
const changes = ref([]);
const validationErrors = ref([]);
const hasStructured = ref(false); // AI 是否已返回结构化字段（即使未 ready）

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
    { key: 'code_location', type: 'text' },
    { key: 'env', type: 'text' },
    { key: 'status', type: 'select', options: ['open', 'in_progress', 'fixed', 'verified', 'closed', 'transferred', 'wont_fix', 'duplicate'] },
    { key: 'focus_reason', type: 'text' },
  ],
  plan: [
    { key: 'title', type: 'text' },
    { key: 'category', type: 'text' },
    { key: 'priority', type: 'select', options: ['P0', 'P1', 'P2', 'P3'] },
    { key: 'status', type: 'select', options: ['planning', 'in_progress', 'done', 'archived'] },
    { key: 'summary', type: 'text' },
    { key: 'acceptance', type: 'text' },
  ],
  requirement: [
    { key: 'title', type: 'text' },
    { key: 'category', type: 'text' },
    { key: 'basis', type: 'text' },
    { key: 'impl_status', type: 'text' },
    { key: 'related', type: 'text' },
  ],
};
const fields = computed(() => fieldDefs[props.entity] || []);

const hasChanges = computed(() => {
  if (!form.value) return false;
  return fields.value.some((f) => form.value[f.key] !== undefined && form.value[f.key] !== originals.value[f.key]);
});

const fieldError = (key) => {
  const err = validationErrors.value.find((e) => e.field === key || e.field.startsWith(key + '.'));
  return err ? err.message : null;
};

// 加载模型列表
const loadModels = async () => {
  try {
    const cfg = await ajaxBack('/ai/config');
    models.value = cfg?.models || [];
    activeModelId.value = cfg?.active || (models.value[0]?.id || '');
  } catch { /* 忽略 */ }
};

// 切换模型
const onModelChange = async () => {
  try {
    await ajaxPostBack('/ai/config/active', { id: activeModelId.value });
  } catch { /* 忽略 */ }
};

// 发送对话
const onSend = async () => {
  if (!instruction.value.trim() || loading.value) return;
  const userMsg = instruction.value.trim();
  instruction.value = '';
  loading.value = true;

  // 添加用户消息到历史
  messages.value.push({ role: 'user', content: userMsg });
  await scrollToBottom();

  try {
    // 构建 history（排除当前轮次的 user 消息，因为它已单独作为 user 发送）
    const history = messages.value.slice(0, -1).map((m) => ({
      role: m.role,
      content: m.content,
    }));
    const data = await ajaxPostBack('/ai/update-draft', {
      entity: props.entity,
      id: props.id,
      project_id: props.projectId || undefined,
      instruction: userMsg,
      history,
    });
    // AI 可能返回 { response, ready, ...fields } 或直接 { ...fields }（兼容旧格式）
    const raw = (data && data.schema && typeof data.schema === 'object') ? data.schema : data;
    // 显示自然语言回复而非原始 JSON
    const aiContent = raw?.response || '(请补充信息)';
    messages.value.push({
      role: 'assistant',
      content: aiContent,
      reasoning: data?.reasoning || null,
    });
    // ready=true 或 AI 返回了结构化字段，视为信息已足够
    const hasStructuredFields = raw && Object.keys(raw).some((k) => k !== 'response' && k !== 'ready' && raw[k] !== undefined && raw[k] !== null && raw[k] !== '');
    const isReady = raw?.ready === true || hasStructuredFields;
    if (isReady) {
      hasStructured.value = true;
      const { response, ready: _r, ...fieldsData } = raw || {};
      const filtered = {};
      for (const f of fields.value) {
        if (fieldsData[f.key] !== undefined && fieldsData[f.key] !== null && fieldsData[f.key] !== '') {
          filtered[f.key] = fieldsData[f.key];
        }
      }
      // 合并到现有表单（保留用户已编辑的值），首次则初始化
      if (form.value) {
        for (const [k, v] of Object.entries(filtered)) {
          if (v !== undefined && v !== null && v !== '') form.value[k] = v;
        }
      } else {
        form.value = filtered;
        originals.value = { ...filtered };
      }
      changes.value = data?.changes || [];
      validationErrors.value = data?.validationErrors || [];
    }
    await scrollToBottom();
  } catch { /* 错误已由 request 层提示 */ } finally { loading.value = false; }
};

const scrollToBottom = async () => {
  await nextTick();
  if (chatScroll.value) chatScroll.value.scrollTop = chatScroll.value.scrollHeight;
};

const onApply = () => {
  if (!form.value) return;
  emit('updated', { entity: props.entity, data: { ...form.value } });
  hideDialog();
};

const show = () => {
  instruction.value = '';
  form.value = null;
  changes.value = [];
  validationErrors.value = [];
  originals.value = {};
  hasStructured.value = false;
  messages.value = [];
  showDialog();
  loadModels();
};
const onClose = () => {
  instruction.value = '';
  form.value = null;
  changes.value = [];
  validationErrors.value = [];
  originals.value = {};
  hasStructured.value = false;
  messages.value = [];
  emit('closed');
};

defineExpose({ show, hideDialog });
</script>

<style scoped>
.update-layout { display: grid; grid-template-columns: 340px 1fr; gap: 16px; height: calc(100vh - 140px); }
.update-left { display: flex; flex-direction: column; gap: 10px; overflow: hidden; }
.update-right { display: flex; flex-direction: column; overflow-y: auto; padding-left: 4px; border-left: 1px solid var(--border); }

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

.update-form-label { font-size: 12px; color: var(--text-secondary); margin-bottom: 10px; }
.update-form { max-height: calc(100vh - 280px); overflow-y: auto; }
.update-empty { display: flex; align-items: center; justify-content: center; height: 100%; color: var(--text-tertiary); font-size: 13px; }
.field-error { margin-top: 4px; font-size: 11px; color: var(--danger, #f56c6c); }
.field-diff { margin-top: 4px; font-size: 11px; color: var(--text-tertiary); display: flex; gap: 4px; align-items: baseline; }
.field-diff__old { text-decoration: line-through; }
.field-diff__arrow { color: var(--text-tertiary); }
.field-diff__new { color: var(--success, #67c23a); }
.update-changes { margin-top: 12px; }
.update-changes__label { font-size: 12px; color: var(--text-secondary); margin-bottom: 6px; }
.change-item { font-size: 12px; color: var(--text-primary); padding: 4px 0; border-bottom: 1px dashed var(--border); display: flex; gap: 6px; align-items: baseline; }
.change-field { font-weight: 600; color: var(--text-secondary); white-space: nowrap; }
.change-arrow { color: var(--text-tertiary); }
.change-reason { color: var(--text-primary); flex: 1; }
:deep(.el-dialog) { display: flex; flex-direction: column; }
:deep(.el-dialog__header) { flex: none; }
:deep(.el-dialog__body) { flex: 1; min-height: 0; overflow: hidden; padding: 16px 20px; }
:deep(.el-dialog__footer) { flex: none; }
</style>
