<!-- detail.vue — Bug 详情 + 附件预览 -->
<template>
  <el-dialog v-model="isShow" :title="$t('bug.detailTitle')" width="900px" top="6vh" @close="onClose">
    <template v-if="bug">
      <div class="detail-head">
        <span class="detail-id mono">{{ bug.id }}</span>
        <div class="detail-badges">
          <el-tag v-if="bug.focus" size="small" type="danger" effect="dark">{{ $t('bug.focusBadge') }}</el-tag>
          <el-tag v-if="bug.type" size="small" type="info" effect="plain">{{ bug.type }}</el-tag>
          <el-tag size="small" :class="'tag-' + bug.severity" effect="plain">{{ $t('bug.severity.' + bug.severity) }}</el-tag>
          <el-tag size="small" :type="statusType(bug.status)" effect="plain">{{ $t('bug.status.' + bug.status) }}</el-tag>
        </div>
      </div>
      <h3 class="detail-title">{{ bug.title }}</h3>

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
        <el-descriptions-item :label="$t('bug.created')">{{ formatTime(bug.created_at) }}</el-descriptions-item>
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
    </template>
  </el-dialog>
</template>

<script setup>
import { ref, computed } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Document, Upload } from '@element-plus/icons-vue';
import { ajaxBack, ajaxPostBack, ajaxDeleteBack } from '@/utils/request';
import { compositionDialogBase } from '@/composition/dialog/Base';
import FilePreview from '@/components/file/preview.vue';

const { t } = useI18n({ useScope: 'global' });
const router = useRouter();

const bug = ref(null);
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
    attachments.value = await ajaxBack('/attachments', { owner_type: 'bug', owner_id: bug.value.id, project_id: bug.value.project_id });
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

const onClose = () => { bug.value = null; attachments.value = []; previewing.value = null; };

const showDialogByDataExternal = (v, data) => {
  showDialogByData(v, data);
  bug.value = data;
  loadAttachments();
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
.detail-id { font-size: 13px; color: var(--text-secondary); }
.detail-badges { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
.detail-title { font-size: 17px; font-weight: 600; margin: 0 0 12px; color: var(--text-primary); line-height: 1.5; }
.detail-focus { margin-bottom: 12px; }
.detail-block { margin-top: 12px; }
.detail-block__label { font-size: 12px; color: var(--text-secondary); margin-bottom: 4px; }
.detail-block__text { font-size: 13px; color: var(--text-primary); line-height: 1.7; white-space: pre-wrap; word-break: break-word; background: var(--bg-secondary); border-radius: var(--radius-sm); padding: 8px 10px; max-height: 220px; overflow-y: auto; }
.clickable-tag { cursor: pointer; margin: 2px 4px 2px 0; }
.att-list { display: flex; flex-direction: column; gap: 10px; }
.att-item { border: 1px solid var(--border); border-radius: var(--radius); padding: 8px 12px; }
.att-item__head { display: flex; align-items: center; gap: 8px; }
.att-item__name { flex: 1; font-size: 13px; color: var(--text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.att-item__preview { margin-top: 10px; border-top: 1px dashed var(--border); padding-top: 10px; height: 320px; }
</style>
