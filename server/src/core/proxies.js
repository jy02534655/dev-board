// proxies.js — 代理配置管理（全局，存注册库 proxy 表）
// 移植自 codewhale-tool 的 ProxyManager：HTTP / SOCKS5 代理的增删改查 + 默认代理 + 列表密码掩码。
// 供 Skill 下载等出站场景使用（skills.js 通过 getProxyRaw 取明文配置）。
import { genId } from './shared.js';
import { regAll, regGet, regRun, now } from './db.js';

export const PROXY_TYPES = ['http', 'socks5'];
export const MASKED_PASSWORD = '******';

const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const HOSTNAME_RE = /^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

export function isValidProxyHost(value) {
  const host = String(value || '').trim();
  if (!host || host.length > 255) return false;
  if (IPV4_RE.test(host)) {
    return host.split('.').map(Number).every((n) => n >= 0 && n <= 255);
  }
  if (host.includes(':')) {
    // IPv6 字面量（允许方括号写法）：仅 hex / 冒号 / 点号
    const bare = host.replace(/^\[|\]$/g, '');
    return /^[0-9a-fA-F:.]+$/.test(bare) && bare.includes(':');
  }
  return HOSTNAME_RE.test(host);
}

function normalizeRow(row) {
  if (!row) return row;
  const hasAuth = !!(row.auth_username || row.auth_password);
  return {
    id: row.id,
    alias: row.alias,
    type: row.type,
    host: row.host,
    port: row.port,
    auth: hasAuth ? { username: row.auth_username || '', password: row.auth_password || '' } : undefined,
    default: !!row.is_default,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

// 列表/接口输出：密码掩码
export function maskProxy(proxy) {
  if (!proxy) return proxy;
  return {
    ...proxy,
    auth: proxy.auth ? { ...proxy.auth, password: proxy.auth.password ? MASKED_PASSWORD : '' } : undefined,
  };
}

function normalizeAuth(input) {
  const auth = input && typeof input === 'object' && !Array.isArray(input) ? input : null;
  if (!auth) return { username: '', password: '' };
  const username = typeof auth.username === 'string' ? auth.username.trim() : '';
  const password = typeof auth.password === 'string' ? auth.password : '';
  return { username, password };
}

export function validateProxy(body, { partial = false } = {}) {
  const errors = [];
  const b = body || {};
  const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
  if (!partial || has('alias')) {
    const alias = typeof b.alias === 'string' ? b.alias.trim() : '';
    if (!alias) errors.push({ field: 'alias', message: '别名 alias 必填' });
    else if (alias.length > 64) errors.push({ field: 'alias', message: '别名 alias 最长 64 个字符' });
  }
  if (!partial || has('type')) {
    if (!PROXY_TYPES.includes(b.type)) {
      errors.push({ field: 'type', message: `代理类型 type 只能是：${PROXY_TYPES.join(' / ')}` });
    }
  }
  if (!partial || has('host')) {
    if (!isValidProxyHost(b.host)) {
      errors.push({ field: 'host', message: '主机地址 host 必填，需为合法的 IPv4 / IPv6 / 主机名' });
    }
  }
  if (!partial || has('port')) {
    const port = Number(b.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      errors.push({ field: 'port', message: '端口 port 必须是 1-65535 的整数' });
    }
  }
  if (has('auth') && b.auth !== undefined && b.auth !== null) {
    if (typeof b.auth !== 'object' || Array.isArray(b.auth)) {
      errors.push({ field: 'auth', message: 'auth 必须是对象 { username, password }' });
    } else {
      if (has('auth') && b.auth.username !== undefined && typeof b.auth.username !== 'string') {
        errors.push({ field: 'auth.username', message: 'auth.username 必须是字符串' });
      }
      if (has('auth') && b.auth.password !== undefined && typeof b.auth.password !== 'string') {
        errors.push({ field: 'auth.password', message: 'auth.password 必须是字符串' });
      }
    }
  }
  return errors;
}

export function listProxies() {
  const rows = regAll('SELECT * FROM proxy ORDER BY is_default DESC, created_at ASC, id ASC');
  return { data: rows.map(normalizeRow).map(maskProxy) };
}

export function getProxy(id) {
  const row = regGet('SELECT * FROM proxy WHERE id = ?', [String(id || '')]);
  return row ? maskProxy(normalizeRow(row)) : null;
}

// 内部使用：返回未掩码的代理配置（含明文密码），仅供服务端下载逻辑调用
export function getProxyRaw(id) {
  const row = regGet('SELECT * FROM proxy WHERE id = ?', [String(id || '')]);
  return row ? normalizeRow(row) : null;
}

export function addProxy(body) {
  const errors = validateProxy(body);
  if (errors.length) return { errors };
  const b = body || {};
  const auth = normalizeAuth(b.auth);
  const existing = regAll('SELECT id FROM proxy');
  const id = genId('proxy');
  const ts = now();
  regRun(
    `INSERT INTO proxy (id, alias, type, host, port, auth_username, auth_password, is_default, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, String(b.alias).trim(), b.type, String(b.host).trim(), Number(b.port), auth.username, auth.password, existing.length === 0 ? 1 : 0, ts, ts],
  );
  return { data: getProxy(id) };
}

export function updateProxy(id, body) {
  const row = regGet('SELECT * FROM proxy WHERE id = ?', [String(id || '')]);
  if (!row) return { errors: [{ field: 'id', message: '代理不存在' }], notFound: true };
  const b = body || {};
  const errors = validateProxy(b, { partial: true });
  if (errors.length) return { errors };
  const cur = normalizeRow(row);
  const alias = b.alias !== undefined ? String(b.alias).trim() : cur.alias;
  const type = b.type !== undefined ? b.type : cur.type;
  const host = b.host !== undefined ? String(b.host).trim() : cur.host;
  const port = b.port !== undefined ? Number(b.port) : cur.port;
  let username = cur.auth ? cur.auth.username : '';
  let password = cur.auth ? cur.auth.password : '';
  if (b.auth !== undefined) {
    if (b.auth === null) {
      username = '';
      password = '';
    } else {
      const next = normalizeAuth(b.auth);
      username = next.username;
      // 编辑时前端回传掩码密码：保留原密码，不把 ****** 写进库
      password = next.password === MASKED_PASSWORD ? password : next.password;
    }
  }
  regRun(
    'UPDATE proxy SET alias = ?, type = ?, host = ?, port = ?, auth_username = ?, auth_password = ?, updated_at = ? WHERE id = ?',
    [alias, type, host, port, username, password, now(), row.id],
  );
  return { data: getProxy(row.id) };
}

export function removeProxy(id) {
  const row = regGet('SELECT * FROM proxy WHERE id = ?', [String(id || '')]);
  if (!row) return { errors: [{ field: 'id', message: '代理不存在' }], notFound: true };
  regRun('DELETE FROM proxy WHERE id = ?', [row.id]);
  // 删掉默认代理后，把剩余第一个提升为默认，保证“有代理就有默认”
  if (row.is_default) {
    const first = regGet('SELECT id FROM proxy ORDER BY created_at ASC, id ASC LIMIT 1');
    if (first) regRun('UPDATE proxy SET is_default = 1, updated_at = ? WHERE id = ?', [now(), first.id]);
  }
  return { data: { removed: true, id: row.id } };
}

export function setDefaultProxy(id) {
  const row = regGet('SELECT * FROM proxy WHERE id = ?', [String(id || '')]);
  if (!row) return { errors: [{ field: 'id', message: '代理不存在' }], notFound: true };
  regRun('UPDATE proxy SET is_default = 0 WHERE is_default = 1');
  regRun('UPDATE proxy SET is_default = 1, updated_at = ? WHERE id = ?', [now(), row.id]);
  return { data: getProxy(row.id) };
}
