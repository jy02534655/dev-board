import { describe, it, expect, vi } from 'vitest';
import { filtersFromQuery, syncFiltersToQuery } from '@/composition/table/querySync';

describe('filtersFromQuery', () => {
  const defaults = { q: '', category: '', status: 'all' };

  it('未出现的键保持默认值', () => {
    expect(filtersFromQuery({ query: {} }, defaults)).toEqual(defaults);
  });

  it('读取 defaults 声明过的键并转成字符串，忽略未声明的键', () => {
    expect(filtersFromQuery({ query: { q: '登录', status: 'open', other: 'x' } }, defaults)).toEqual({
      q: '登录',
      category: '',
      status: 'open',
    });
  });

  it('数组形式的 query 取第一个元素', () => {
    expect(filtersFromQuery({ query: { category: ['界面', '地图'] } }, defaults).category).toBe('界面');
  });

  it('不修改传入的 defaults 对象', () => {
    const d = { q: '', status: 'all' };
    filtersFromQuery({ query: { q: 'a' } }, d);
    expect(d).toEqual({ q: '', status: 'all' });
  });
});

describe('syncFiltersToQuery', () => {
  const defaults = { q: '', status: 'all' };

  it('非默认值写入 query，并保留无关参数', () => {
    const router = { replace: vi.fn() };
    const route = { query: { focusPlan: 'plan_1' } };
    syncFiltersToQuery(router, route, { q: 'abc', status: 'open' }, defaults);
    expect(router.replace).toHaveBeenCalledTimes(1);
    expect(router.replace.mock.calls[0][0].query).toEqual({ focusPlan: 'plan_1', q: 'abc', status: 'open' });
  });

  it('空值或等于默认值的键从 query 中移除', () => {
    const router = { replace: vi.fn() };
    syncFiltersToQuery(router, { query: { q: 'abc', status: 'all', focusPlan: 'p1' } }, { q: '', status: 'all' }, defaults);
    expect(router.replace.mock.calls[0][0].query).toEqual({ focusPlan: 'p1' });
  });

  it('没有变化时不触发 router.replace', () => {
    const router = { replace: vi.fn() };
    syncFiltersToQuery(router, { query: { q: 'abc' } }, { q: 'abc' }, defaults);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('默认值非空时（如 status=all），写回默认值也视为移除', () => {
    const router = { replace: vi.fn() };
    syncFiltersToQuery(router, { query: { status: 'open' } }, { status: 'all' }, defaults);
    expect(router.replace.mock.calls[0][0].query).toEqual({});
  });
});
