import { getCurrentInstance } from 'vue';
import { t } from '@/i18n';

/**
 * compositionFormBase — 表单基础操作
 * 通过 ref 名称（默认 'formRef'）定位 el-form 组件实例。
 */
export function compositionFormBase() {
  const vm = getCurrentInstance();

  const validateForm = (formName = 'formRef') => {
    const form = vm.refs[formName];
    if (form) return form.validate();
    return Promise.reject(new Error(t('common.formNotFound')));
  };

  const validateFieldForm = (fields, formName = 'formRef') => {
    return new Promise((resolve) => {
      const form = vm.refs[formName];
      let isValid = true;
      if (form) {
        form.validateField(fields, (v) => { if (v) isValid = false; });
      }
      resolve(isValid);
    });
  };

  const resetForm = (formName = 'formRef') => {
    const form = vm.refs[formName];
    form && form.resetFields();
  };

  const clearValidate = (formName = 'formRef', props) => {
    const form = vm.refs[formName];
    form && form.clearValidate(props);
  };

  return { validateForm, validateFieldForm, resetForm, clearValidate };
}
