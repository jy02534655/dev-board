import { ref } from 'vue';

/**
 * 弹窗基础操作
 * @param {object} [opts] 配置
 * @param {import('vue').Ref} [opts.state] 状态 ref（0新增/1编辑）
 * @param {Function} [opts.initfun] 弹窗显示时的初始化函数
 */
export function compositionDialogBase({ state, initfun } = {}) {
  const isShow = ref(false);

  const showDialog = () => { isShow.value = true; };
  const hideDialog = () => { isShow.value = false; };

  const showDialogByData = (v, data) => {
    showDialog();
    if (state) state.value = v;
    setTimeout(() => { initfun && initfun({ data, state: v }); });
  };

  return { isShow, showDialog, hideDialog, showDialogByData };
}
