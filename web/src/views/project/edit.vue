<!-- edit.vue — 项目新增/编辑弹窗 -->
<template>
  <el-dialog
    v-model="isShow"
    :title="isEdit ? $t('project.editTitle') : $t('project.addTitle')"
    width="480px"
    :close-on-click-modal="false"
    @close="resetForm"
  >
    <el-form ref="formRef" :model="form" label-width="90px">
      <el-form-item :label="$t('project.name')" prop="name" :rules="[{ required: true, message: $t('project.nameRequired'), trigger: 'blur' }]">
        <el-input v-model="form.name" />
      </el-form-item>
      <el-form-item :label="$t('project.path')" prop="path" :rules="[{ required: true, message: $t('project.pathRequired'), trigger: 'blur' }]">
        <DirPicker v-model="form.path" :placeholder="$t('project.pathPlaceholder')" />
      </el-form-item>
    </el-form>
    <template #footer>
      <div style="display:flex;gap:12px">
        <el-button @click="hideDialog">{{ $t('common.cancel') }}</el-button>
        <el-button type="primary" :loading="saving" @click="onSubmit">{{ $t('common.save') }}</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import { ajaxPostBack, ajaxPutBack } from '@/utils/request';
import { compositionDialogForm } from '@/composition/dialog/Form';
import DirPicker from '@/components/file/DirPicker.vue';

const { t } = useI18n({ useScope: 'global' });

const form = ref({ id: undefined, name: '', path: '' });
const saving = ref(false);

const {
  isEdit, isShow, showDialog, hideDialog, showDialogByData,
  submitDialogForm, resetForm,
} = compositionDialogForm({
  addFun: async (data) => { await ajaxPostBack('/projects', data); },
  editFun: async (data) => { await ajaxPutBack(`/projects/${data.id}`, data); },
  initfun: ({ data }) => {
    if (data) form.value = { id: data.id, name: data.name || '', path: data.path || '' };
    else form.value = { id: undefined, name: '', path: '' };
  },
});

const onSubmit = async () => {
  saving.value = true;
  try {
    const payload = { ...form.value };
    if (!payload.id) delete payload.id;
    await submitDialogForm(payload);
    ElMessage.success(t('message.saveSuccess'));
  } catch { /* 错误已由 request 层提示 */ } finally { saving.value = false; }
};

defineExpose({ showDialog, hideDialog, showDialogByData });
</script>
