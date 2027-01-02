import { describe, it, expect, vi } from 'vitest';

const emit = vi.fn();
vi.mock('vue', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getCurrentInstance: () => ({
      emit,
      refs: { formRef: { validate: () => Promise.resolve() } },
    }),
  };
});

const { compositionDialogForm } = await import('@/composition/dialog/Form');

describe('compositionDialogForm', () => {
  it('保存成功时关闭弹窗并发出 submitSuccess', async () => {
    const editFun = vi.fn(async () => ({}));
    const form = compositionDialogForm({ editFun });
    form.showDialogByData(1, { id: 'p1' });
    form.state.value = 1;
    await expect(form.submitDialogForm({ id: 'p1', title: 'ok' })).resolves.toBeUndefined();
    expect(editFun).toHaveBeenCalledTimes(1);
    expect(form.isShow.value).toBe(false);
    expect(emit).toHaveBeenCalledWith('submitSuccess', { data: { id: 'p1', title: 'ok' }, state: 1 });
  });

  it('保存失败时向上抛错，不关窗且不发出 submitSuccess', async () => {
    emit.mockClear();
    const err = new Error('400 校验失败');
    const editFun = vi.fn(async () => { throw err; });
    const form = compositionDialogForm({ editFun });
    form.showDialog();
    form.state.value = 1;
    await expect(form.submitDialogForm({ id: 'p1' })).rejects.toBe(err);
    expect(form.isShow.value).toBe(true);
    expect(emit).not.toHaveBeenCalled();
  });
});
