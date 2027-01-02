<!-- edit.vue — 脚本注册（本工具只注册调用，不编写脚本） -->
<template>
  <el-dialog
    v-model="isShow"
    :title="isEdit ? $t('script.editTitle') : $t('script.addTitle')"
    width="560px"
    :close-on-click-modal="false"
    @close="resetForm"
  >
    <el-form ref="formRef" :model="form" label-width="90px">
      <el-form-item :label="$t('script.project')" prop="project_id" :rules="[{ required: true, message: $t('script.projectRequired'), trigger: 'change' }]">
        <el-select v-model="form.project_id" filterable>
          <el-option v-for="p in projects" :key="p.id" :label="p.name" :value="p.id" />
        </el-select>
      </el-form-item>
      <el-form-item :label="$t('script.name')" prop="name" :rules="[{ required: true, message: $t('script.nameRequired'), trigger: 'blur' }]">
        <el-input v-model="form.name" />
      </el-form-item>
      <el-form-item v-if="!isEdit" :label="$t('script.templateLabel')">
        <el-select :placeholder="$t('script.templatePlaceholder')" clearable @change="applyTemplate">
          <el-option v-for="tp in templates" :key="tp.type" :label="tp.label" :value="tp.type" />
        </el-select>
      </el-form-item>
      <el-form-item :label="$t('common.type')" prop="type" :rules="[{ required: true, message: $t('script.typeRequired'), trigger: 'change' }]">
        <el-select v-model="form.type">
          <el-option v-for="s in types" :key="s" :label="$t('script.type.' + s)" :value="s" />
        </el-select>
      </el-form-item>
      <el-form-item :label="$t('script.tags')">
        <el-select v-model="form.tags" multiple filterable clearable style="width:100%">
          <el-option v-for="s in types" :key="s" :label="$t('script.type.' + s)" :value="s" />
        </el-select>
        <div class="field-hint">{{ $t('script.tagsHint') }}</div>
      </el-form-item>
      <el-form-item :label="$t('script.description')">
        <el-input v-model="form.description" type="textarea" :rows="6" :placeholder="$t('script.descriptionPlaceholder')" />
      </el-form-item>
      <el-form-item :label="$t('script.command')" prop="command" :rules="[{ required: true, message: $t('script.commandRequired'), trigger: 'blur' }]">
        <el-input v-model="form.command" class="mono" :placeholder="$t('script.commandPlaceholder')" />
      </el-form-item>
      <el-form-item :label="$t('script.params')">
        <el-input v-model="paramsText" type="textarea" :rows="3" class="mono" :placeholder="$t('script.paramsPlaceholder')" />
      </el-form-item>
      <el-form-item :label="$t('script.timeout')">
        <el-input-number v-model="form.timeout" :min="1" :max="7200" />
      </el-form-item>
      <el-form-item :label="$t('script.gate.label')">
        <el-select v-model="form.gate" style="width:100%">
          <el-option v-for="g in gates" :key="g" :label="$t('script.gate.' + g)" :value="g" />
        </el-select>
        <div class="field-hint">{{ $t('script.gateHint') }}</div>
      </el-form-item>
      <el-form-item :label="$t('script.secretParams')">
        <el-input v-model="secretParamsText" :placeholder="$t('script.secretParamsPlaceholder')" />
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
import { ajaxPostBack, ajaxPutBack } from '@/utils/request';
import { compositionDialogForm } from '@/composition/dialog/Form';
import { useProjectStore } from '@/composition/projectStore';

const { t } = useI18n({ useScope: 'global' });
const { projects, currentProjectId } = useProjectStore();

const types = ['unit', 'e2e', 'human-sim', 'audit', 'resident', 'integration', 'other'];
const gates = ['none', 'confirm'];
// 新建脚本模板：选类型后自动填充名称/命令/类型，降低录入成本
const templates = [
  { type: 'unit', label: t('script.template.unit'), name: t('script.templateName.unit'), command: 'check_all.cmd --gut --test=xxx.gd' },
  { type: 'e2e', label: t('script.template.e2e'), name: t('script.templateName.e2e'), command: 'run_e2e.cmd' },
  { type: 'human-sim', label: t('script.template.humanSim'), name: t('script.templateName.humanSim'), command: 'human_sim.cmd' },
  { type: 'audit', label: t('script.template.audit'), name: t('script.templateName.audit'), command: 'audit.cmd' },
  { type: 'resident', label: t('script.template.resident'), name: t('script.templateName.resident'), command: '' },
  { type: 'other', label: t('script.template.other'), name: t('script.templateName.other'), command: '' },
];
const applyTemplate = (type) => {
  const tp = templates.find((x) => x.type === type);
  if (!tp) return;
  form.value.type = tp.type;
  if (!form.value.name) form.value.name = tp.name;
  if (!form.value.command) form.value.command = tp.command;
};

const form = ref({ id: undefined, project_id: null, name: '', type: 'unit', command: '', params: {}, timeout: 300, gate: 'none', secret_params: [], tags: [] });
const paramsText = ref('{}');
const secretParamsText = ref('');
const saving = ref(false);

const {
  isEdit, isShow, showDialog, hideDialog, showDialogByData,
  submitDialogForm, resetForm,
} = compositionDialogForm({
  addFun: async (data) => { await ajaxPostBack('/scripts', data); },
  editFun: async (data) => { await ajaxPutBack(`/scripts/${data.id}`, data); },
  initfun: async ({ data }) => {
    if (data) {
      form.value = {
        id: data.id, project_id: data.project_id, name: data.name, type: data.type,
        command: data.command, description: data.description || '', params: data.params || {}, timeout: data.timeout || 300,
        gate: data.gate || 'none', secret_params: Array.isArray(data.secret_params) ? data.secret_params : [],
        tags: Array.isArray(data.tags) ? data.tags : [],
      };
      paramsText.value = JSON.stringify(data.params || {}, null, 2);
      secretParamsText.value = (form.value.secret_params || []).join(', ');
    } else {
      form.value = {
        id: undefined,
        project_id: currentProjectId.value || projects.value[0]?.id || null,
        name: '', type: 'unit', command: '', description: '', params: {}, timeout: 300, gate: 'none', secret_params: [], tags: [],
      };
      paramsText.value = '{}';
      secretParamsText.value = '';
    }
  },
});

const onSubmit = async () => {
  let params = {};
  try { params = JSON.parse(paramsText.value || '{}'); } catch { ElMessage.error(t('script.paramsInvalid')); return; }
  saving.value = true;
  try {
    const secret_params = secretParamsText.value.split(',').map((s) => s.trim()).filter(Boolean);
    const payload = { ...form.value, params, secret_params };
    if (!payload.id) delete payload.id;
    await submitDialogForm(payload);
    ElMessage.success(t('message.saveSuccess'));
  } catch { /* 错误已由 request 层提示 */ } finally { saving.value = false; }
};

defineExpose({ showDialog, hideDialog, showDialogByData });
</script>

<style scoped>
.field-hint { font-size: 12px; color: var(--text-tertiary); line-height: 1.5; margin-top: 4px; }
</style>
