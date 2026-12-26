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

      <div class="ai-msgs" ref="boxRef">
        <BrandEmpty v-if="!messages.length" :text="$t('ai.chatEmpty')" :hint="$t('ai.chatEmptyHint')" />
        <div v-for="(m, i) in messages" :key="i" class="ai-msg" :class="'ai-msg--' + m.role">
          <div class="ai-msg__role">{{ m.role === 'user' ? $t('ai.you') : 'AI' }}</div>
          <div class="ai-msg__content">{{ m.content }}</div>
        </div>
        <div v-if="streaming" class="ai-msg ai-msg--assistant">
          <div class="ai-msg__role">AI</div>
          <div class="ai-msg__content">{{ replyBuf }}<span class="ai-cursor">▍</span></div>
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
            <span class="ai-inbox__title-text">{{ it.title || it.content.slice(0, 40) }}</span>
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
import { ref, nextTick, onMounted, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import { ChatDotRound } from '@element-plus/icons-vue';
import BrandEmpty from '@/components/brand/BrandEmpty.vue';
import { aiChatContext, aiChatOpen } from '@/composition/aiChat';
import { getInbox } from '@/api/inbox';
import { useProjectStore } from '@/composition/projectStore';

const { t } = useI18n({ useScope: 'global' });

const { currentProjectId } = useProjectStore();

const visible = ref(false);
const messages = ref([]);
const input = ref('');
const streaming = ref(false);
const replyBuf = ref('');
const boxRef = ref(null);
const inbox = ref([]);

const ctx = aiChatContext;

const open = () => { visible.value = true; loadInbox(); };
const onClose = () => { /* 保持 messages */ };

// 监听卡片/详情页的打开触发
watch(aiChatOpen, () => { open(); });

const send = async () => {
  const text = input.value.trim();
  if (!text || streaming.value) return;
  const projectId = ctx.value.projectId || currentProjectId.value || null;
  messages.value.push({ role: 'user', content: text });
  input.value = '';
  streaming.value = true;
  replyBuf.value = '';
  const history = messages.value.slice(0, -1);
  try {
    const res = await fetch('/api/ai/chat/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: [{ role: 'user', content: text }],
        project_id: projectId,
        history,
        record_id: ctx.value.recordId || null,
        entity: ctx.value.entity || null,
      }),
    });
    if (!res.body) throw new Error('no stream');
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        const s = line.trim();
        if (!s.startsWith('data:')) continue;
        const payload = s.slice(5).trim();
        if (!payload) continue;
        let j = null;
        try { j = JSON.parse(payload); } catch { continue; }
        if (j.type === 'delta' && j.text) replyBuf.value += j.text;
        else if (j.type === 'error') throw new Error(j.message || t('ai.chatFailed'));
      }
    }
    if (replyBuf.value) messages.value.push({ role: 'assistant', content: replyBuf.value });
  } catch (e) {
    ElMessage.error(e.message || t('ai.chatFailed'));
  } finally {
    streaming.value = false;
    replyBuf.value = '';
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

onMounted(loadInbox);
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
