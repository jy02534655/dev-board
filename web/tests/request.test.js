import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('element-plus', () => ({ ElMessage: { error: vi.fn(), warning: vi.fn() } }));
vi.mock('@/i18n', () => ({ t: (k) => k }));

const { ajax, ajaxPost, ajaxPut, ajaxDelete } = await import('@/utils/request');

const jsonRes = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

describe('request.js 便捷包装失败不悬挂', () => {
  beforeEach(() => { vi.unstubAllGlobals(); });

  it('ajax 成功时返回解包 data', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonRes({ success: true, data: { id: 1 } })));
    await expect(ajax('/plans')).resolves.toEqual({ id: 1 });
  });

  it('ajax 业务失败（success=false）时 resolve undefined', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonRes({ success: false, errors: [{ field: 'x', message: 'bad' }] })));
    await expect(ajax('/plans')).resolves.toBeUndefined();
  });

  it('ajaxPost / ajaxPut / ajaxDelete 网络异常时均 resolve undefined', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down'); }));
    await expect(ajaxPost('/plans', {})).resolves.toBeUndefined();
    await expect(ajaxPut('/plans/1', {})).resolves.toBeUndefined();
    await expect(ajaxDelete('/plans/1', {})).resolves.toBeUndefined();
  });
});
