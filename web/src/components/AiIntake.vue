<!-- AiIntake.vue — AI 辅助录入：多轮对话 + 实时草稿 + 可编辑表单 + 模型切换 + 思考过程
     确认闭环：父级 @extracted 返回 Promise，成功才关窗；失败保留会话/草稿并显示字段级错误 -->
<template>
  <el-dialog v-model="isShow" :fullscreen="true" :show-close="false" :title="$t('ai.title')" @close="onClose">
    <div v-if="!configured" class="ai-empty">
      <div>{{ $t('ai.notConfigured') }}</div>
      <el-button size="small" style="margin-top: 10px" @click="goAiConfig">{{ $t('ai.configTitle') }}</el-button>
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
            <el-tag v-if="isRecordMode && recordLabel" class="ctx-tag" size="small" type="info" effect="plain" :title="recordLabel">{{ $t('ai.ctxTag', { label: recordLabel }) }}</el-tag>
          </div>

          <div ref="chatScroll" class="chat-history">
            <div v-if="!messages.length" class="chat-empty">{{ $t('ai.hint') }}</div>
            <template v-for="(msg, i) in messages" :key="i">
              <div class="chat-msg" :class="'chat-' + msg.role">
                <div class="chat-role">{{ msg.role === 'user' ? $t('ai.you') : $t('ai.ai') }}</div>
                <div class="chat-text">{{ msg.content }}</div>
                <div v-if="msg.opinionPending" class="msg-actions">
                  <el-button size="small" type="primary" :loading="!!msg.saving" @click="saveOpinionMsg(msg)">{{ $t('ai.saveOpinion') }}</el-button>
                </div>
                <div v-else-if="msg.opinionSaved" class="msg-actions">
                  <el-tag size="small" type="success" effect="plain">{{ $t('ai.opinionSavedTag') }}</el-tag>
                </div>
                <el-button
                  v-if="msg.error"
                  class="retry-btn"
                  size="small"
                  text
                  type="primary"
                  :disabled="loading"
                  @click="onRetry"
                >{{ $t('ai.retry') }}</el-button>
              </div>
              <div v-if="msg.reasoning" class="chat-reasoning">
                <el-collapse>
                  <el-collapse-item :title="$t('ai.thinking')" name="r">
                    <div class="reasoning-text">{{ msg.reasoning }}</div>
                  </el-collapse-item>
                </el-collapse>
              </div>
            </template>
            <div v-if="loading" class="chat-loading">
              <el-icon class="is-loading" style="vertical-align: -2px; margin-right: 4px"><Loading /></el-icon>{{ $t('ai.thinkingNow') }}
            </div>
          </div>

          <div class="chat-input-bar">
            <div v-if="isRecordMode && enabledQuickActions.length" class="quick-actions">
              <el-button
                v-for="a in enabledQuickActions"
                :key="a"
                size="small"
                round
                plain
                type="primary"
                :disabled="loading"
                @click="onQuickAction(a)"
              >{{ $t(QUICK_ACTION_LABELS[a]) }}</el-button>
            </div>
            <el-input
              v-model="instruction"
              type="textarea"
              :rows="3"
              :placeholder="$t('ai.placeholder')"
              :disabled="loading"
              @keydown.enter="onEnterKey"
            />
            <div class="chat-input-actions">
              <span class="input-hint">{{ $t('ai.inputHint') }}</span>
              <el-button v-if="loading" size="small" text @click="onStop">{{ $t('ai.stop') }}</el-button>
              <el-button type="primary" :loading="loading" :disabled="!instruction.trim()" @click="onSend">
                <el-icon><MagicStick /></el-icon>{{ $t('ai.extract') }}
              </el-button>
            </div>
          </div>
        </div>

        <!-- 右栏：实时草稿（与列表页一致；详情页模式下同样参与录入/创建） -->
        <div class="ai-right">
          <div class="draft-head">
            <span class="ai-form-label">{{ $t('ai.formLabel') }}</span>
            <el-button v-if="form" size="small" text :disabled="loading" @click="resetDraft">{{ $t('ai.reset') }}</el-button>
          </div>
          <div v-if="!form" class="ai-form-empty">{{ $t('ai.draftHint') }}</div>
          <template v-else>
            <div class="missing-row">
              <el-tag v-for="f in missingRequired" :key="f" type="warning" size="small" effect="plain">{{ $t('ai.fields.' + f) }} {{ $t('ai.missing') }}</el-tag>
            </div>
            <el-form label-width="90px" :model="form" class="ai-form">
              <el-form-item
                v-for="f in fields"
                :key="f.key"
                :label="$t('ai.fields.' + f.key)"
                :error="errors.find((e) => e.field === f.key)?.message"
              >
                <el-select
                  v-if="f.type === 'select' || f.type === 'options'"
                  v-model="form[f.key]"
                  :multiple="f.multiple === true"
                  :allow-create="f.type === 'options'"
                  filterable
                  clearable
                  :placeholder="f.type === 'options' ? $t('ai.customInput') : ''"
                  @update:model-value="markEdited(f.key)"
                >
                  <el-option v-for="o in optionList(f)" :key="o.value ?? o" :label="o.label ?? o" :value="o.value ?? o" />
                </el-select>
                <el-input
                  v-else
                  v-model="form[f.key]"
                  type="textarea"
                  :autosize="{ minRows: ['description', 'summary', 'acceptance', 'basis'].includes(f.key) ? 3 : 1 }"
                  @update:model-value="markEdited(f.key)"
                />
                <div v-if="manualEdited[f.key]" class="manual-mark">{{ $t('ai.manualEdited') }}</div>
              </el-form-item>
            </el-form>
          </template>
        </div>
      </div>
    </template>
    <template #footer>
      <el-button @click="hideDialog">{{ $t('common.cancel') }}</el-button>
      <el-button v-if="loading" :disabled="applying" @click="onStop">{{ $t('ai.stop') }}</el-button>
      <el-button
        v-if="form && !ready"
        :disabled="loading"
        @click="forceReady"
      >{{ $t('ai.forceReady') }}</el-button>
      <el-button v-if="applyFn" type="primary" :disabled="!form" :loading="applying" @click="onApply">{{ $t('ai.apply') }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref, reactive, computed, nextTick } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import { MagicStick, Loading } from '@element-plus/icons-vue';
import { ajaxBack, ajaxBackAll, ajaxPostBack } from '@/utils/request';
import { saveBugAiOpinion } from '@/api/bug';
import { saveRequirementAiOpinion } from '@/api/library';
import { compositionDialogBase } from '@/composition/dialog/Base';

const { t } = useI18n({ useScope: 'global' });
const router = useRouter();
const props = defineProps({
  entity: { type: String, default: 'bug' }, // bug | requirement | plan
  projectId: { type: String, default: '' },
  // 父级创建函数：async (data) => void；reject 时组件保留会话/草稿并展示字段级错误
  applyFn: { type: Function, default: null },
  // 详情页问答模式：传当前记录标识后，AI 会注入该记录及关联数据作为上下文；交互与列表页完全一致
  recordId: { type: String, default: '' },
  // 上下文标签文案（如「BUG-xxx 登录后崩溃」），仅展示用
  recordLabel: { type: String, default: '' },
  // 问答模式快捷能力：opinion=生成评审意见（bug/需求可保存回记录），planDraft=生成计划草稿（bug，交父级既有弹窗），update=AI 辅助更新（需求，交父级既有弹窗）
  quickActions: { type: Array, default: () => [] },
});
const isRecordMode = computed(() => !!props.recordId);
const emit = defineEmits(['extracted', 'closed', 'open-plan-draft', 'open-update', 'opinion-saved']);

const { isShow, showDialog, hideDialog } = compositionDialogBase();

// 对话状态
const instruction = ref('');
const loading = ref(false);
const applying = ref(false);
const configured = ref(false);
const ready = ref(false); // AI 是否已收集到足够信息
const messages = ref([]); // [{ role, content, reasoning?, error? }]
const chatScroll = ref(null);

// 表单状态
const form = ref(null);
const errors = ref([]); // 保存失败后的字段级错误 [{ field, message }]
const manualEdited = reactive({}); // key -> true，用户手改过的字段（AI 后续不覆盖）

// 模型配置
const models = ref([]);
const activeModelId = ref('');

// 表单字段定义（key 与后端 INTAKE_FIELDS 一致）
const fieldDefs = {
  bug: [
    { key: 'title', type: 'text', required: true },
    { key: 'type', type: 'options', options: [] }, // 远程项目分类，可自定义输入
    { key: 'severity', type: 'select', options: ['critical', 'high', 'normal', 'low'] },
    { key: 'description', type: 'text', required: true },
    { key: 'steps', type: 'text' },
    { key: 'expected', type: 'text' },
    { key: 'actual', type: 'text' },
    { key: 'code_location', type: 'text' },
    { key: 'env', type: 'text' },
  ],
  requirement: [
    { key: 'id', type: 'text', required: true },
    { key: 'kind', type: 'select', options: ['requirement', 'pending', 'decision', 'anomaly'] },
    { key: 'title', type: 'text', required: true },
    { key: 'category', type: 'options', options: [] },
    { key: 'basis', type: 'text' },
    { key: 'related', type: 'text' },
  ],
  plan: [
    { key: 'title', type: 'text', required: true },
    { key: 'category', type: 'options', options: [] },
    { key: 'priority', type: 'select', options: ['P0', 'P1', 'P2', 'P3'] },
    { key: 'status', type: 'select', options: ['planning', 'in_progress'] },
    { key: 'requirement_ids', type: 'select', multiple: true, options: [], required: true },
    { key: 'summary', type: 'text' },
    { key: 'acceptance', type: 'text' },
  ],
};
const fields = computed(() => fieldDefs[props.entity] || []);
const missingRequired = computed(() => fields.value
  .filter((f) => f.required && (!form.value || form.value[f.key] === undefined || form.value[f.key] === null || form.value[f.key] === '' || (Array.isArray(form.value[f.key]) && !form.value[f.key].length)))
  .map((f) => f.key));

// 项目上下文：需求候选/分类候选（计划/需求用），Bug 分类候选
const projectOptions = ref({ requirements: [], requirementCats: [], bugTypes: [] });
const loadProjectOptions = async () => {
  projectOptions.value = { requirements: [], requirementCats: [], bugTypes: [] };
  if (!props.projectId) return;
  try {
    if (props.entity === 'plan' || props.entity === 'requirement') {
      const rows = await ajaxBackAll('/requirements', { project_id: props.projectId, kind: 'requirement' });
      projectOptions.value.requirements = rows.filter((x) => x.kind === 'requirement').map((x) => ({ label: `${x.id} ${x.title}`.slice(0, 60), value: x.id }));
      projectOptions.value.requirementCats = [...new Set(rows.map((x) => x.category).filter(Boolean))];
    }
    if (props.entity === 'bug') {
      const r = await ajaxBack('/bugs/categories', { project_id: props.projectId });
      projectOptions.value.bugTypes = Array.isArray(r) ? r : (r?.list || []);
    }
  } catch { /* 上下文加载失败不阻塞录入 */ }
};
const optionList = (f) => {
  if (f.key === 'requirement_ids') return projectOptions.value.requirements;
  if (f.key === 'type') return projectOptions.value.bugTypes;
  if (f.key === 'category') return projectOptions.value.requirementCats;
  return f.options || [];
};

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
  } catch {
    ElMessage.warning(t('ai.modelSwitchFailed'));
  }
};

const goAiConfig = () => {
  hideDialog();
  router.push({ name: 'ai-config' });
};

const insertNewline = () => {
  instruction.value += '\n';
};

// 回车发送；输入法组词中的回车（isComposing）不发送；Shift+Enter 换行
const onEnterKey = (e) => {
  if (e.isComposing || e.keyCode === 229) return;
  e.preventDefault();
  if (e.shiftKey) { insertNewline(); return; }
  onSend();
};

// 用户手改标记：被手改的字段后续 AI 返回不再覆盖
const markEdited = (key) => { manualEdited[key] = true; };

// 问答模式快捷能力：意见（直接生成/保存）、计划草稿与字段更新（打开父级既有弹窗）
const QUICK_ACTION_LABELS = { opinion: 'ai.quickOpinion', planDraft: 'ai.quickPlanDraft', update: 'ai.quickUpdate' };
const enabledQuickActions = computed(() => (props.quickActions || []).filter((a) => QUICK_ACTION_LABELS[a]));
const canSaveOpinion = computed(() => ['bug', 'requirement'].includes(props.entity));
const onQuickAction = (action) => {
  if (action === 'opinion') runOpinion();
  else if (action === 'planDraft') emit('open-plan-draft');
  else if (action === 'update') emit('open-update');
};

const runOpinion = async () => {
  if (loading.value || !props.recordId) return;
  loading.value = true;
  errors.value = [];
  abortCtrl = new AbortController();
  messages.value.push({ role: 'user', content: t('ai.askOpinion') });
  await scrollToBottom();
  try {
    const data = await ajaxPostBack('/ai/opinion', {
      entity: props.entity,
      id: props.recordId,
      project_id: props.projectId || undefined,
      instruction: '',
    }, { timeout: 120000, signal: abortCtrl?.signal });
    const opinion = data?.opinion || '';
    messages.value.push({
      role: 'assistant',
      content: opinion || t('ai.opinionEmpty'),
      opinionText: opinion,
      opinionPending: !!opinion && canSaveOpinion.value,
    });
  } catch (e) {
    if (e?.aborted) messages.value.push({ role: 'assistant', content: t('ai.stopped') });
    else messages.value.push({ role: 'assistant', error: true, content: `${t('ai.requestFailed')}: ${e?.message || e?.errors?.[0]?.message || t('message.networkError')}` });
  } finally {
    loading.value = false;
    abortCtrl = null;
    await scrollToBottom();
  }
};

const saveOpinionMsg = async (msg) => {
  if (msg.saving) return;
  msg.saving = true;
  try {
    if (props.entity === 'bug') await saveBugAiOpinion(props.recordId, msg.opinionText || msg.content, props.projectId);
    else if (props.entity === 'requirement') await saveRequirementAiOpinion(props.recordId, msg.opinionText || msg.content, props.projectId);
    msg.opinionPending = false;
    msg.opinionSaved = true;
    ElMessage.success(t('message.saveSuccess'));
    emit('opinion-saved');
  } catch (e) {
    ElMessage.error(e?.message || e?.errors?.[0]?.message || t('message.saveFailed'));
  } finally { msg.saving = false; }
};

// 把 AI 返回的字段合并进表单（用户手改过的字段不覆盖）
const mergeForm = (formData) => {
  if (form.value) {
    for (const [k, v] of Object.entries(formData)) {
      if (v === undefined || v === null || v === '') continue;
      if (manualEdited[k]) continue;
      form.value[k] = v;
    }
  } else {
    const init = {};
    for (const f of fields.value) {
      const v = formData[f.key];
      init[f.key] = (v === undefined || v === null) ? (f.multiple ? [] : '') : v;
    }
    form.value = init;
  }
};

const markUserFieldsTouched = () => {};

const runExtract = async (userMsg) => {
  const history = messages.value
    .filter((m) => !m.error && (m.role === 'user' || m.role === 'assistant'))
    .map((m) => ({ role: m.role, content: m.content }));
  const data = await ajaxPostBack('/ai/extract', {
    entity: props.entity,
    project_id: props.projectId || undefined,
    text: userMsg,
    history,
    record_id: props.recordId || undefined,
  }, { timeout: 120000, signal: abortCtrl?.signal });
  const fieldsData = (data && data.schema && typeof data.schema === 'object') ? data.schema : data;
  // 意图分流：chat=提问/闲聊，只在对话里回答，不出草稿；intake=要录入，出草稿
  const intent = fieldsData?.intent || 'chat';
  const aiContent = fieldsData?.response || fieldsData?.title || '(请补充信息)';
  messages.value.push({ role: 'assistant', content: aiContent, reasoning: data?.reasoning || null });
  const fieldEntries = Object.entries(fieldsData || {})
    .filter(([k, v]) => !['response', 'ready', 'intent'].includes(k)
      && v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && v.length === 0));
  if (intent !== 'chat' || fieldEntries.length || fieldsData?.ready === true) {
    if (!form.value) initForm();
    if (fieldEntries.length) {
      const { response: _resp, ready: _rd, intent: _it, ...formData } = fieldsData;
      if (props.entity === 'plan' && !Array.isArray(formData.requirement_ids)) {
        formData.requirement_ids = formData.requirement_ids ? [String(formData.requirement_ids)] : [];
      }
      mergeForm(formData);
    }
  }
  if (fieldsData?.ready === true) ready.value = true;
};

let abortCtrl = null;
const initForm = () => {
  const init = {};
  for (const f of fields.value) init[f.key] = f.multiple ? [] : '';
  form.value = init;
};

const onSend = async () => {
  if (!instruction.value.trim() || loading.value) return;
  const userMsg = instruction.value.trim();
  instruction.value = '';
  loading.value = true;
  errors.value = [];
  abortCtrl = new AbortController();
  messages.value.push({ role: 'user', content: userMsg });
  await scrollToBottom();
  try {
    await runExtract(userMsg);
  } catch (e) {
    if (e?.aborted) {
      messages.value.push({ role: 'assistant', content: t('ai.stopped') });
    } else {
      messages.value.push({
        role: 'assistant',
        error: true,
        content: `${t('ai.requestFailed')}: ${e?.message || e?.errors?.[0]?.message || t('message.networkError')}`,
      });
    }
  } finally {
    loading.value = false;
    abortCtrl = null;
    await scrollToBottom();
  }
};

const onStop = () => {
  if (abortCtrl) abortCtrl.abort();
};

const onRetry = async () => {
  // 移除错误气泡，重发上一条用户消息
  const lastUser = [...messages.value].reverse().find((m) => m.role === 'user');
  if (!lastUser || loading.value) return;
  const idx = messages.value.findIndex((m) => m.role === 'user' && m.content === lastUser.content);
  if (idx >= 0) messages.value.splice(idx, 1);
  instruction.value = lastUser.content;
  await onSend();
};

const forceReady = async () => {
  if (loading.value) return;
  loading.value = true;
  errors.value = [];
  try {
    // 让 AI 把已有信息整理成完整草稿（若还没有草稿先建空表单）
    if (!form.value) initForm();
    instruction.value = '';
    messages.value.push({ role: 'user', content: t('ai.forceReadyPrompt') });
    await runExtract(t('ai.forceReadyPrompt'));
  } catch (e) {
    messages.value.push({ role: 'assistant', error: true, content: `${t('ai.requestFailed')}: ${e?.message || e}` });
  } finally {
    loading.value = false;
    await scrollToBottom();
  }
};

const resetDraft = () => {
  form.value = null;
  ready.value = false;
  errors.value = [];
  Object.keys(manualEdited).forEach((k) => delete manualEdited[k]);
};

const scrollToBottom = async () => {
  await nextTick();
  if (chatScroll.value) chatScroll.value.scrollTop = chatScroll.value.scrollHeight;
};

const onApply = async () => {
  if (!form.value) return;
  // 前端先做必填校验
  if (missingRequired.value.length) {
    ElMessage.warning(t('ai.missingFields', { fields: missingRequired.value.map((k) => t('ai.fields.' + k)).join('、') }));
    return;
  }
  applying.value = true;
  errors.value = [];
  const payload = JSON.parse(JSON.stringify(form.value));
  try {
    if (props.applyFn) {
      // 等待父级创建结果：成功才关窗；失败保留会话/草稿并展示字段级错误
      await props.applyFn(payload);
    }
    emit('extracted', { entity: props.entity, data: payload });
    hideDialog();
  } catch (e) {
    const list = Array.isArray(e?.errors) ? e.errors : [];
    if (list.length) {
      errors.value = list.map((x) => ({ field: String(x.field || '').split('.')[0], message: x.message }));
      ElMessage.error(list[0]?.message || t('message.saveFailed'));
    } else {
      ElMessage.error(e?.message || t('message.saveFailed'));
    }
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
  errors.value = [];
  Object.keys(manualEdited).forEach((k) => delete manualEdited[k]);
  showDialog();
  checkStatus();
  loadModels();
  loadProjectOptions();
};
const onClose = () => {
  instruction.value = '';
  form.value = null;
  ready.value = false;
  messages.value = [];
  errors.value = [];
  Object.keys(manualEdited).forEach((k) => delete manualEdited[k]);
  emit('closed');
};

defineExpose({ show, hideDialog });
</script>

<style scoped>
.ai-layout { display: grid; grid-template-columns: 340px 1fr; gap: 16px; height: calc(100vh - 140px); }
.ctx-tag { max-width: 240px; overflow: hidden; text-overflow: ellipsis; }
.quick-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.msg-actions { margin-top: 6px; display: flex; gap: 6px; align-items: center; }
.ai-left { display: flex; flex-direction: column; gap: 10px; overflow: hidden; }
.ai-right { display: flex; flex-direction: column; overflow-y: auto; padding-left: 4px; border-left: 1px solid var(--border); }

.model-bar { display: flex; align-items: center; gap: 8px; flex: none; }
.model-label { font-size: 12px; color: var(--text-secondary); white-space: nowrap; }

.chat-history { flex: 1; overflow-y: auto; padding-right: 4px; display: flex; flex-direction: column; gap: 8px; }
.chat-empty { font-size: 12px; color: var(--text-tertiary); line-height: 1.6; padding: 8px 0; }
.chat-msg { padding: 8px 10px; border-radius: 6px; font-size: 12px; line-height: 1.5; }
.chat-user { background: var(--bg-hover, #f0f0f0); }
.chat-assistant { background: var(--bg-active, #e8f5e9); }
.chat-assistant.chat-error { background: var(--el-color-danger-light-9, #fdf0f0); }
.chat-role { font-size: 10px; color: var(--text-tertiary); margin-bottom: 4px; text-transform: uppercase; }
.chat-text { white-space: pre-wrap; word-break: break-word; font-family: inherit; font-size: 13px; }
.retry-btn { margin-top: 4px; }
.chat-reasoning { margin: 2px 0 8px; }
.reasoning-text { font-size: 11px; color: var(--text-tertiary); white-space: pre-wrap; line-height: 1.5; max-height: 200px; overflow-y: auto; }
.chat-loading { font-size: 12px; color: var(--text-tertiary); padding: 4px 0; }

.chat-input-bar { display: flex; flex-direction: column; gap: 8px; flex: none; }
.chat-input-actions { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.input-hint { font-size: 11px; color: var(--text-tertiary); }

.draft-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
.missing-row { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
.manual-mark { font-size: 11px; color: var(--text-tertiary); margin-top: 2px; }
.ai-form-label { font-size: 12px; color: var(--text-secondary); }
.ai-form { max-height: calc(100vh - 260px); overflow-y: auto; }
.ai-form-empty { display: flex; align-items: center; justify-content: center; color: var(--text-tertiary); font-size: 13px; padding: 40px 0; }
.ai-empty { font-size: 13px; color: var(--text-secondary); padding: 20px 0; text-align: center; }
:deep(.el-dialog) { display: flex; flex-direction: column; }
:deep(.el-dialog__header) { flex: none; }
:deep(.el-dialog__body) { flex: 1; min-height: 0; overflow: hidden; padding: 16px 20px; }
:deep(.el-dialog__footer) { flex: none; }
</style>
