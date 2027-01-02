import { getCurrentInstance } from 'vue';
import { compositionViewForm } from '@/composition/view/Form';
import { compositionDialogBase } from '@/composition/dialog/Base';

/**
 * compositionDialogForm — 弹窗表单操作
 * 组合 compositionDialogBase 和 compositionViewForm，用于新增/编辑弹窗场景。
 * 在 el-dialog 上使用 @close="resetForm" 即可在弹窗关闭时自动重置表单。
 */
export function compositionDialogForm({ formName = 'formRef', addFun, editFun, initfun } = {}) {
  const vm = getCurrentInstance();

  const { state, isEdit, submitForm, validateForm, validateFieldForm, resetForm } =
    compositionViewForm({ formName, addFun, editFun });

  const { isShow, showDialog, hideDialog, showDialogByData } = compositionDialogBase({ state, initfun });

  const submitDialogForm = (params) => {
    const data = JSON.parse(JSON.stringify(params));
    // 失败必须向上抛：请求层已弹错误提示，调用方据此跳过「保存成功」与后续接口
    return submitForm(params).then(() => {
      hideDialog();
      vm.emit('submitSuccess', { data, state: state.value });
    });
  };

  return {
    state, isEdit, isShow, showDialog, hideDialog, showDialogByData,
    submitForm, submitDialogForm, validateForm, validateFieldForm, resetForm,
  };
}
