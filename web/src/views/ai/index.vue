<!-- index.vue — AI 接入配置（多模型配置与切换） -->
<template>
  <div class="page-view">
    <div class="page-section">
      <div class="section-header">
        <span class="section-title">{{ $t('ai.configTitle') }}</span>
        <el-tag v-if="status.configured" type="success" size="small">{{ $t('ai.statusReady', { name: status.activeName }) }}</el-tag>
        <el-tag v-else type="info" size="small">{{ $t('ai.statusNotConfigured') }}</el-tag>
      </div>
      <div class="section-actions">
        <el-button type="primary" @click="openAdd">
          <el-icon><Plus /></el-icon>{{ $t('ai.addModel') }}
        </el-button>
        <el-button @click="loadAll">{{ $t('common.refresh') }}</el-button>
      </div>
      <div class="ai-hint">{{ $t('ai.configHint') }}</div>

      <div v-loading="loading" class="card-grid">
        <BrandEmpty v-if="!models.length && !loading" :text="$t('ai.configTitle')" :hint="$t('ai.noModels')" />
        <el-card
          v-for="m in models"
          :key="m.id"
          shadow="hover"
          class="model-card"
          :class="{ 'card-active': m.id === active }"
        >
          <div class="model-card__header">
            <span class="model-card__name">
              {{ m.name }}
              <el-tag v-if="m.id === active" size="small" type="success" effect="dark">{{ $t('ai.current') }}</el-tag>
            </span>
          </div>
          <div class="model-card__meta mono">{{ m.model || '—' }} · {{ m.base_url || '—' }}</div>
          <div class="model-card__key">{{ m.api_key ? $t('ai.hasKey') : $t('ai.noKey') }}</div>
          <div class="model-card__actions">
            <el-button size="small" :type="m.id === active ? 'success' : 'primary'" plain @click="onSwitch(m)">
              {{ m.id === active ? $t('ai.inUse') : $t('ai.switch') }}
            </el-button>
            <el-button size="small" link type="primary" @click="openEdit(m)">{{ $t('common.edit') }}</el-button>
            <el-button size="small" link type="danger" @click="onRemove(m)">{{ $t('common.delete') }}</el-button>
          </div>
        </el-card>
      </div>

      <el-dialog v-model="editVisible" :title="isEdit ? $t('ai.editModel') : $t('ai.addModel')" width="520px" @close="resetForm">
        <el-form ref="formRef" :model="form" label-width="90px">
          <el-form-item :label="$t('ai.modelName')" prop="name" :rules="[{ required: true, message: $t('ai.nameRequired'), trigger: 'blur' }]">
            <el-input v-model="form.name" />
          </el-form-item>
          <el-form-item :label="$t('ai.baseUrl')" prop="base_url">
            <el-input v-model="form.base_url" class="mono" :placeholder="$t('ai.baseUrlPlaceholder')" />
          </el-form-item>
          <el-form-item :label="$t('ai.apiKey')" prop="api_key">
            <el-input v-model="form.api_key" type="password" show-password :placeholder="$t('ai.apiKeyPlaceholder')" />
          </el-form-item>
          <el-form-item :label="$t('ai.modelName2')" prop="model" :rules="[{ required: true, message: $t('ai.modelRequired'), trigger: 'blur' }]">
            <el-input v-model="form.model" class="mono" :placeholder="$t('ai.modelPlaceholder')" />
          </el-form-item>
          <el-form-item :label="$t('ai.provider')">
            <el-select v-model="form.provider" style="width: 100%">
              <el-option :label="$t('ai.providerOpenai')" value="openai" />
              <el-option :label="$t('ai.providerAnthropic')" value="anthropic" />
            </el-select>
          </el-form-item>
        </el-form>
        <template #footer>
          <el-button @click="editVisible = false">{{ $t('common.cancel') }}</el-button>
          <el-button type="primary" :loading="saving" @click="onSave">{{ $t('common.save') }}</el-button>
        </template>
      </el-dialog>
    </div>

    <div class="page-section">
      <div class="section-header">
        <span class="section-title">{{ $t('ai.chatTitle') }}</span>
        <el-tag v-if="status.configured" size="small" type="success" effect="light">{{ $t('ai.chatModel', { name: activeModelName }) }}</el-tag>
        <el-tag v-else size="small" type="info" effect="light">{{ $t('ai.statusNotConfigured') }}</el-tag>
      </div>
      <div class="section-actions">
        <el-button size="small" :disabled="chatLoading" @click="onClearChat">
          <el-icon><Delete /></el-icon>{{ $t('ai.chatClear') }}
        </el-button>
      </div>

      <div class="chat-panel">
        <div class="chat-messages" ref="chatBoxRef">
          <BrandEmpty v-if="!chatMessages.length" :text="$t('ai.chatEmpty')" :hint="$t('ai.chatEmptyHint')" />
          <div v-for="(msg, i) in chatMessages" :key="i" class="chat-msg" :class="'chat-msg--' + msg.role">
            <div class="chat-msg__role">{{ msg.role === 'user' ? $t('ai.you') : activeModelName }}</div>
            <div class="chat-msg__content">{{ msg.content }}</div>
          </div>
        </div>
        <div v-if="chatError" class="chat-error">{{ chatError }}</div>
        <div class="chat-input-row">
          <el-input
            v-model="chatInput"
            type="textarea"
            :rows="2"
            resize="none"
            :placeholder="$t('ai.chatPlaceholder')"
            :disabled="chatLoading || !status.configured"
            @keydown.enter.prevent="onSendChat"
          />
          <el-button type="primary" :loading="chatLoading" :disabled="!chatInput.trim() || !status.configured" @click="onSendChat">
            <el-icon><Promotion /></el-icon>{{ $t('ai.chatSend') }}
          </el-button>
        </div>
      </div>
    </div>

    <div class="page-section">
      <div class="section-header">
        <span class="section-title">{{ $t('key.title') }}</span>
        <el-button size="small" @click="loadRotation">
          <el-icon><Refresh /></el-icon>{{ $t('common.refresh') }}
        </el-button>
      </div>
      <div class="key-hint">{{ $t('key.hint') }}</div>

      <el-card shadow="never" class="key-card">
        <div class="key-list">
          <div v-for="m in models" :key="m.id" class="key-row">
            <div class="key-row__main">
              <span class="key-row__name">{{ m.name }}</span>
              <el-tag size="small" :type="m.api_key ? 'success' : 'info'" effect="light">{{ m.api_key ? $t('key.hasKey') : $t('key.noKey') }}</el-tag>
            </div>
            <el-button size="small" link type="primary" @click="openRotate(m)">{{ $t('key.rotate') }}</el-button>
          </div>
          <BrandEmpty v-if="!models.length" :text="$t('key.title')" :hint="$t('key.noModels')" />
        </div>

        <div class="key-history">
          <div class="key-history__title">{{ $t('key.historyTitle') }}</div>
          <BrandEmpty v-if="!rotationLog.length" :text="$t('key.noHistory')" :hint="$t('key.noHistoryHint')" />
          <div v-for="(h, i) in rotationLog" :key="i" class="key-history__item">
            <span class="key-history__model">{{ h.model_name || h.model_id }}</span>
            <span class="key-history__time">{{ formatTime(h.rotated_at) }}</span>
            <span class="key-history__change">{{ h.old_key_masked }} → {{ h.new_key_masked }}</span>
          </div>
        </div>
      </el-card>
    </div>

    <el-dialog v-model="rotateVisible" :title="$t('key.rotateTitle')" width="460px">
      <el-form label-width="90px">
        <el-form-item :label="$t('key.newKey')">
          <el-input v-model="rotateForm.new_key" type="password" show-password :placeholder="$t('key.newKeyPlaceholder')" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="rotateVisible = false">{{ $t('common.cancel') }}</el-button>
        <el-button type="primary" :loading="rotating" @click="onRotate">{{ $t('key.confirmRotate') }}</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted, computed, nextTick } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Plus, Promotion, Delete, Refresh } from '@element-plus/icons-vue';
import { getAiConfig, saveAiConfig, setActiveModel, getAiStatus, chatWithAi, rotateAiKey, getKeyRotation } from '@/api/ai';
import { useProjectStore } from '@/composition/projectStore';
import BrandEmpty from '@/components/brand/BrandEmpty.vue';

const { t } = useI18n({ useScope: 'global' });

const loading = ref(false);
const saving = ref(false);
const models = ref([]);
const active = ref('');
const status = reactive({ configured: false, activeName: '' });

const editVisible = ref(false);
const isEdit = ref(false);
const form = reactive({ id: '', name: '', base_url: '', api_key: '', model: '', provider: 'openai' });

// 统一 AI 入口：对话面板
const { currentProjectId } = useProjectStore();
const chatMessages = ref([]); // [{ role, content }]
const chatInput = ref('');
const chatLoading = ref(false);
const chatError = ref('');
const chatBoxRef = ref(null);
const activeModelName = computed(() => models.value.find((m) => m.id === active.value)?.name || '');

// 密钥管理 + 轮换
const rotationLog = ref([]);
const rotateVisible = ref(false);
const rotateForm = reactive({ model_id: '', new_key: '' });
const rotating = ref(false);

const loadRotation = async () => {
  try { rotationLog.value = await getKeyRotation(); } catch { rotationLog.value = []; }
};

const openRotate = (m) => {
  rotateForm.model_id = m.id;
  rotateForm.new_key = '';
  rotateVisible.value = true;
};

const onRotate = async () => {
  if (!rotateForm.new_key.trim()) return ElMessage.warning(t('key.newKeyRequired'));
  rotating.value = true;
  try {
    const r = await rotateAiKey({ model_id: rotateForm.model_id, new_key: rotateForm.new_key.trim() });
    ElMessage.success(t('key.rotated', { name: r?.model_name || rotateForm.model_id }));
    rotateVisible.value = false;
    await loadAll();
    await loadRotation();
  } catch { /* 错误已由 request 层提示 */ } finally { rotating.value = false; }
};

const loadAll = async () => {
  loading.value = true;
  try {
    const cfg = await getAiConfig();
    models.value = cfg?.models || [];
    active.value = cfg?.active || '';
    const st = await getAiStatus();
    status.configured = !!st?.configured;
    status.activeName = st?.activeName || '';
  } catch { /* 错误已由 request 层提示 */ } finally { loading.value = false; }
};

const openAdd = () => {
  isEdit.value = false;
  Object.assign(form, { id: '', name: '', base_url: '', api_key: '', model: '', provider: 'openai' });
  editVisible.value = true;
};
const openEdit = (m) => {
  isEdit.value = true;
  Object.assign(form, { id: m.id, name: m.name, base_url: m.base_url, api_key: '', model: m.model, provider: m.provider || 'openai' });
  editVisible.value = true;
};
const resetForm = () => { Object.assign(form, { id: '', name: '', base_url: '', api_key: '', model: '', provider: 'openai' }); };

const onSave = async () => {
  if (!form.name.trim() || !form.model.trim()) return ElMessage.warning(t('ai.formRequired'));
  saving.value = true;
  try {
    const payload = {
      active: active.value,
      models: models.value.map((m) => ({
        ...m,
        name: m.id === form.id ? form.name : m.name,
        base_url: m.id === form.id ? form.base_url : m.base_url,
        api_key: m.id === form.id ? (form.api_key || '***') : m.api_key,
        model: m.id === form.id ? form.model : m.model,
        provider: m.id === form.id ? form.provider : (m.provider || 'openai'),
      })),
    };
    if (!isEdit.value) {
      payload.models.push({ id: `m${Date.now()}`, name: form.name, base_url: form.base_url, api_key: form.api_key, model: form.model, provider: form.provider });
    }
    await saveAiConfig(payload);
    ElMessage.success(t('message.saveSuccess'));
    editVisible.value = false;
    await loadAll();
  } catch { /* 错误已由 request 层提示 */ } finally { saving.value = false; }
};

const onSwitch = async (m) => {
  if (m.id === active.value) return;
  await setActiveModel(m.id);
  ElMessage.success(t('ai.switched', { name: m.name }));
  await loadAll();
};

const onRemove = (m) => {
  ElMessageBox.confirm(t('ai.removeConfirm', { name: m.name }), t('common.confirm'), { type: 'warning' })
    .then(async () => {
      const payload = { active: active.value, models: models.value.filter((x) => x.id !== m.id) };
      await saveAiConfig(payload);
      ElMessage.success(t('message.deleteSuccess'));
      await loadAll();
    }).catch(() => {});
};

const onSendChat = async () => {
  const text = chatInput.value.trim();
  if (!text || chatLoading.value) return;
  if (!status.configured) return ElMessage.warning(t('ai.notConfigured'));
  chatLoading.value = true;
  chatError.value = '';
  chatMessages.value.push({ role: 'user', content: text });
  chatInput.value = '';
  try {
    const r = await chatWithAi({ messages: chatMessages.value, project_id: currentProjectId.value || null });
    if (!r?.reply) {
      chatError.value = r?.message || t('ai.chatFailed');
      chatMessages.value.pop();
      return;
    }
    chatMessages.value.push({ role: 'assistant', content: r.reply || '' });
    await nextTick();
    if (chatBoxRef.value) chatBoxRef.value.scrollTop = chatBoxRef.value.scrollHeight;
  } catch (e) {
    chatError.value = e?.message || t('ai.chatFailed');
    chatMessages.value.pop();
  } finally { chatLoading.value = false; }
};

const onClearChat = () => { chatMessages.value = []; chatError.value = ''; };

const formatTime = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

onMounted(() => { loadAll(); loadRotation(); });
</script>

<style scoped>
.ai-hint { font-size: 12px; color: var(--text-secondary); margin-bottom: 12px; line-height: 1.6; }
.model-card { transition: box-shadow 0.15s, border-color 0.15s; }
.model-card:hover { box-shadow: var(--shadow-md); }
.card-active { box-shadow: 0 0 0 2px var(--el-color-success); }
.model-card__header { margin-bottom: 8px; }
.model-card__name { font-size: 15px; font-weight: 600; color: var(--text-primary); display: flex; align-items: center; gap: 6px; }
.model-card__meta { font-size: 12px; color: var(--text-secondary); margin-bottom: 4px; }
.model-card__key { font-size: 11px; color: var(--text-tertiary); margin-bottom: 12px; }
.model-card__actions { display: flex; align-items: center; gap: 6px; padding-top: 10px; border-top: 1px solid var(--border); }

/* 统一 AI 入口：对话面板 */
.chat-panel { display: flex; flex-direction: column; gap: 10px; }
.chat-messages {
  display: flex; flex-direction: column; gap: 10px;
  height: 320px; overflow-y: auto; padding: 12px;
  border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--bg-soft);
}
.chat-msg { display: flex; flex-direction: column; gap: 3px; max-width: 85%; }
.chat-msg--user { align-self: flex-end; }
.chat-msg--assistant { align-self: flex-start; }
.chat-msg__role { font-size: 11px; color: var(--text-tertiary); }
.chat-msg__content {
  font-size: 13px; line-height: 1.6; padding: 8px 12px;
  border-radius: var(--radius-lg); white-space: pre-wrap; word-break: break-word;
}
.chat-msg--user .chat-msg__content { background: var(--accent); color: #fff; }
.chat-msg--assistant .chat-msg__content { background: var(--bg-card); border: 1px solid var(--border); }
.chat-error { font-size: 12px; color: var(--danger); }
.chat-input-row { display: flex; gap: 8px; align-items: flex-end; }
.chat-input-row .el-textarea { flex: 1; }

/* 密钥管理 + 轮换 */
.key-hint { font-size: 12px; color: var(--text-secondary); margin-bottom: 12px; line-height: 1.6; }
.key-card { display: flex; flex-direction: column; gap: 16px; }
.key-list { display: flex; flex-direction: column; gap: 8px; }
.key-row { display: flex; align-items: center; justify-content: space-between; padding: 8px 0; border-bottom: 1px solid var(--border); }
.key-row:last-child { border-bottom: none; }
.key-row__main { display: flex; align-items: center; gap: 8px; }
.key-row__name { font-size: 14px; font-weight: 500; }
.key-history { border-top: 1px solid var(--border); padding-top: 12px; }
.key-history__title { font-size: 13px; font-weight: 600; margin-bottom: 8px; }
.key-history__item { display: flex; align-items: center; gap: 10px; font-size: 12px; padding: 4px 0; }
.key-history__model { font-weight: 500; min-width: 90px; }
.key-history__time { color: var(--text-tertiary); }
.key-history__change { font-family: var(--mono, monospace); color: var(--text-secondary); }
</style>
