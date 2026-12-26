<!-- AiChatFab.vue — 左侧浮动 AI 按钮 + 流式对话框（统一 AI 入口） -->
<template>
  <div>
    <!-- 浮动 AI 按钮 -->
    <el-tooltip :content="$t('ai.fabTitle')" placement="left">
      <el-button class="ai-fab" type="primary" circle @click="open">
        <el-icon><ChatDotRound /></el-icon>
      </el-button>
    </el-tooltip>

    <!-- AI 对话框 -->
    <el-dialog v-model="visible" :title="$t('ai.dialogTitle', { title: ctx.title || '' })" width="640px" top="6vh" @close="onClose">
      <div class="ai-ctx" v-if="ctx.recordId">
        <el-tag size="small" type="info" effect="light">{{ $t('ai.ctxRecord', { id: ctx.recordId }) }}</el-tag>
      </div>

      <!-- 目标 AI 客户端临时切换（发送即投递到该客户端） -->
      <div class="ai-target">
        <span class="ai-target__label">{{ $t('desktopAgent.targetPlaceholder') }}</span>
        <el-select
          v-model="targetClient"
          size="small"
          style="width:200px"
          :placeholder="$t('desktopAgent.targetPlaceholder')"
          filterable
          allow-create
          default-first-option
          clearable
          @change="onTargetClientChange"
        >
          <el-option v-for="c in targetClientOptions" :key="c" :label="c" :value="c" />
        </el-select>
      </div>

      <div class="ai-msgs" ref="boxRef">
        <BrandEmpty v-if="!messages.length" :text="$t('ai.chatEmpty')" :hint="$t('ai.chatEmptyHint')" />
        <div v-for="(m, i) in messages" :key="i" class="ai-msg" :class="'ai-msg--' + m.role">
          <div class="ai-msg__role">{{ m.role === 'user' ? $t('ai.you') : 'AI' }}</div>
          <div class="ai-msg__content">{{ m.content }}</div>
        </div>
        <div v-if="streaming" class="ai-msg ai-msg--assistant">
          <div class="ai-msg__role">AI</div>
          <div class="ai-msg__content">{{ $t('ai.sent') }}</div>
        </div>
      </div>

      <!-- 实体摘要面板：收件箱待处理消息 -->
      <div class="ai-inbox">
        <div class="ai-inbox__head">
          <span class="ai-inbox__title">{{ $t('ai.inboxTitle') }}</span>
          <el-button size="small" link @click="loadInbox">{{ $t('common.refresh') }}</el-button>
        </div>
        <BrandEmpty v-if="!inbox.length" :text="$t('ai.inboxEmpty')" :hint="$t('ai.inboxEmptyHint')" />
        <div v-for="it in inbox" :key="it.id" class="ai-inbox__item" @click="openInbox(it)">
          <div class="ai-inbox__row">
            <el-tag size="small" :type="inboxTagType(it.status)" effect="light">{{ $t('ai.inbox.' + it.status) }}</el-tag>
            <span class="ai-inbox__entity">{{ entityLabel(it.entity) }}</span>
            <span v-if="it.status === 'done'" class="ai-inbox__title-text">{{ it.result }}</span>
            <span v-else class="ai-inbox__title-text">{{ it.title || it.content.slice(0, 40) }}</span>
          </div>
        </div>
      </div>

      <div class="ai-send-row">
        <el-input
          v-model="input"
          type="textarea"
          :rows="2"
          resize="none"
          :placeholder="$t('ai.chatPlaceholder')"
          :disabled="streaming"
          @keydown.enter.prevent="send"
        />
        <el-button type="primary" :loading="streaming" :disabled="!input.trim()" @click="send">
          {{ $t('ai.chatSend') }}
        </el-button>
      </div>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, nextTick, onMounted, onUnmounted, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import { ChatDotRound } from '@element-plus/icons-vue';
import BrandEmpty from '@/components/brand/BrandEmpty.vue';
import { aiChatContext, aiChatOpen } from '@/composition/aiChat';
import { getInbox, createInbox } from '@/api/inbox';
import { dispatchInbox } from '@/api/desktopAgent';
import { targetClient, saveTargetClient } from '@/composition/desktopAgent';
import { useProjectStore } from '@/composition/projectStore';

const { t } = useI18n({ useScope: 'global' });

const { currentProjectId } = useProjectStore();

const visible = ref(false);
const messages = ref([]);
const input = ref('');
const streaming = ref(false);
const boxRef = ref(null);
const inbox = ref([]);
// 目标客户端临时切换：对话框内下拉，选项 = 当前已配置 + 本对话框用过的
const targetClientOptions = ref([]);
const onTargetClientChange = async (val) => {
  const title = String(val || '').trim();
  await saveTargetClient(title);
  if (title && !targetClientOptions.value.includes(title)) {
    targetClientOptions.value = [title, ...targetClientOptions.value];
  }
};

const ctx = aiChatContext;

const open = () => {
  visible.value = true;
  if (targetClient.value && !targetClientOptions.value.includes(targetClient.value)) {
    targetClientOptions.value = [targetClient.value, ...targetClientOptions.value];
  }
  loadInbox();
};
const onClose = () => { /* 保持 messages */ };

// 监听卡片/详情页的打开触发
watch(aiChatOpen, () => { open(); });

const send = async () => {
  const text = input.value.trim();
  if (!text || streaming.value) return;
  const projectId = ctx.value.projectId || currentProjectId.value || null;
  if (!projectId) return ElMessage.warning(t('ai.noProject'));
  messages.value.push({ role: 'user', content: text });
  input.value = '';
  streaming.value = true;
  try {
    // 方案 B：写入收件箱，由当前 agent 通过 MCP 拉取处理回写（不调模型 API）
    const created = await createInbox({
      project_id: projectId,
      entity: 'chat',
      entity_id: ctx.value.recordId || '',
      title: text.slice(0, 40),
      content: text,
    });
    await loadInbox();
    // 发送即自动投递：投递到顶部导航选定的目标 AI 客户端窗口（后台异步，立即返回）
    if (created?.id && targetClient.value) {
      try {
        await dispatchInbox(created.id, { project_id: projectId, client: targetClient.value, content: text });
        ElMessage.info(t('ai.dispatchSent', { client: targetClient.value }));
      } catch (e) {
        ElMessage.warning(t('ai.dispatchFailed', { msg: e?.message || '' }));
      }
    } else if (!targetClient.value) {
      ElMessage.warning(t('ai.noTargetClient'));
    }
  } catch (e) {
    ElMessage.error(e.message || t('ai.chatFailed'));
    messages.value.pop();
  } finally {
    streaming.value = false;
    await nextTick();
    if (boxRef.value) boxRef.value.scrollTop = boxRef.value.scrollHeight;
  }
};

const loadInbox = async () => {
  const projectId = ctx.value.projectId || currentProjectId.value || null;
  if (!projectId) { inbox.value = []; return; }
  try { inbox.value = await getInbox(projectId); } catch { inbox.value = []; }
};
const openInbox = (it) => { ElMessage.info(t('ai.inboxItem', { title: it.title || it.entity })); };
const inboxTagType = (s) => ({ pending: 'warning', claimed: 'primary', done: 'success' }[s] || 'info');
const entityLabel = (e) => ({ bug: 'Bug', plan: '计划', requirement: '需求' }[e] || e);

// WebSocket：agent 回写 inbox 后后端广播，前端自动刷新（自动回填，不逐字）
let ws = null;
const connectWs = () => {
  try {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/ws`);
    ws.onmessage = (ev) => {
      try {
        const j = JSON.parse(ev.data);
        if (j.type === 'inbox:new' || j.type === 'inbox:updated') loadInbox();
      } catch { /* ignore */ }
    };
    ws.onclose = () => { setTimeout(connectWs, 3000); }; // 断线重连
  } catch { /* ignore */ }
};
const closeWs = () => { try { ws?.close(); } catch { /* ignore */ } };

onMounted(() => { loadInbox(); connectWs(); });
onUnmounted(closeWs);
</script>

<style scoped>
.ai-fab {
  position: fixed;
  left: 26px;
  bottom: 34px;
  z-index: 1800;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.18);
}
.el-button.ai-fab { width: 44px; min-width: 44px; height: 44px; padding: 0; border-radius: 50%; font-size: 20px; }
.ai-ctx { margin-bottom: 10px; }
.ai-target { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
.ai-target__label { font-size: 12px; color: var(--text-tertiary); white-space: nowrap; }
.ai-msgs { display: flex; flex-direction: column; gap: 10px; height: 300px; overflow-y: auto; padding: 12px; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--bg-soft); }
.ai-msg { display: flex; flex-direction: column; gap: 3px; max-width: 85%; }
.ai-msg--user { align-self: flex-end; }
.ai-msg--assistant { align-self: flex-start; }
.ai-msg__role { font-size: 11px; color: var(--text-tertiary); }
.ai-msg__content { font-size: 13px; line-height: 1.6; padding: 8px 12px; border-radius: var(--radius-lg); white-space: pre-wrap; word-break: break-word; }
.ai-msg--user .ai-msg__content { background: var(--accent); color: #fff; }
.ai-msg--assistant .ai-msg__content { background: var(--bg-card); border: 1px solid var(--border); }
.ai-cursor { animation: blink 1s step-end infinite; }
@keyframes blink { 50% { opacity: 0; } }
.ai-inbox { border-top: 1px solid var(--border); margin-top: 12px; padding-top: 10px; }
.ai-inbox__head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
.ai-inbox__title { font-size: 13px; font-weight: 600; }
.ai-inbox__item { cursor: pointer; padding: 6px 0; border-bottom: 1px dashed var(--border); }
.ai-inbox__row { display: flex; align-items: center; gap: 8px; font-size: 12px; }
.ai-inbox__entity { font-weight: 500; }
.ai-inbox__title-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ai-send-row { display: flex; gap: 8px; align-items: flex-end; margin-top: 10px; }
.ai-send-row .el-textarea { flex: 1; }
</style>
