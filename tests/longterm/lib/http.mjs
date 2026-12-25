// tests/longterm/lib/http.mjs — 轻量 REST 客户端（超时、JSON 容错、统一返回）
export function createClient(base, { timeout = 15000 } = {}) {
  const root = base.replace(/\/$/, '');

  async function request(method, urlPath, { body, params, timeoutMs } = {}) {
    let url = `${root}${urlPath.startsWith('/') ? urlPath : `/${urlPath}`}`;
    if (params && Object.keys(params).length) {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
      }
      const s = qs.toString();
      if (s) url += (url.includes('?') ? '&' : '?') + s;
    }
    const init = { method, headers: {} };
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs || timeout) });
    } catch (e) {
      throw new Error(`请求失败 ${method} ${urlPath}：${e?.message || e}`);
    }
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* 非 JSON（如日志文本） */ }
    return { status: res.status, ok: res.ok, body: json, text, url };
  }

  return {
    base: root,
    request,
    get: (p, opts) => request('GET', p, opts),
    post: (p, body, opts) => request('POST', p, { ...opts, body }),
    put: (p, body, opts) => request('PUT', p, { ...opts, body }),
    del: (p, opts) => request('DELETE', p, opts),
  };
}

export const isSuccess = (r) => Boolean(r && r.status === 200 && r.body && r.body.success !== false);
export const errorText = (r) => {
  if (!r) return '无响应';
  if (r.body?.errors) return JSON.stringify(r.body.errors).slice(0, 800);
  if (r.body?.message) return String(r.body.message).slice(0, 800);
  return String(r.text || '').slice(0, 800);
};
