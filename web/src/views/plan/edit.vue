<!-- edit.vue — 计划新增/编辑（基础信息 + 动态字段配置） -->
<template>
  <el-dialog
    v-model="isShow"
    :title="isEdit ? $t('plan.editTitle') : $t('plan.addTitle')"
    :fullscreen="true"
    :close-on-click-modal="false"
    @close="resetForm"
  >
    <el-form ref="formRef" :model="form" label-width="90px">
      <el-form-item :label="$t('plan.project')" prop="project_id" :rules="[{ required: true, message: $t('plan.projectRequired'), trigger: 'change' }]">
        <el-select v-model="form.project_id" :placeholder="$t('plan.selectProject')" filterable>
          <el-option v-for="p in projects" :key="p.id" :label="p.name" :value="p.id" />
        </el-select>
      </el-form-item>
      <el-form-item :label="$t('plan.titleLabel')" prop="title" :rules="[{ required: true, message: $t('plan.titleRequired'), trigger: 'blur' }]">
        <el-input v-model="form.title" />
      </el-form-item>
      <el-row :gutter="12">
        <el-col :span="6">
          <el-form-item :label="$t('plan.fields.category')">
            <el-input v-model="form.category" :placeholder="$t('plan.fields.categoryPlaceholder')" />
          </el-form-item>
        </el-col>
        <el-col :span="6">
          <el-form-item :label="$t('plan.fields.priority')">
            <el-select v-model="form.priority" clearable style="width:100%" :placeholder="$t('plan.fields.priorityPlaceholder')">
              <el-option v-for="p in priorities" :key="p" :label="p" :value="p" />
            </el-select>
          </el-form-item>
        </el-col>
        <el-col :span="6">
          <el-form-item :label="$t('common.status')">
            <el-select v-model="form.status" style="width:100%">
              <el-option v-for="s in statuses" :key="s" :label="$t('plan.status.' + s)" :value="s" />
            </el-select>
          </el-form-item>
        </el-col>
        <el-col :span="6">
          <el-form-item :label="$t('progress.stage')">
            <el-select v-model="form.stage_id" clearable style="width:100%" :placeholder="$t('progress.stageNamePlaceholder')">
              <el-option v-for="s in stages" :key="s.id" :label="s.name" :value="s.id" />
            </el-select>
          </el-form-item>
        </el-col>
      </el-row>
      <el-form-item
        :label="$t('plan.fields.requirements')"
        prop="requirement_ids"
        :rules="[{ required: true, type: 'array', min: 1, message: $t('plan.fields.requirementsRequired'), trigger: 'change' }]"
      >
        <el-select v-model="form.requirement_ids" multiple filterable style="width:100%" :placeholder="$t('plan.fields.requirementsPlaceholder')">
          <el-option v-for="r in requirements" :key="r.id" :label="`${r.id} · ${r.title}`" :value="r.id" />
        </el-select>
        <div class="field-hint">{{ $t('plan.fields.requirementsHint') }}</div>
      </el-form-item>
      <el-form-item :label="$t('plan.fields.summary')">
        <el-input v-model="form.summary" type="textarea" :rows="2" :placeholder="$t('plan.fields.summaryPlaceholder')" />
      </el-form-item>
      <el-form-item :label="$t('plan.acceptance')">
        <el-input v-model="form.acceptance" type="textarea" :rows="2" />
      </el-form-item>

      <el-divider content-position="left">{{ $t('plan.dynamicFields') }}</el-divider>
      <div v-for="(f, idx) in form.fields" :key="idx" class="field-row" style="margin-bottom:10px">
        <el-input v-model="f.name" size="small" style="width:160px" :placeholder="$t('plan.fieldName')" />
        <el-select v-model="f.type" size="small" style="width:110px">
          <el-option :label="$t('plan.fieldTypeText')" value="text" />
          <el-option :label="$t('plan.fieldTypeNumber')" value="number" />
          <el-option :label="$t('plan.fieldTypeBoolean')" value="boolean" />
        </el-select>
        <el-input v-if="f.type === 'text'" v-model="f.value" size="small" style="width:180px" />
        <el-input-number v-else-if="f.type === 'number'" v-model="f.value" size="small" style="width:150px" />
        <el-switch v-else v-model="f.value" />
        <el-button size="small" type="danger" link @click="removeField(idx)"><el-icon><Delete /></el-icon></el-button>
      </div>
      <el-button size="small" type="primary" plain @click="addField"><el-icon><Plus /></el-icon>{{ $t('plan.addField') }}</el-button>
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
import { Plus, Delete } from '@element-plus/icons-vue';
import { ajaxBackAll, ajaxPostBack, ajaxPutBack } from '@/utils/request';
import { setPlanRequirements } from '@/api/plan';
import { getStageList } from '@/api/stage';
import { compositionDialogForm } from '@/composition/dialog/Form';
import { useProjectStore } from '@/composition/projectStore';

const { t } = useI18n({ useScope: 'global' });
const { projects, currentProjectId } = useProjectStore();

const statuses = ['planning', 'in_progress', 'done', 'archived'];
const priorities = ['P0', 'P1', 'P2', 'P3'];

/**
 * 解析计划 config（后端可能返回 JSON 字符串或对象；坏数据兜底为空对象）
 * @param {import('../../api/types.js').PlanConfig|string|null|undefined} c
 * @returns {import('../../api/types.js').PlanConfig}
 */
const parseConfig = (c) => {
  if (!c) return {};
  if (typeof c === 'object') return c;
  try { return JSON.parse(c); } catch { return {}; }
};

const emptyForm = () => ({
  id: undefined,
  project_id: currentProjectId.value || projects.value[0]?.id || null,
  title: '',
  category: '',
  priority: '',
  status: 'planning',
  stage_id: '',
  requirement_ids: [],
  summary: '',
  acceptance: '',
  fields: [],
});

const form = ref(emptyForm());
const saving = ref(false);
const requirements = ref([]);
const stages = ref([]);
const originalRequirementIds = ref([]);
const pendingRequirement = ref('');

const loadRequirements = async (pid) => {
  if (!pid) { requirements.value = []; return; }
  try {
    const rows = await ajaxBackAll('/requirements', { project_id: pid, kind: 'requirement' });
    requirements.value = rows.map((r) => ({ id: r.id, title: r.title }));
  } catch { requirements.value = []; }
};

const loadStages = async (pid) => {
  if (!pid) { stages.value = []; return; }
  try {
    const r = await getStageList({ project_id: pid });
    stages.value = Array.isArray(r?.data) ? r.data : [];
  } catch { stages.value = []; }
};

const {
  isEdit, isShow, showDialog, hideDialog, showDialogByData,
  submitDialogForm, resetForm,
} = compositionDialogForm({
  addFun: async (data) => { await ajaxPostBack('/plans', data); },
  editFun: async (data) => { await ajaxPutBack(`/plans/${data.id}`, data); },
  initfun: ({ data }) => {
    // 先同步填表，再异步拉需求选项：避免等待网络期间被别的调用清掉预选需求
    if (data) {
      const cfg = parseConfig(data.config);
      const reqIds = Array.isArray(data.requirement_ids) ? [...data.requirement_ids] : [];
      form.value = {
        id: data.id,
        project_id: data.project_id,
        title: data.title || '',
        category: data.category || '',
        priority: data.priority || '',
        status: data.status || 'planning',
        stage_id: data.stage_id || '',
        requirement_ids: reqIds,
        summary: cfg.summary || '',
        acceptance: cfg.acceptance || '',
        fields: (cfg.fields || []).map((f) => ({ ...f })),
      };
      originalRequirementIds.value = reqIds;
    } else {
      form.value = emptyForm();
      if (pendingRequirement.value) form.value.requirement_ids = [pendingRequirement.value];
      originalRequirementIds.value = [];
      pendingRequirement.value = '';
    }
    const pid = data ? data.project_id : (currentProjectId.value || projects.value[0]?.id);
    loadRequirements(pid);
    loadStages(pid);
  },
});

const addField = () => { form.value.fields.push({ name: '', type: 'text', value: '' }); };
const removeField = (idx) => { form.value.fields.splice(idx, 1); };

const onSubmit = async () => {
  saving.value = true;
  try {
    const payload = {
      id: form.value.id,
      project_id: form.value.project_id,
      title: form.value.title,
      category: form.value.category,
      priority: form.value.priority,
      status: form.value.status,
      stage_id: form.value.stage_id || undefined,
      requirement_ids: form.value.requirement_ids,
      // 只提交这几个 config 字段，后端会与已有 config 浅合并（checklist/test_cases/linked_bugs 不丢）
      config: {
        summary: form.value.summary,
        acceptance: form.value.acceptance,
        fields: form.value.fields,
      },
    };
    if (!payload.id) delete payload.id;
    await submitDialogForm(payload);
    if (payload.id) {
      // 编辑时需求关联走独立接口：服务端写回需求台账（plan 表不存 requirement_ids）
      const changed = JSON.stringify([...payload.requirement_ids].sort()) !== JSON.stringify([...originalRequirementIds.value].sort());
      if (changed) await setPlanRequirements(payload.id, payload.requirement_ids, payload.project_id);
    }
    ElMessage.success(t('message.saveSuccess'));
  } catch { /* 错误已由 request 层提示 */ } finally {
    saving.value = false;
  }
};

const showAddWithRequirement = (reqId) => {
  pendingRequirement.value = reqId || '';
  showDialogByData(false, null);
};

defineExpose({ showDialog, hideDialog, showDialogByData, showAddWithRequirement });
</script>

<style scoped>
:deep(.el-dialog) { display: flex; flex-direction: column; }
:deep(.el-dialog__header) { flex: none; padding: 16px 20px; border-bottom: 1px solid var(--border); }
:deep(.el-dialog__body) { display: flex; flex-direction: column; flex: 1; min-height: 0; overflow-y: auto; padding: 20px; }
:deep(.el-dialog__footer) { flex: none; padding: 12px 20px; border-top: 1px solid var(--border); }
</style>
