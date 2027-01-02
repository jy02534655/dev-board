// netGuard.js — 出站 Webhook 地址防护（SSRF）：只允许公网 http/https 目标
// 评审观察（2026-12-29）：notify.url 原先只校验 http/https，内网地址也能发。
// 校验分两段：
//   1) 保存时（validation 校验层，同步 checkNotifyUrlSync）：协议、主机名、IP 字面量 / localhost 是否属于内网；
//   2) 发送时（异步 checkNotifyUrl）：DNS 解析后再查一遍解析到的地址（防域名解析到 127.0.0.1，如 127.1 / 2130706433），
//      且发送时 fetch 用 redirect:'manual'，不跟 3xx 重定向（防公网地址 302 到内网）。
// 内网 / 回环 / 链路本地 / 保留地址默认拒绝；确实要发内网（自建 hook、本机调试）时显式放行：
//   DEVBOARD_NOTIFY_ALLOW_HOSTS=127.0.0.1,*.corp.example   主机白名单（精确主机名或 *.子域），命中即放行
//   DEVBOARD_NOTIFY_ALLOW_PRIVATE=1                        放行全部内网地址（仅建议本机 / 纯内网部署）
import net from 'node:net';
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';

const envStr = (name) => String(process.env[name] ?? '').trim();

export function allowPrivateEnabled() {
  const v = envStr('DEVBOARD_NOTIFY_ALLOW_PRIVATE').toLowerCase();
  return v === '1' || v === 'true' || v === 'yes';
}

export function notifyAllowHosts(raw = envStr('DEVBOARD_NOTIFY_ALLOW_HOSTS')) {
  return String(raw || '').split(/[,\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
}

// 主机名归一：小写、去 IPv6 方括号、去末尾点
export function normalizeHost(host) {
  let h = String(host || '').trim().toLowerCase();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  if (h.endsWith('.')) h = h.slice(0, -1);
  return h;
}

export function hostMatchesAllowList(host, allow = notifyAllowHosts()) {
  const h = normalizeHost(host);
  if (!h) return false;
  return allow.some((p) => {
    const pat = normalizeHost(p);
    if (!pat) return false;
    if (pat === h) return true;
    if (pat.startsWith('*.')) return h.length > pat.length - 1 && h.endsWith(pat.slice(1));
    return false;
  });
}

// IPv4 非公网段：回环 / 私网 / 链路本地（含云元数据 169.254.169.254）/ CGNAT / 保留 / 组播 / 文档与测试用段
export function isPrivateIPv4(ip) {
  const p = String(ip).split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true; // 解析不了按不安全处理
  const [a, b, c] = p;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 回环
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 链路本地 / 云元数据
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // 192.0.0.0/24, 192.0.2.0/24 TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // 组播 224.0.0.0/4 + 保留 240.0.0.0/4
  return false;
}

// IPv6 → 8 个 16 位整数；解析失败返回 null
function ipv6Hextets(ip) {
  let s = normalizeHost(ip);
  const v4 = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    const p = v4[1].split('.').map(Number);
    if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    s = `${s.slice(0, -v4[1].length)}${((p[0] << 8) | p[1]).toString(16)}:${((p[2] << 8) | p[3]).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - left.length - right.length;
  if (halves.length === 1 && missing !== 0) return null;
  if (missing < 0) return null;
  const parts = [...left, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...right];
  const nums = parts.map((h) => (/^[0-9a-f]{1,4}$/i.test(h) ? parseInt(h, 16) : NaN));
  if (nums.length !== 8 || nums.some((n) => !Number.isFinite(n))) return null;
  return nums;
}

export function isPrivateIPv6(ip) {
  const g = ipv6Hextets(ip);
  if (!g) return true; // 解析不了按不安全处理
  if (g.every((x) => x === 0)) return true; // :: 未指定
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true; // ::1 回环
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 唯一本地地址
  if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 链路本地
  if ((g[0] & 0xff00) === 0xff00) return true; // ff00::/8 组播
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // 2001:db8::/32 文档地址
  // IPv4 映射（::ffff:a.b.c.d）/ IPv4 兼容（::a.b.c.d）/ NAT64（64:ff9b::a.b.c.d）：按内嵌的 IPv4 判
  const embedded = (hi, lo) => `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
  if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0)) return isPrivateIPv4(embedded(g[6], g[7]));
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return isPrivateIPv4(embedded(g[6], g[7]));
  return false;
}

// 内网 / 回环 / 保留地址返回 true（非公网，不允许作为 Webhook 目标）
export function isPrivateAddress(addr) {
  const host = normalizeHost(addr);
  const kind = net.isIP(host);
  if (kind === 4) return isPrivateIPv4(host);
  if (kind === 6) return isPrivateIPv6(host);
  return true; // 不是合法 IP → 不可信
}

// 保存时校验（同步，不查 DNS）：协议 / 主机名 / localhost / IP 字面量
// 返回 { ok, needsDns, reason? }：needsDns=true 表示是域名，发送时还要做 DNS 解析检查
export function checkNotifyUrlSync(urlStr) {
  const raw = String(urlStr || '').trim();
  let u;
  try { u = new URL(raw); } catch { return { ok: false, reason: 'notify.url 不是合法的 URL' }; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, reason: 'notify.url 只允许 http/https 地址' };
  const host = normalizeHost(u.hostname);
  if (!host) return { ok: false, reason: 'notify.url 缺少主机名' };
  // 显式放行：主机白名单命中，或开了"允许内网"开关
  if (hostMatchesAllowList(host) || allowPrivateEnabled()) return { ok: true, needsDns: false };
  if (host === 'localhost' || host.endsWith('.localhost')) {
    return { ok: false, reason: 'notify.url 不允许本机回环地址（localhost）；确需本机 Webhook 请配置 DEVBOARD_NOTIFY_ALLOW_HOSTS' };
  }
  if (net.isIP(host) && isPrivateAddress(host)) {
    return { ok: false, reason: `notify.url 不允许内网 / 回环 / 保留地址（${host}）；确需内网 Webhook 请配置 DEVBOARD_NOTIFY_ALLOW_HOSTS` };
  }
  return { ok: true, needsDns: !net.isIP(host) };
}

// 发送时校验（异步）：同步段 + DNS 解析后的每个地址都必须是公网地址
export async function checkNotifyUrl(urlStr) {
  const base = checkNotifyUrlSync(urlStr);
  if (!base.ok || !base.needsDns) return base;
  const host = normalizeHost(new URL(String(urlStr).trim()).hostname);
  let addrs;
  try {
    addrs = await dns.lookup(host, { all: true, verbatim: true });
  } catch (err) {
    return { ok: false, reason: `notify.url 域名解析失败（${err.code || err.message}）` };
  }
  if (!addrs.length) return { ok: false, reason: 'notify.url 域名没有解析结果' };
  const bad = addrs.find((a) => isPrivateAddress(a.address));
  if (bad) {
    return { ok: false, reason: `notify.url 域名 ${host} 解析到内网 / 保留地址（${bad.address}），已拦截` };
  }
  return { ok: true, needsDns: false, addresses: addrs.map((a) => a.address) };
}

// 固定已校验 IP 发起请求（消除 DNS rebinding 窗口）：
// lookup 直接返回校验时的地址，http/https 仍用原 URL 的 hostname 做 Host 头与 TLS SNI，
// 且默认不跟随 3xx 重定向，避免公网地址跳到内网。
export function fetchPinned(urlStr, addresses, { method = 'POST', headers = {}, body, timeoutMs = 5000 } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(urlStr); } catch (err) { reject(err); return; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      reject(new Error(`通知地址协议非法：${u.protocol}`)); return;
    }
    const pinned = (Array.isArray(addresses) && addresses[0]) || (net.isIP(u.hostname) ? u.hostname : '');
    if (!pinned || !net.isIP(pinned)) {
      reject(new Error('没有可用于固定连接的已校验 IP')); return;
    }
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request(u, {
      method,
      headers,
      lookup: (_hostname, opts, cb) => {
        const family = net.isIP(pinned) === 6 ? 6 : 4;
        // Node 24 默认 autoSelectFamily，lookup 会以 all:true 请求数组形式
        if (opts && opts.all) cb(null, [{ address: pinned, family }]);
        else cb(null, pinned, family);
      },
    }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => resolve({
        ok: res.statusCode >= 200 && res.statusCode < 300,
        status: res.statusCode,
        text: () => Promise.resolve(text),
      }));
    });
    req.setTimeout(Math.min(30000, Math.max(1000, Number(timeoutMs) || 5000)), () => {
      req.destroy(new Error('通知请求超时'));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}
