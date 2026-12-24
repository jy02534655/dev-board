/**
 * compositionViewForm — 表单新增/编辑统一管理
 * 自动根据 state（0 新增 / 1 编辑）调用 addFun 或 editFun。
 */
import { ref, computed } from 'vue';
import { compositionFormBase } from '@/composition/form/Base';

export function compositionViewForm({ formName = 'form', addFun, editFun } = {}) {
  const { validateForm, validateFieldForm, resetForm } = compositionFormBase();

  const state = ref(0);
  const isEdit = computed(() => state.value === 1);

  const submitForm = (params) => {
    const submitFun = isEdit.value ? editFun : addFun;
    return validateForm(formName).then(() => submitFun(params));
  };

  return { state, isEdit, validateForm, validateFieldForm, submitForm, resetForm };
}
