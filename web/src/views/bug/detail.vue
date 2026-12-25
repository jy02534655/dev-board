<!-- detail.vue — Bug 详情 + 附件预览 -->
<template>
  <el-dialog v-model="isShow" class="detail-dialog" :fullscreen="true" :show-close="false" :title="$t('bug.detailTitle')" @close="onClose">
    <template #footer>
      <div class="detail-actions">
        <el-button type="primary" @click="onEdit">{{ $t('common.edit') }}</el-button>
        <el-button
          :type="bug?.archived ? 'warning' : 'info'"
          @click="onArchive"
        >{{ bug?.archived ? $t('bug.unarchive') : $t('bug.archive') }}</el-button>
        <el-button type="danger" @click="onDelete">{{ $t('common.delete') }}</el-button>
        <el-button v-if="bug" @click="aiChatRef?.show()">{{ $t('ai.askAi') }}</el-button>
        <el-button @click="hideDialog">{{ $t('common.close') }}</el-button>
      </div>
    </template>
    <template v-if="bug">
      <div class="detail-head">
        <span class="detail-head__id">
          <span class="detail-id mono">{{ bug.id }}</span>
          <CopyId :text="bug.id" />
        </span>
        <div class="detail-badges">
          <el-tag v-if="bug.focus" size="small" type="danger" effect="dark">{{ $t('bug.focusBadge') }}</el-tag>
          <el-tag v-if="bug.type" size="small" type="info" effect="plain">{{ bug.type }}</el-tag>
          <el-tag size="small" :class="'tag-' + bug.severity" effect="plain">{{ $t('bug.severity.' + bug.severity) }}</el-tag>
          <el-tag size="small" :type="statusType(bug.status)" effect="plain">{{ $t('bug.status.' + bug.status) }}</el-tag>
          <el-tag v-if="bug.verified_at" size="small" type="success" effect="dark">{{ $t('bug.checkVerified') }}</el-tag>
          <el-tag v-if="bug.archived" size="small" type="warning" effect="plain">{{ $t('bug.archive') }}</el-tag>
        </div>
      </div>
      <h3 class="detail-title">{{ bug.title }}</h3>

      <div class="detail-scroll">
      <el-alert
        v-if="bug.focus && bug.focus_reason"
        :title="bug.focus_reason"
        type="warning"
        :closable="false"
        show-icon
        class="detail-focus"
      />

      <el-descriptions :column="2" border size="small">
        <el-descriptions-item v-if="bug.plan_id" :label="$t('bug.card.plan')">
          <el-link type="primary" @click="goToPlan(bug.plan_id)">{{ bug.plan_id }}</el-link>
        </el-descriptions-item>
        <el-descriptions-item v-if="bug.linked_plan" :label="$t('bug.card.planStatus')">
          <el-tag size="small" :type="planStatusType(bug.linked_plan.status)" effect="plain">
            {{ $t('plan.status.' + bug.linked_plan.status) }}
          </el-tag>
          <el-link v-if="bug.linked_plan.title" type="primary" class="plan-title-link" @click="goToPlan(bug.linked_plan.id)">{{ bug.linked_plan.title }}</el-link>
        </el-descriptions-item>
        <el-descriptions-item :label="$t('bug.created')">{{ formatTime(bug.created_at) }}</el-descriptions-item>
        <el-descriptions-item :label="$t('bug.updated')">{{ formatTime(bug.updated_at) }}</el-descriptions-item>
        <el-descriptions-item v-if="bug.source" :label="$t('bug.fields.source')" :span="2">{{ bug.source }}</el-descriptions-item>
        <el-descriptions-item v-if="bug.related_bugs?.length" :label="$t('bug.fields.relatedBugs')" :span="2">
          <el-tag
            v-for="r in bug.related_bugs"
            :key="r"
            size="small"
            effect="plain"
            class="clickable-tag"
            @click="searchRelated(r)"
          >{{ r }}</el-tag>
        </el-descriptions-item>
      </el-descriptions>

      <div v-if="cleanDesc" class="detail-block">
        <div class="detail-block__label">{{ $t('bug.description') }}</div>
        <div class="detail-block__text">{{ cleanDesc }}</div>
      </div>
      <div v-if="bug.steps" class="detail-block">
        <div class="detail-block__label">{{ $t('bug.steps') }}</div>
        <div class="detail-block__text">{{ bug.steps }}</div>
      </div>
      <div v-if="bug.actual" class="detail-block">
        <div class="detail-block__label">{{ $t('bug.fields.actual') }}</div>
        <div class="detail-block__text">{{ bug.actual }}</div>
      </div>
      <div v-if="bug.expected" class="detail-block">
        <div class="detail-block__label">{{ $t('bug.fields.expected') }}</div>
        <div class="detail-block__text">{{ bug.expected }}</div>
      </div>
      <div v-if="bug.code_location" class="detail-block">
        <div class="detail-block__label">{{ $t('bug.fields.codeLocation') }}</div>
        <div class="detail-block__text mono">{{ bug.code_location }}</div>
      </div>
      <div v-if="bug.env" class="detail-block">
        <div class="detail-block__label">{{ $t('bug.env') }}</div>
        <div class="detail-block__text">{{ bug.env }}</div>
      </div>

      <template v-if="hasFixInfo">
        <el-divider content-position="left">{{ $t('bug.fields.fixInfo') }}</el-divider>
        <el-descriptions :column="2" border size="small">
          <el-descriptions-item v-if="bug.fix_info.fix_date" :label="$t('bug.fields.fixDate')">{{ bug.fix_info.fix_date }}</el-descriptions-item>
          <el-descriptions-item v-if="bug.fix_info.commit" :label="$t('bug.fields.commit')">
            <span class="mono">{{ bug.fix_info.commit }}</span>
          </el-descriptions-item>
          <el-descriptions-item v-if="bug.fix_info.gate_result" :label="$t('bug.fields.gateResult')" :span="2">{{ bug.fix_info.gate_result }}</el-descriptions-item>
        </el-descriptions>
        <div v-if="bug.fix_info.fix_note" class="detail-block">
          <div class="detail-block__text">{{ bug.fix_info.fix_note }}</div>
        </div>
      </template>

      <template v-if="bug.raw_md">
        <el-divider content-position="left">{{ $t('bug.fields.rawMd') }}</el-divider>
        <el-collapse>
          <el-collapse-item :title="$t('bug.fields.rawMdHint')" name="raw_md">
            <pre class="raw-md">{{ bug.raw_md }}</pre>
          </el-collapse-item>
        </el-collapse>
      </template>

      <div v-if="bug.ai_opinion" class="detail-block ai-opinion-block">
        <div class="detail-block__label">
          {{ $t('ai.opinion') }}
          <el-tag size="small" type="success" effect="plain">{{ $t('ai.saved') }}</el-tag>
        </div>
        <div class="detail-block__text">{{ bug.ai_opinion }}</div>
      </div>

      <div class="verify-header">
        <span class="verify-title">{{ $t('bug.verify.title') }}</span>
        <el-button size="small" type="primary" plain @click="openVerify">{{ $t('bug.verify.action') }}</el-button>
      </div>
      <div v-if="manualRuns.length || manualLoading" v-loading="manualLoading" class="verify-list">
        <div v-for="r in manualRuns" :key="r.id" class="verify-item">
          <div class="verify-item__meta">
            <el-tag size="small" :type="r.status === 'passed' ? 'success' : 'danger'" effect="plain">
              {{ r.status === 'passed' ? $t('bug.verify.passed') : $t('bug.verify.failed') }}
            </el-tag>
            <span class="verify-item__time">{{ formatTime(r.finished_at || r.started_at) }}</span>
          </div>
          <div class="verify-item__transition">{{ firstLine(r.output) }}</div>
          <div v-if="restLines(r.output)" class="verify-item__note">{{ restLines(r.output) }}</div>
        </div>
      </div>
      <div v-else class="hint-block">{{ $t('bug.verify.empty') }}</div>

      <el-divider content-position="left">{{ $t('bug.attachments') }}</el-divider>
      <div v-loading="attLoading" class="att-list">
        <div v-if="attachments.length === 0 && !attLoading" class="hint-block">{{ $t('bug.noAttachments') }}</div>
        <div v-for="a in attachments" :key="a.id" class="att-item">
          <div class="att-item__head">
            <el-icon><Document /></el-icon>
            <span class="att-item__name">{{ a.filename }}</span>
            <el-button size="small" link type="primary" @click="previewAtt(a)">{{ $t('bug.preview') }}</el-button>
            <el-button size="small" link type="primary" @click="downloadAtt(a)">{{ $t('bug.download') }}</el-button>
            <el-button size="small" link type="danger" @click="removeAtt(a)">{{ $t('common.delete') }}</el-button>
          </div>
          <div v-if="previewing === a.id" class="att-item__preview">
            <FilePreview :path="a.filename" :content="previewContent" show-header />
          </div>
        </div>
        <el-upload :show-file-list="false" :http-request="uploadAtt" accept="*">
          <el-button size="small" type="primary" plain><el-icon><Upload /></el-icon>{{ $t('bug.upload') }}</el-button>
        </el-upload>
      </div>
      </div>
    </template>
  </el-dialog>

  <el-dialog v-model="verifyVisible" append-to-body width="560px" :title="$t('bug.verify.dialogTitle')">
    <el-form label-width="90px" label-position="left">
      <el-form-item :label="$t('bug.verify.resultLabel')">
        <el-radio-group v-model="verifyForm.result">
          <el-radio value="passed">{{ $t('bug.verify.passed') }}</el-radio>
          <el-radio value="failed">{{ $t('bug.verify.failed') }}</el-radio>
        </el-radio-group>
      </el-form-item>
      <el-form-item :label="$t('bug.verify.targetStatus')">
        <el-select v-model="verifyForm.target_status" style="width: 100%">
          <el-option v-for="o in targetStatusOptions" :key="o.value" :label="o.label" :value="o.value" />
        </el-select>
      </el-form-item>
      <el-form-item :label="$t('bug.verify.note')">
        <el-input
          v-model="verifyForm.note"
          type="textarea"
          :rows="4"
          :placeholder="$t('bug.verify.notePlaceholder')"
        />
      </el-form-item>
      <el-form-item :label="$t('bug.attachments')">
        <el-upload
          v-model:file-list="verifyFiles"
          :auto-upload="false"
          :limit="1"
          accept="*"
        >
          <el-button size="small"><el-icon><Upload /></el-icon>{{ $t('bug.verify.pickFile') }}</el-button>
        </el-upload>
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="verifyVisible = false">{{ $t('common.cancel') }}</el-button>
      <el-button type="primary" :loading="verifySaving" @click="submitVerify">{{ $t('bug.verify.submit') }}</el-button>
    </template>
  </el-dialog>

    <AiIntake
      ref="aiChatRef"
      entity="bug"
      :project-id="bug?.project_id || ''"
      :record-id="bug?.id || ''"
      :record-label="bug ? (bug.id + ' ' + bug.title) : ''"
      :quick-actions="['opinion', 'planDraft']"
      :apply-fn="applyAiBug"
      @open-plan-draft="openPlanDraft"
      @opinion-saved="refreshBug"
    />

    <!-- AI 生成计划草稿：确认后建计划并关联本 Bug -->
    <el-dialog v-model="planDraftVisible" :title="$t('ai.planDraftTitle')" width="680px" @close="resetPlanDraft">
      <div class="ai-hint">{{ $t('ai.planDraftHint') }}</div>
      <el-form label-width="90px" :model="planDraft">
        <el-form-item :label="$t('ai.fields.title')">
          <el-input v-model="planDraft.title" />
        </el-form-item>
        <el-form-item :label="$t('ai.fields.category')">
          <el-input v-model="planDraft.category" />
        </el-form-item>
        <el-form-item :label="$t('ai.fields.priority')">
          <el-select v-model="planDraft.priority" clearable>
            <el-option v-for="p in ['P0', 'P1', 'P2', 'P3']" :key="p" :label="p" :value="p" />
          </el-select>
        </el-form-item>
        <el-form-item :label="$t('ai.fields.summary')">
          <el-input v-model="planDraft.summary" type="textarea" :rows="3" />
        </el-form-item>
        <el-form-item :label="$t('ai.fields.acceptance')">
          <el-input v-model="planDraft.acceptance" type="textarea" :rows="3" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="planDraftVisible = false">{{ $t('common.cancel') }}</el-button>
        <el-button type="primary" :loading="planSaving" @click="confirmPlanDraft">{{ $t('ai.confirmCreate') }}</el-button>
      </template>
    </el-dialog>
</template>

<script setup>
import { ref, reactive, computed, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Document, Upload } from '@element-plus/icons-vue';
import { ajaxBack, ajaxBackAll, ajaxPostBack, ajaxDeleteBack } from '@/utils/request';
import { verifyBug, removeBug, setBugArchived, editBug, getBug, addBug } from '@/api/bug';
import { addPlan } from '@/api/plan';
import { getAiPlanDraft } from '@/api/ai';
import { compositionDialogBase } from '@/composition/dialog/Base';
import FilePreview from '@/components/file/preview.vue';
import AiIntake from '@/components/AiIntake.vue';
import CopyId from '@/components/CopyId.vue';

const { t } = useI18n({ useScope: 'global' });
const router = useRouter();
const emit = defineEmits(['updated', 'edit']);

const bug = ref(null);
const aiChatRef = ref(null);

// 意见保存后刷新详情（ai_opinion 字段会在详情展示）
const refreshBug = async () => {
  if (!bug.value) return;
  try { bug.value = await getBug(bug.value.id, bug.value.project_id); } catch { /* request 层已提示 */ }
};

// AI 录入新 Bug（与列表页同一创建链路，成功后通知列表刷新）
const applyAiBug = async (data) => {
  await addBug({
    project_id: bug.value?.project_id,
    title: data.title || '(未命名问题)',
    type: data.type || '',
    severity: data.severity || 'normal',
    description: data.description || '',
    steps: data.steps || '',
    expected: data.expected || '',
    actual: data.actual || '',
    code_location: data.code_location || '',
    env: data.env || '',
    status: 'open',
  });
  ElMessage.success(t('message.saveSuccess'));
  emit('updated');
};

// AI 生成计划草稿
const planDraftVisible = ref(false);
const planSaving = ref(false);
const planDraft = reactive({ title: '', category: '', priority: '', summary: '', acceptance: '' });
const openPlanDraft = async () => {
  if (!bug.value) return;
  Object.assign(planDraft, { title: '', category: '', priority: '', summary: '', acceptance: '' });
  planDraftVisible.value = true;
  try {
    const data = await getAiPlanDraft({ project_id: bug.value.project_id, bug_id: bug.value.id });
    Object.assign(planDraft, {
      title: data?.title || bug.value.title || '',
      category: data?.category || bug.value.type || '',
      priority: data?.priority || '',
      summary: data?.summary || '',
      acceptance: data?.acceptance || '',
    });
  } catch { /* 错误已由 request 层提示 */ }
};
const resetPlanDraft = () => {
  Object.assign(planDraft, { title: '', category: '', priority: '', summary: '', acceptance: '' });
};
const confirmPlanDraft = async () => {
  if (!planDraft.title.trim()) return ElMessage.warning(t('ai.fields.title'));
  planSaving.value = true;
  try {
    const created = await addPlan({
      project_id: bug.value.project_id,
      title: planDraft.title,
      category: planDraft.category,
      priority: planDraft.priority,
      status: 'planning',
      config: { summary: planDraft.summary, acceptance: planDraft.acceptance },
    });
    // 关联本 Bug 到新计划
    if (created?.id) await editBug({ id: bug.value.id, project_id: bug.value.project_id, plan_id: created.id });
    ElMessage.success(t('ai.planCreated'));
    planDraftVisible.value = false;
  } catch { /* 错误已由 request 层提示 */ } finally { planSaving.value = false; }
};
const attachments = ref([]);
const attLoading = ref(false);
const previewing = ref(null);
const previewContent = ref('');

const { isShow, showDialogByData, hideDialog } = compositionDialogBase();

const statusType = (s) => ({
  open: 'danger', in_progress: 'warning', fixed: 'success',
  verified: 'primary', closed: 'info', transferred: 'warning',
  wont_fix: 'info', duplicate: 'info',
}[s] || 'info');

const planStatusType = (s) => ({
  planning: 'info', in_progress: 'warning', done: 'success', archived: 'info',
}[s] || 'info');

const formatTime = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const cleanDesc = computed(() => String(bug.value?.description || '').replace(/\[meta\][\s\S]*$/, '').trim());
const hasFixInfo = computed(() => {
  const f = bug.value?.fix_info || {};
  return !!(f.fix_date || f.commit || f.gate_result || f.fix_note);
});

const loadAttachments = async () => {
  if (!bug.value) return;
  attLoading.value = true;
  try {
    attachments.value = await ajaxBackAll('/attachments', { owner_type: 'bug', owner_id: bug.value.id, project_id: bug.value.project_id });
  } catch { attachments.value = []; } finally { attLoading.value = false; }
};

const previewAtt = async (a) => {
  if (previewing.value === a.id) { previewing.value = null; return; }
  const res = await fetch(`/api/attachments/${a.id}/download`);
  previewContent.value = await res.text();
  previewing.value = a.id;
};

const downloadAtt = (a) => { window.open(`/api/attachments/${a.id}/download`, '_blank'); };

const removeAtt = (a) => {
  ElMessageBox.confirm(t('common.confirm_delete') + ' "' + a.filename + '"?', t('common.confirm'), { type: 'warning' })
    .then(async () => {
      await ajaxDeleteBack(`/attachments/${a.id}`, { project_id: bug.value.project_id });
      ElMessage.success(t('message.deleteSuccess'));
      loadAttachments();
    }).catch(() => {});
};

const uploadAtt = async ({ file }) => {
  const fd = new FormData();
  fd.append('file', file);
  fd.append('owner_type', 'bug');
  fd.append('owner_id', bug.value.id);
  fd.append('project_id', bug.value.project_id);
  await ajaxPostBack('/attachments', fd);
  ElMessage.success(t('message.saveSuccess'));
  loadAttachments();
};

const manualRuns = ref([]);
const manualLoading = ref(false);
const verifyVisible = ref(false);
const verifySaving = ref(false);
const verifyFiles = ref([]);
const verifyForm = reactive({ result: 'passed', target_status: 'closed', note: '' });

watch(() => verifyForm.result, (val) => {
  verifyForm.target_status = val === 'passed' ? 'closed' : 'open';
});

const targetStatusOptions = computed(() => (verifyForm.result === 'passed'
  ? ['closed', 'verified']
  : ['open', 'in_progress']).map((s) => ({ value: s, label: t('bug.status.' + s) })));

const firstLine = (text) => String(text || '').split('\n')[0] || '';
const restLines = (text) => String(text || '').split('\n').slice(1).join('\n').trim();

const loadManualRuns = async () => {
  if (!bug.value) return;
  manualLoading.value = true;
  try {
    const list = await ajaxBackAll('/test-runs', { project_id: bug.value.project_id, bug_id: bug.value.id, kind: 'manual' });
    manualRuns.value = Array.isArray(list) ? list : [];
  } catch { manualRuns.value = []; } finally { manualLoading.value = false; }
};

const openVerify = () => {
  verifyForm.result = 'passed';
  verifyForm.target_status = 'closed';
  verifyForm.note = '';
  verifyFiles.value = [];
  verifyVisible.value = true;
};

const submitVerify = async () => {
  if (!bug.value) return;
  verifySaving.value = true;
  try {
    const res = await verifyBug(bug.value.id, {
      project_id: bug.value.project_id,
      result: verifyForm.result,
      target_status: verifyForm.target_status,
      note: verifyForm.note,
    });
    if (res?.bug) bug.value = res.bug;
    const raw = verifyFiles.value[0]?.raw;
    if (raw) {
      const fd = new FormData();
      fd.append('file', raw);
      fd.append('owner_type', 'bug');
      fd.append('owner_id', bug.value.id);
      fd.append('project_id', bug.value.project_id);
      await ajaxPostBack('/attachments', fd);
      await loadAttachments();
    }
    ElMessage.success(t('bug.verify.saveSuccess'));
    verifyVisible.value = false;
    loadManualRuns();
    emit('updated', bug.value);
  } catch { /* 错误已由 request 层提示 */ } finally { verifySaving.value = false; }
};

const onEdit = () => {
  emit('edit', bug.value);
};

const onArchive = async () => {
  if (!bug.value) return;
  await setBugArchived(bug.value.id, !bug.value.archived, bug.value.project_id);
  ElMessage.success(t('message.saveSuccess'));
  bug.value = { ...bug.value, archived: !bug.value.archived };
  emit('updated', bug.value);
};

const onDelete = () => {
  if (!bug.value) return;
  ElMessageBox.confirm(t('common.confirm_delete') + ' "' + bug.value.title + '"?', t('common.confirm'), { type: 'warning' })
    .then(async () => {
      await removeBug(bug.value.id, bug.value.project_id);
      ElMessage.success(t('message.deleteSuccess'));
      hideDialog();
      emit('deleted');
    }).catch(() => {});
};

const onClose = () => {
  bug.value = null; attachments.value = []; previewing.value = null;
  manualRuns.value = []; verifyVisible.value = false;
};

const showDialogByDataExternal = (v, data) => {
  showDialogByData(v, data);
  bug.value = data;
  loadAttachments();
  loadManualRuns();
};

const goToPlan = (planId) => {
  hideDialog();
  router.push({ name: 'plans', query: { focusPlan: planId } });
};

const searchRelated = (bugId) => {
  hideDialog();
  router.push({ name: 'bugs', query: { q: bugId } });
};

defineExpose({ showDialogByData: showDialogByDataExternal });
</script>

<style scoped>
.detail-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 6px; }
.detail-head__id { display: inline-flex; align-items: center; gap: 2px; min-width: 0; }
.detail-scroll { flex: 1; min-height: 0; overflow-y: auto; }
.detail-id { font-size: 13px; color: var(--text-secondary); }
.detail-badges { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
.detail-title { font-size: 17px; font-weight: 600; margin: 0 0 12px; color: var(--text-primary); line-height: 1.5; }
.detail-focus { margin-bottom: 12px; }
.detail-block { margin-top: 12px; }
.ai-hint { font-size: 12px; color: var(--text-tertiary); margin-bottom: 12px; line-height: 1.6; }
.detail-block__label { font-size: 12px; color: var(--text-secondary); margin-bottom: 4px; }
.detail-block__text { font-size: 13px; color: var(--text-primary); line-height: 1.7; white-space: pre-wrap; word-break: break-word; background: var(--bg-secondary); border-radius: var(--radius-sm); padding: 8px 10px; }
.raw-md { font-size: 12px; line-height: 1.6; white-space: pre-wrap; word-break: break-word; background: var(--bg-secondary); border-radius: var(--radius-sm); padding: 8px 10px; margin: 0; max-height: 320px; overflow-y: auto; color: var(--text-primary); font-family: inherit; }
.clickable-tag { cursor: pointer; margin: 2px 4px 2px 0; }
.plan-title-link { margin-left: 8px; }
.hint-block { font-size: 12px; color: var(--text-tertiary); margin: 8px 0 4px; }
.verify-header { display: flex; align-items: center; justify-content: space-between; margin: 20px 0 8px; padding-bottom: 6px; border-bottom: 1px solid var(--border); }
.verify-title { font-size: 13px; font-weight: 600; color: var(--text-primary); }
.verify-list { display: flex; flex-direction: column; gap: 8px; }
.verify-item { border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 8px 12px; background: var(--bg-secondary); }
.verify-item__meta { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; }
.verify-item__time { font-size: 12px; color: var(--text-tertiary); }
.verify-item__transition { font-size: 12px; color: var(--text-secondary); }
.verify-item__note { font-size: 13px; color: var(--text-primary); white-space: pre-wrap; word-break: break-word; margin-top: 4px; line-height: 1.6; }
.att-list { display: flex; flex-direction: column; gap: 10px; }
.att-item { border: 1px solid var(--border); border-radius: var(--radius); padding: 8px 12px; }
.att-item__head { display: flex; align-items: center; gap: 8px; }
.att-item__name { flex: 1; font-size: 13px; color: var(--text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.att-item__preview { margin-top: 10px; border-top: 1px dashed var(--border); padding-top: 10px; height: 320px; }
.detail-actions { display: flex; gap: 8px; justify-content: center; }
</style>
