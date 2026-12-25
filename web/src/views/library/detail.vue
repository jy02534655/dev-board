<!-- detail.vue — 资料详情：文档原文 / 验收清单条目 / 需求台账条目 -->
<template>
  <el-dialog
    v-model="isShow"
    class="detail-dialog"
    :fullscreen="true"
    :show-close="false"
    :title="dialogTitle"
    @close="onClose"
  >
    <template #footer>
      <div class="detail-actions">
        <el-button v-if="type === 'requirement' && req" @click="$emit('editReq', req)">{{ $t('common.edit') }}</el-button>
        <el-button v-if="type === 'requirement' && req" @click="aiChatRef?.show()">{{ $t('ai.askAi') }}</el-button>
        <el-button type="primary" @click="hideDialog">{{ $t('common.close') }}</el-button>
      </div>
    </template>
    <!-- 文档原文 -->
    <template v-if="type === 'doc' && doc">
      <div class="doc-meta">
        <el-tag size="small" type="primary" effect="plain">{{ doc.category }}</el-tag>
        <span class="doc-path mono">{{ doc.path }}</span>
        <CopyId :text="doc.path" :label="$t('common.copyPath')" />
        <span class="doc-size">{{ sizeText(doc.size) }}</span>
        <span class="doc-time">{{ timeText(doc.created_at, doc.mtime || doc.updated_at) }}</span>
      </div>
      <div class="detail-scroll">
      <div class="doc-body">
        <FilePreview :path="doc.path" :content="doc.content" show-header />
      </div>
      </div>
    </template>

    <!-- 验收清单条目 -->
    <template v-else-if="type === 'acceptance' && acc">
      <div class="acc-head">
        <span class="acc-id mono">{{ acc.id }}<CopyId :text="acc.id" /></span>
        <el-tag size="small" type="primary" effect="plain">{{ $t('lib.seriesTag') }} {{ acc.series }}</el-tag>
        <span class="acc-section">{{ acc.section }}</span>
      </div>
      <div class="acc-sub">{{ timeText(acc.created_at, acc.updated_at) }}</div>
      <div class="detail-scroll">
      <div v-if="acc.must" class="acc-block">
        <div class="acc-label">{{ $t('lib.must') }}</div>
        <div class="acc-text">{{ acc.must }}</div>
      </div>
      <div v-if="acc.forbid" class="acc-block">
        <div class="acc-label">{{ $t('lib.forbid') }}</div>
        <div class="acc-text">{{ acc.forbid }}</div>
      </div>
      <div v-if="acc.method" class="acc-block">
        <div class="acc-label">{{ $t('lib.method') }}</div>
        <div class="acc-text">{{ acc.method }}</div>
      </div>
      <div v-if="acc.status" class="acc-block">
        <div class="acc-label">{{ $t('common.status') || '状态' }}</div>
        <div class="acc-text">{{ acc.status }}</div>
      </div>

      <div class="acc-block">
        <div class="acc-label">{{ $t('lib.testMap') }}</div>
        <template v-if="acc.test_file">
          <div class="acc-text mono">{{ acc.test_file }}</div>
          <div class="acc-sub">{{ acc.test_type }} · {{ acc.test_status }}</div>
        </template>
        <div v-else class="acc-sub">{{ $t('lib.noTestMap') }}</div>
      </div>

      <div v-if="acc.plan_ids.length" class="acc-block">
        <div class="acc-label">{{ $t('lib.relatedPlans') }}</div>
        <el-tag v-for="p in acc.plan_ids" :key="p" size="small" type="primary" effect="plain" class="chip" @click="$emit('goPlan', p)">{{ p }}</el-tag>
      </div>
      <div v-if="acc.bug_ids.length" class="acc-block">
        <div class="acc-label">{{ $t('lib.relatedBugs') }}</div>
        <el-tag v-for="b in acc.bug_ids" :key="b" size="small" type="warning" effect="plain" class="chip" @click="$emit('goBug', b)">{{ b }}</el-tag>
      </div>
      </div>
    </template>

    <!-- 需求台账条目 -->
    <template v-else-if="type === 'requirement' && req">
      <div class="acc-head">
        <span class="acc-id mono">{{ req.id }}<CopyId :text="req.id" /></span>
        <el-tag size="small" type="primary" effect="plain">{{ $t('lib.kind.' + req.kind) }}</el-tag>
        <el-tag v-if="req.status" size="small" type="info" effect="plain">{{ req.status }}</el-tag>
        <el-tag v-if="req.verified_at" size="small" type="success" effect="dark">{{ $t('lib.reqVerified') }}</el-tag>
      </div>
      <div class="req-title">{{ req.title }}</div>
      <div class="acc-sub">{{ req.category }}</div>
      <div class="acc-sub">{{ timeText(req.created_at, req.updated_at) }}</div>
      <div class="detail-scroll">

      <div v-if="req.impl_status" class="acc-block">
        <div class="acc-label">{{ req.kind === 'requirement' ? $t('lib.implStatus') : $t('lib.advice') }}</div>
        <div class="acc-text">{{ req.impl_status }}</div>
      </div>
      <div v-if="req.basis" class="acc-block">
        <div class="acc-label">{{ $t('lib.basis') }}</div>
        <div class="acc-text">{{ req.basis }}</div>
      </div>
      <div v-if="req.related" class="acc-block">
        <div class="acc-label">{{ $t('lib.relatedRaw') }}</div>
        <div class="acc-text">{{ req.related }}</div>
      </div>

      <div v-if="req.acceptance_ids.length" class="acc-block">
        <div class="acc-label">{{ $t('lib.acceptanceIds') }}（{{ $t('lib.clickToView') }}）</div>
        <el-tag v-for="a in req.acceptance_ids" :key="a" size="small" type="success" effect="plain" class="chip" @click="$emit('openAcceptance', a)">{{ a }}</el-tag>
      </div>
      <div v-if="req.acceptance_raw && !req.acceptance_ids.length" class="acc-block">
        <div class="acc-label">{{ $t('lib.acceptanceIds') }}</div>
        <div class="acc-text">{{ req.acceptance_raw }}</div>
      </div>
      <div v-if="req.plan_ids.length" class="acc-block">
        <div class="acc-label">{{ $t('lib.relatedPlans') }}</div>
        <el-tag v-for="p in req.plan_ids" :key="p" size="small" type="primary" effect="plain" class="chip" @click="$emit('goPlan', p)">{{ p }}</el-tag>
      </div>
      <div v-if="req.bug_ids.length" class="acc-block">
        <div class="acc-label">{{ $t('lib.relatedBugs') }}</div>
        <el-tag v-for="b in req.bug_ids" :key="b" size="small" type="warning" effect="plain" class="chip" @click="$emit('goBug', b)">{{ b }}</el-tag>
      </div>
      <div v-if="req.ai_opinion" class="acc-block ai-opinion-block">
        <div class="acc-label">
          {{ $t('ai.opinion') }}
          <el-tag size="small" type="success" effect="plain">{{ $t('ai.saved') }}</el-tag>
        </div>
        <div class="acc-text">{{ req.ai_opinion }}</div>
      </div>
      </div>
    </template>
  </el-dialog>

    <AiIntake
      ref="aiChatRef"
      entity="requirement"
      :project-id="req?.project_id || ''"
      :record-id="req?.key || ''"
      :record-label="req ? (req.id + ' ' + req.title) : ''"
      :quick-actions="['opinion', 'update']"
      :apply-fn="applyAiRequirement"
      @open-update="openAiUpdate"
      @opinion-saved="refreshReq"
    />
    <AiUpdate ref="updateRef" entity="requirement" :id="req?.key || ''" :project-id="req?.project_id || ''" @updated="onReqAiUpdated" />
</template>

<script setup>
import { ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import { compositionDialogBase } from '@/composition/dialog/Base';
import FilePreview from '@/components/file/preview.vue';
import AiIntake from '@/components/AiIntake.vue';
import CopyId from '@/components/CopyId.vue';
import AiUpdate from '@/components/AiUpdate.vue';
import { updateRequirement, getRequirement, createRequirement } from '@/api/library';

const { t } = useI18n({ useScope: 'global' });
const emit = defineEmits(['goPlan', 'goBug', 'openAcceptance', 'editReq', 'refresh']);

const type = ref('doc');
const doc = ref(null);
const acc = ref(null);
const req = ref(null);
const aiChatRef = ref(null);
const updateRef = ref(null);
const { isShow, showDialogByData, hideDialog } = compositionDialogBase();

const openAiUpdate = () => { updateRef.value?.show(); };
// 意见保存后重新拉取需求（ai_opinion 字段在详情展示）
const refreshReq = async () => {
  if (!req.value) return;
  try { req.value = await getRequirement(req.value.key, req.value.project_id); } catch { /* request 层已提示 */ }
};

// AI 录入新需求（与列表页同一创建链路，成功后通知列表刷新）
const applyAiRequirement = async (data) => {
  await createRequirement({
    project_id: req.value?.project_id,
    id: data.id,
    kind: data.kind || 'requirement',
    title: data.title || '(未命名需求)',
    category: data.category || '',
    basis: data.basis || '',
    related: data.related || '',
  });
  ElMessage.success(t('message.saveSuccess'));
  emit('refresh');
};

const dialogTitle = computed(() => {
  if (type.value === 'doc') return t('lib.docDetail');
  if (type.value === 'acceptance') return t('lib.accDetail');
  return t('lib.reqDetail');
});

const formatDateTime = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const timeText = (created, updated) => `${t('lib.time.created')} ${formatDateTime(created) || '—'} · ${t('lib.time.updated')} ${formatDateTime(updated) || '—'}`;

const sizeText = (size) => {
  const kb = (size || 0) / 1024;
  return kb >= 1024 ? `${(kb / 1024).toFixed(2)} MB` : `${kb.toFixed(1)} KB`;
};

const show = (tp, data) => {
  type.value = tp;
  doc.value = tp === 'doc' ? data : null;
  acc.value = tp === 'acceptance' ? data : null;
  req.value = tp === 'requirement' ? data : null;
  showDialogByData(true, data);
};

const onClose = () => { doc.value = null; acc.value = null; req.value = null; };

const onReqAiUpdated = async ({ data }) => {
  if (!req.value) return;
  try {
    const res = await updateRequirement(req.value.key, {
      project_id: req.value.project_id,
      title: data.title || undefined,
      category: data.category || undefined,
      basis: data.basis || undefined,
      impl_status: data.impl_status || undefined,
      related: data.related || undefined,
    });
    if (res?.data) req.value = res.data;
    ElMessage.success(t('message.saveSuccess'));
    emit('editReq', req.value);
  } catch { /* 错误已由 request 层提示 */ }
};

defineExpose({ show, hideDialog });
</script>

<style scoped>
.doc-meta { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
.detail-actions { display: flex; gap: 8px; justify-content: center; }
.detail-scroll { flex: 1; min-height: 0; overflow-y: auto; }
.doc-path { font-size: 12px; color: var(--text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.doc-size { font-size: 12px; color: var(--text-tertiary); flex: none; }
.doc-time { font-size: 12px; color: var(--text-tertiary); margin-left: auto; flex: none; }
.doc-body { box-sizing: border-box; height: 100%; min-height: 0; border: 1px solid var(--border); border-radius: var(--radius); padding: 0 12px 10px; overflow: hidden; }
.acc-head { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
.acc-id { font-size: 15px; font-weight: 700; color: var(--text-primary); }
.acc-section { font-size: 12px; color: var(--text-secondary); }
.acc-block { margin-top: 12px; }
.acc-label { font-size: 12px; color: var(--text-secondary); margin-bottom: 4px; }
.acc-text { font-size: 13px; color: var(--text-primary); line-height: 1.7; white-space: pre-wrap; word-break: break-word; background: var(--bg-secondary); border-radius: var(--radius-sm); padding: 8px 10px; }
.acc-sub { font-size: 12px; color: var(--text-secondary); margin-top: 6px; line-height: 1.6; }
.req-title { font-size: 15px; font-weight: 600; color: var(--text-primary); }
.chip { margin: 0 6px 6px 0; cursor: pointer; }
</style>
