<!-- edit.vue — 资料库新增/编辑（文档 / 验收清单 / 需求台账），走回写源 Markdown 的统一接口 -->
<template>
  <el-dialog
    v-model="isShow"
    :title="dialogTitle"
    width="720px"
    top="6vh"
    :close-on-click-modal="false"
    @close="resetForm"
  >
    <el-form ref="formRef" :model="form" label-width="110px">
      <!-- ── 文档 ── -->
      <template v-if="type === 'doc'">
        <el-form-item :label="$t('lib.edit.title')" prop="title">
          <el-input v-model="form.title" :placeholder="$t('lib.edit.titlePlaceholder')" />
        </el-form-item>
        <el-form-item :label="$t('lib.edit.category')">
          <el-select v-model="form.category" clearable filterable :placeholder="$t('lib.edit.categoryPlaceholder')">
            <el-option v-for="c in docCategories" :key="c" :label="c" :value="c" />
          </el-select>
        </el-form-item>
        <el-form-item :label="$t('lib.edit.docPath')">
          <el-input v-model="form.path" class="mono" :placeholder="$t('lib.edit.docPathPlaceholder')" />
          <div class="field-hint">{{ $t('lib.edit.docPathHint') }}</div>
        </el-form-item>
        <el-form-item :label="$t('lib.edit.content')" prop="content" :rules="isEdit ? [] : [{ required: true, message: $t('lib.edit.contentRequired'), trigger: 'blur' }]">
          <el-input v-model="form.content" type="textarea" :rows="12" class="mono" :placeholder="$t('lib.edit.contentPlaceholder')" />
        </el-form-item>
      </template>

      <!-- ── 验收清单 ── -->
      <template v-else-if="type === 'acceptance'">
        <el-form-item :label="$t('lib.edit.accId')" prop="id" :rules="[{ required: true, message: $t('lib.edit.accIdRequired'), trigger: 'blur' }]">
          <el-input v-model="form.id" class="mono" :disabled="isEdit" :placeholder="$t('lib.edit.accIdPlaceholder')" />
        </el-form-item>
        <el-form-item :label="$t('lib.edit.section')">
          <el-input v-model="form.section" :disabled="isEdit" :placeholder="$t('lib.edit.accSectionPlaceholder')" />
          <div class="field-hint">{{ $t('lib.edit.accSectionHint') }}</div>
        </el-form-item>
        <el-form-item :label="$t('lib.must')" prop="must" :rules="isEdit ? [] : [{ required: true, message: $t('lib.edit.mustRequired'), trigger: 'blur' }]">
          <el-input v-model="form.must" type="textarea" :rows="3" :placeholder="$t('lib.edit.mustPlaceholder')" />
        </el-form-item>
        <el-form-item :label="$t('lib.forbid')">
          <el-input v-model="form.forbid" type="textarea" :rows="2" />
        </el-form-item>
        <el-form-item :label="$t('lib.method')">
          <el-input v-model="form.method" />
        </el-form-item>
        <el-form-item :label="$t('common.status')">
          <el-input v-model="form.status" />
        </el-form-item>
      </template>

      <!-- ── 需求台账 ── -->
      <template v-else>
        <el-form-item :label="$t('lib.edit.reqId')" prop="id" :rules="[{ required: true, message: $t('lib.edit.reqIdRequired'), trigger: 'blur' }]">
          <el-input v-model="form.id" class="mono" :disabled="isEdit" :placeholder="$t('lib.edit.reqIdPlaceholder')" />
        </el-form-item>
        <el-form-item :label="$t('common.type')">
          <el-select v-model="form.kind" :disabled="isEdit">
            <el-option v-for="k in kinds" :key="k" :label="$t('lib.kind.' + k)" :value="k" />
          </el-select>
        </el-form-item>
        <el-form-item :label="$t('lib.edit.section')">
          <el-input v-model="form.section" :disabled="isEdit" :placeholder="$t('lib.edit.reqSectionPlaceholder')" />
          <div class="field-hint">{{ $t('lib.edit.reqSectionHint') }}</div>
        </el-form-item>
        <el-form-item :label="$t('lib.edit.reqTitle')" prop="title" :rules="[{ required: true, message: $t('lib.edit.reqTitleRequired'), trigger: 'blur' }]">
          <el-input v-model="form.title" type="textarea" :rows="2" />
        </el-form-item>
        <el-form-item v-if="form.kind === 'anomaly'" :label="$t('lib.edit.anomalyType')">
          <el-input v-model="form.type" />
        </el-form-item>
        <el-form-item v-if="form.kind === 'requirement' || form.kind === 'anomaly'" :label="$t('common.status')">
          <el-input v-model="form.status" :placeholder="form.kind === 'anomaly' ? $t('lib.edit.anomalyStatusHint') : ''" />
        </el-form-item>
        <el-form-item :label="$t('lib.basis')">
          <el-input v-model="form.basis" type="textarea" :rows="2" />
        </el-form-item>
        <el-form-item :label="form.kind === 'requirement' ? $t('lib.implStatus') : $t('lib.advice')">
          <el-input v-model="form.impl_status" type="textarea" :rows="2" />
        </el-form-item>
        <el-form-item :label="$t('lib.acceptanceIds')">
          <el-input v-model="form.acceptance_raw" class="mono" :placeholder="$t('lib.edit.accRawPlaceholder')" />
        </el-form-item>
        <el-form-item :label="$t('lib.relatedRaw')">
          <el-input v-model="form.related" type="textarea" :rows="2" :placeholder="$t('lib.edit.relatedPlaceholder')" />
        </el-form-item>
      </template>
    </el-form>

    <template #footer>
      <el-button @click="hideDialog">{{ $t('common.cancel') }}</el-button>
      <el-button type="primary" :loading="saving" @click="onSubmit">{{ $t('common.save') }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import { compositionDialogForm } from '@/composition/dialog/Form';
import { useProjectStore } from '@/composition/projectStore';
import {
  createDoc, updateDoc, createAcceptance, updateAcceptance, createRequirement, updateRequirement,
} from '@/api/library';

const { t } = useI18n({ useScope: 'global' });
const { currentProjectId } = useProjectStore();
const emit = defineEmits(['submitSuccess']);

const docCategories = ['需求规格', '规范', '决策', '设计', '资产目录', '计划索引', '评审报告', '测试报告', 'Bug 记录'];
const kinds = ['requirement', 'pending', 'decision', 'anomaly'];

const type = ref('doc');
const saving = ref(false);
const form = ref({});
const original = ref(null);

const dialogTitle = computed(() => {
  const label = t('lib.tabs.' + type.value);
  return `${isEdit.value ? t('common.edit') : t('common.add')} · ${label}`;
});

const blankForm = () => ({
  title: '', category: '', path: '', content: '',
  id: '', section: '', must: '', forbid: '', method: '', status: '',
  kind: 'requirement', type: '', basis: '', impl_status: '', acceptance_raw: '', related: '',
});

const {
  isEdit, isShow, hideDialog, showDialogByData, submitDialogForm, resetForm,
} = compositionDialogForm({
  addFun: async (data) => {
    if (type.value === 'doc') await createDoc(data);
    else if (type.value === 'acceptance') await createAcceptance(data);
    else await createRequirement(data);
  },
  editFun: async (data) => {
    const { _key: key, ...body } = data;
    if (type.value === 'doc') await updateDoc(key, body);
    else if (type.value === 'acceptance') await updateAcceptance(key, body);
    else await updateRequirement(key, body);
  },
  initfun: ({ data }) => {
    original.value = data ? JSON.parse(JSON.stringify(data)) : null;
    if (data) {
      form.value = {
        title: data.title || '', category: data.category || '', path: data.path || '', content: data.content || '',
        id: data.id || '', section: data.section || '', must: data.must || '', forbid: data.forbid || '',
        method: data.method || '', status: data.status || '',
        kind: data.kind || 'requirement', type: data.type || (data.kind === 'anomaly' ? data.status : ''),
        basis: data.basis || '', impl_status: data.impl_status || '',
        acceptance_raw: data.acceptance_raw || '', related: data.related || '',
      };
    } else {
      form.value = blankForm();
    }
  },
});

const show = (tp, data) => {
  type.value = tp;
  showDialogByData(!!data, data);
};

const nonEmpty = (obj, keys) => {
  const out = {};
  for (const k of keys) {
    const v = obj[k];
    if (v !== undefined && v !== null && String(v).trim() !== '') out[k] = v;
  }
  return out;
};

const onSubmit = async () => {
  if (!currentProjectId.value) {
    ElMessage.warning(t('lib.edit.noProject'));
    return;
  }
  const f = form.value;
  let payload;
  if (type.value === 'doc') {
    payload = isEdit.value
      ? { project_id: currentProjectId.value, ...onlyChanged(f, original.value, ['title', 'category', 'path', 'content']) }
      : { project_id: currentProjectId.value, ...nonEmpty(f, ['title', 'category', 'path']), content: f.content };
  } else if (type.value === 'acceptance') {
    const fields = ['must', 'forbid', 'method', 'status'];
    payload = isEdit.value
      ? { project_id: currentProjectId.value, ...onlyChanged(f, original.value, fields) }
      : { project_id: currentProjectId.value, ...nonEmpty(f, ['id', 'section', ...fields]) };
  } else {
    const fields = ['id', 'title', 'type', 'status', 'basis', 'impl_status', 'acceptance_raw', 'related'];
    payload = isEdit.value
      ? { project_id: currentProjectId.value, ...onlyChanged(f, original.value, fields) }
      : { project_id: currentProjectId.value, ...nonEmpty(f, ['id', 'kind', 'section', ...fields]) };
  }
  if (isEdit.value) {
    payload._key = original.value.key || original.value.id;
  }
  saving.value = true;
  try {
    await submitDialogForm(payload);
    ElMessage.success(t('message.saveSuccess'));
    emit('submitSuccess', { type: type.value });
  } catch { /* 错误已由 request 层提示 */ } finally { saving.value = false; }
};

// 编辑时只提交实际改动的字段，避免给未含该列的源表格平白追加标准列
function onlyChanged(formData, orig, fields) {
  const out = {};
  for (const k of fields) {
    const next = formData[k] ?? '';
    const prev = orig[k] ?? '';
    if (next !== prev) out[k] = next;
  }
  return out;
}

defineExpose({ show, hideDialog });
</script>

<style scoped>
.field-hint { font-size: 12px; color: var(--text-tertiary); line-height: 1.5; margin-top: 4px; }
</style>
