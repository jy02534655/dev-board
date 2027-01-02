import { describe, it, expect, vi } from 'vitest';
import { compositionTableData } from '@/composition/table/Data';

const okResponse = (rows, total = rows.length) => ({ success: true, data: rows, total });

describe('compositionTableData', () => {
  it('loadByParams 经 transformParams 转换后请求，并回填 data / total', async () => {
    const requestFun = vi.fn(async () => okResponse([{ id: 1, name: 'a' }, { id: 2, name: 'b' }], 2));
    const store = compositionTableData({
      requestFun,
      pageSize: 20,
      transformParams: (p) => ({ ...p, extra: 1 }),
    });
    expect(store.proxy.pageSize).toBe(20);
    // loadByParams 返回 Promise，await 后列表请求与回填必然已完成
    const p = store.loadByParams({ q: 'x' });
    expect(p).toBeInstanceOf(Promise);
    await p;
    expect(store.isLoading).toBe(false);
    expect(requestFun).toHaveBeenCalledTimes(1);
    expect(requestFun.mock.calls[0][0]).toMatchObject({ q: 'x', extra: 1, page: 1, limit: 20 });
    expect(store.data).toEqual([{ id: 1, name: 'a' }, { id: 2, name: 'b' }]);
    expect(store.proxy.total).toBe(2);
    expect(store.isLoading).toBe(false);
  });

  it('computeIndex 跨页连续编号', () => {
    const store = compositionTableData({ requestFun: async () => okResponse([]), pageSize: 10 });
    store.proxy.page = 2;
    expect(store.computeIndex(0)).toBe(11);
    expect(store.computeIndex(4)).toBe(15);
  });

  it('getSelectionData 支持字段映射与拼接；空选择返回空数组', () => {
    const store = compositionTableData({ requestFun: async () => okResponse([]) });
    expect(store.getSelectionData()).toEqual({ ids: [], length: 0 });
    store.updateSelection([{ id: 'a' }, { id: 'b' }]);
    expect(store.getSelectionData()).toEqual({ ids: ['a', 'b'], length: 2 });
    expect(store.getSelectionData({ joinString: ',' })).toEqual({ ids: 'a,b', length: 2 });
    expect(store.getSelectionData({ iteratee: 'name' })).toEqual({ ids: [undefined, undefined], length: 2 });
  });

  it('refreshTable(state=0 且未开 addRefresh) 走重置表单加载，否则走 refresh 调整页码', () => {
    const store = compositionTableData({ requestFun: async () => okResponse([]) });
    const refresh = vi.spyOn(store, 'refresh').mockImplementation(() => {});
    const resetLoad = vi.spyOn(store, 'resetFormAndLoad').mockImplementation(() => {});
    store.refreshTable({ state: 0 });
    expect(resetLoad).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
    store.refreshTable({ state: 2, delCount: 1 });
    expect(refresh).toHaveBeenCalledWith({ state: 2, delCount: 1 });
  });
});
