<!-- edit.vue — Bug 新增/编辑弹窗 -->
<template>
  <el-dialog
    v-model="isShow"
    :title="isEdit ? $t('bug.editTitle') : $t('bug.addTitle')"
    :fullscreen="true"
    :close-on-click-modal="false"
    @close="resetForm"
  >
    <el-form ref="formRef" :model="form" label-width="90px">
      <el-form-item :label="$t('bug.project')" prop="project_id" :rules="[{ required: true, message: $t('bug.projectRequired'), trigger: 'change' }]">
        <el-select v-model="form.project_id" :placeholder="$t('bug.selectProject')" filterable @change="onProjectChange">
          <el-option v-for="p in projects" :key="p.id" :label="p.name" :value="p.id" />
        </el-select>
      </el-form-item>
      <el-form-item :label="$t('bug.titleLabel')" prop="title" :rules="[{ required: true, message: $t('bug.titleRequired'), trigger: 'blur' }]">
        <el-input v-model="form.title" />
      </el-form-item>
      <el-row :gutter="12">
        <el-col :span="8">
          <el-form-item :label="$t('bug.fields.type')">
            <el-input v-model="form.type" :placeholder="$t('bug.fields.typePlaceholder')" />
          </el-form-item>
        </el-col>
        <el-col :span="8">
          <el-form-item :label="$t('bug.severityLabel')">
            <el-select v-model="form.severity" style="width:100%">
              <el-option v-for="s in severities" :key="s" :label="$t('bug.severity.' + s)" :value="s" />
            </el-select>
          </el-form-item>
        </el-col>
        <el-col :span="8">
          <el-form-item :label="$t('common.status')">
            <el-select v-model="form.status" style="width:100%">
              <el-option v-for="s in statuses" :key="s" :label="$t('bug.status.' + s)" :value="s" />
            </el-select>
          </el-form-item>
        </el-col>
      </el-row>
      <el-form-item :label="$t('bug.card.plan')">
        <el-select v-model="form.plan_id" filterable clearable style="width:100%" :placeholder="$t('bug.fields.planPlaceholder')">
          <el-option v-for="p in plans" :key="p.id" :label="p.id + ' · ' + p.title" :value="p.id" />
        </el-select>
      </el-form-item>
      <el-row :gutter="12">
        <el-col :span="8">
          <el-form-item :label="$t('bug.fields.focus')">
            <el-switch v-model="form.focus" />
          </el-form-item>
        </el-col>
        <el-col :span="16">
          <el-form-item :label="$t('bug.fields.focusReason')">
            <el-input v-model="form.focus_reason" :disabled="!form.focus" />
          </el-form-item>
        </el-col>
      </el-row>
      <el-form-item :label="$t('bug.description')">
        <el-input v-model="form.description" type="textarea" :rows="2" />
      </el-form-item>
      <el-form-item :label="$t('bug.steps')">
        <el-input v-model="form.steps" type="textarea" :rows="2" />
      </el-form-item>
      <el-row :gutter="12">
        <el-col :span="12">
          <el-form-item :label="$t('bug.fields.actual')">
            <el-input v-model="form.actual" type="textarea" :rows="2" />
          </el-form-item>
        </el-col>
        <el-col :span="12">
          <el-form-item :label="$t('bug.fields.expected')">
            <el-input v-model="form.expected" type="textarea" :rows="2" />
          </el-form-item>
        </el-col>
      </el-row>
      <el-form-item :label="$t('bug.fields.codeLocation')">
        <el-input v-model="form.code_location" class="mono" />
      </el-form-item>
      <el-row :gutter="12">
        <el-col :span="12">
          <el-form-item :label="$t('bug.fields.source')">
            <el-input v-model="form.source" />
          </el-form-item>
        </el-col>
        <el-col :span="12">
          <el-form-item :label="$t('bug.fields.relatedBugs')">
            <el-input v-model="form.related_bugs" :placeholder="$t('bug.fields.relatedPlaceholder')" />
          </el-form-item>
        </el-col>
      </el-row>
      <el-form-item :label="$t('bug.env')">
        <el-input v-model="form.env" />
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="hideDialog">{{ $t('common.cancel') }}</el-button>
      <el-button type="primary" :loading="saving" @click="onSubmit">{{ $t('common.save') }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import { ajaxBack, ajaxBackAll, ajaxPostBack, ajaxPutBack } from '@/utils/request';
import { compositionDialogForm } from '@/composition/dialog/Form';
import { useProjectStore } from '@/composition/projectStore';

const { t } = useI18n({ useScope: 'global' });
const { projects, currentProjectId } = useProjectStore();

const severities = ['critical', 'high', 'normal', 'low'];
const statuses = ['open', 'in_progress', 'fixed', 'verified', 'closed', 'transferred', 'wont_fix', 'duplicate'];

const emptyForm = () => ({
  id: undefined,
  project_id: currentProjectId.value || projects.value[0]?.id || null,
  plan_id: null,
  title: '',
  type: '',
  description: '',
  severity: 'normal',
  status: 'open',
  steps: '',
  actual: '',
  expected: '',
  code_location: '',
  source: '',
  related_bugs: '',
  env: '',
  focus: false,
  focus_reason: '',
});

const form = ref(emptyForm());
const saving = ref(false);
const plans = ref([]);

const loadPlans = async (pid) => {
  plans.value = pid ? await ajaxBackAll('/plans', { project_id: pid }) : [];
};

const {
  isEdit, isShow, showDialog, hideDialog, showDialogByData,
  submitDialogForm, resetForm,
} = compositionDialogForm({
  addFun: async (data) => { await ajaxPostBack('/bugs', data); },
  editFun: async (data) => { await ajaxPutBack(`/bugs/${data.id}`, data); },
  initfun: async ({ data }) => {
    if (data) {
      form.value = {
        id: data.id,
        project_id: data.project_id,
        plan_id: data.plan_id || null,
        title: data.title || '',
        type: data.type || '',
        description: data.description || '',
        severity: data.severity || 'normal',
        status: data.status || 'open',
        steps: data.steps || '',
        actual: data.actual || '',
        expected: data.expected || '',
        code_location: data.code_location || '',
        source: data.source || '',
        related_bugs: (data.related_bugs || []).join(', '),
        env: data.env || '',
        focus: !!data.focus,
        focus_reason: data.focus_reason || '',
      };
    } else {
      form.value = emptyForm();
    }
    await loadPlans(form.value.project_id);
  },
});

const onProjectChange = (pid) => {
  form.value.plan_id = null;
  loadPlans(pid);
};

const onSubmit = async () => {
  saving.value = true;
  try {
    const related = String(form.value.related_bugs || '')
      .split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean);
    const payload = {
      ...form.value,
      related_bugs: related,
      focus: !!form.value.focus,
      focus_reason: form.value.focus ? form.value.focus_reason : '',
    };
    if (!payload.id) delete payload.id;
    await submitDialogForm(payload);
    ElMessage.success(t('message.saveSuccess'));
  } catch { /* 错误已由 request 层提示 */ } finally {
    saving.value = false;
  }
};

defineExpose({ showDialog, hideDialog, showDialogByData });
</script>

<style scoped>
:deep(.el-dialog) { display: flex; flex-direction: column; }
:deep(.el-dialog__header) { flex: none; padding: 16px 20px; border-bottom: 1px solid var(--border); }
:deep(.el-dialog__body) { display: flex; flex-direction: column; flex: 1; min-height: 0; overflow-y: auto; padding: 20px; }
:deep(.el-dialog__footer) { flex: none; padding: 12px 20px; border-top: 1px solid var(--border); }
</style>
