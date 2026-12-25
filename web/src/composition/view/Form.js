/**
 * compositionViewForm — 表单新增/编辑统一管理
 * 自动根据 state（0 新增 / 1 编辑）调用 addFun 或 editFun。
 */
import { ref, computed } from 'vue';
import { compositionFormBase } from '@/composition/form/Base';

export function compositionViewForm({ formName = 'form', addFun, editFun } = {}) {
  const { validateForm, validateFieldForm, resetForm } = compositionFormBase();

  const state = ref(0);
  // 兼容 0/1 与布尔 false/true：编辑入口传布尔 true 时也必须判定为编辑
  const isEdit = computed(() => state.value === 1 || state.value === true);

  const submitForm = (params) => {
    const submitFun = isEdit.value ? editFun : addFun;
    return validateForm(formName).then(() => submitFun(params));
  };

  return { state, isEdit, validateForm, validateFieldForm, submitForm, resetForm };
}
