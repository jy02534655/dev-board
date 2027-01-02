// tests/net_guard_unit.mjs — 出站 Webhook SSRF 防护单测（server/src/core/netGuard.js）
// + 环境指纹探测缓存单测（server/src/core/managers.js 的 collectEnvFingerprint）
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import {
  isPrivateAddress, isPrivateIPv4, isPrivateIPv6, normalizeHost, hostMatchesAllowList,
  notifyAllowHosts, checkNotifyUrlSync, checkNotifyUrl, fetchPinned,
} from '../server/src/core/netGuard.js';
import {
  collectEnvFingerprint, clearEnvProbeCache, getEnvProbeStats, resetEnvProbeStats,
} from '../server/src/core/managers.js';

let pass = 0;
let failed = 0;
const t = (name, fn) => {
  try {
    fn();
    pass++;
    console.log(`  ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL ${name}: ${e.message}`);
  }
};
const ta = async (name, fn) => {
  try {
    await fn();
    pass++;
    console.log(`  ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL ${name}: ${e.message}`);
  }
};

// 测试期间不继承宿主机的放行配置
const savedEnv = {
  ALLOW_PRIVATE: process.env.DEVBOARD_NOTIFY_ALLOW_PRIVATE,
  ALLOW_HOSTS: process.env.DEVBOARD_NOTIFY_ALLOW_HOSTS,
  PROBE_TTL: process.env.DEVBOARD_ENV_PROBE_TTL_MS,
  GIT_TTL: process.env.DEVBOARD_ENV_GIT_TTL_MS,
};
delete process.env.DEVBOARD_NOTIFY_ALLOW_PRIVATE;
delete process.env.DEVBOARD_NOTIFY_ALLOW_HOSTS;
delete process.env.DEVBOARD_ENV_PROBE_TTL_MS;
delete process.env.DEVBOARD_ENV_GIT_TTL_MS;
const restoreEnv = () => {
  for (const [k, v] of Object.entries({
    DEVBOARD_NOTIFY_ALLOW_PRIVATE: savedEnv.ALLOW_PRIVATE,
    DEVBOARD_NOTIFY_ALLOW_HOSTS: savedEnv.ALLOW_HOSTS,
    DEVBOARD_ENV_PROBE_TTL_MS: savedEnv.PROBE_TTL,
    DEVBOARD_ENV_GIT_TTL_MS: savedEnv.GIT_TTL,
  })) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
};

// ─── 1. 内网 / 回环 / 保留地址识别 ───
t('IPv4：回环 / 私网 / 链路本地 / CGNAT / 保留 判为内网', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255']) {
    assert.equal(isPrivateIPv4(ip), true, `${ip} 应判为内网`);
    assert.equal(isPrivateAddress(ip), true, `${ip} 应判为内网`);
  }
});
t('IPv4：公网地址不判内网', () => {
  for (const ip of ['8.8.8.8', '1.1.1.1', '93.184.216.34', '172.15.0.1', '172.32.0.1', '100.63.0.1']) {
    assert.equal(isPrivateIPv4(ip), false, `${ip} 不应判为内网`);
  }
});
t('IPv6：回环 / ULA / 链路本地 / 组播 / 映射到 127.0.0.1 判为内网', () => {
  for (const ip of ['::1', '::', 'fd00::1', 'fc00::1', 'fe80::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '64:ff9b::7f00:1']) {
    assert.equal(isPrivateIPv6(ip), true, `${ip} 应判为内网`);
  }
});
t('IPv6：公网地址不判内网', () => {
  for (const ip of ['2606:4700:4700::1111', '2001:4860:4860::8888', '::ffff:8.8.8.8']) {
    assert.equal(isPrivateIPv6(ip), false, `${ip} 不应判为内网`);
  }
});
t('非法 IP 按不安全处理', () => {
  assert.equal(isPrivateAddress('not-an-ip'), true);
  assert.equal(isPrivateIPv6('zzzz::1'), true);
  assert.equal(isPrivateIPv4('999.1.1.1'), true);
});

// ─── 2. 保存时同步校验（协议 / localhost / IP 字面量） ───
t('公网域名 URL 放行，标记 needsDns', () => {
  const r = checkNotifyUrlSync('https://hooks.example.com/dev-board?x=1');
  assert.equal(r.ok, true);
  assert.equal(r.needsDns, true);
});
t('公网 IP 字面量放行，无需 DNS', () => {
  const r = checkNotifyUrlSync('http://93.184.216.34:8080/hook');
  assert.equal(r.ok, true);
  assert.equal(r.needsDns, false);
});
t('localhost / *.localhost 被拒', () => {
  assert.equal(checkNotifyUrlSync('http://localhost:5180/hook').ok, false);
  assert.equal(checkNotifyUrlSync('http://api.localhost/hook').ok, false);
});
t('内网 / 回环 / 云元数据 IP 字面量被拒', () => {
  for (const u of ['http://127.0.0.1:8080/hook', 'http://[::1]:8080/hook', 'http://10.0.0.5/hook', 'http://192.168.1.2/hook', 'http://169.254.169.254/latest/meta-data/', 'http://[::ffff:127.0.0.1]/hook']) {
    assert.equal(checkNotifyUrlSync(u).ok, false, `${u} 应被拒`);
  }
});
t('非 http/https 协议被拒', () => {
  assert.equal(checkNotifyUrlSync('ftp://example.com/hook').ok, false);
  assert.equal(checkNotifyUrlSync('file:///etc/passwd').ok, false);
  assert.equal(checkNotifyUrlSync('not a url').ok, false);
});

// ─── 3. 显式放行：主机白名单 / 允许内网开关 ───
t('主机白名单：精确匹配放行', () => {
  process.env.DEVBOARD_NOTIFY_ALLOW_HOSTS = '127.0.0.1';
  assert.equal(checkNotifyUrlSync('http://127.0.0.1:8080/hook').ok, true);
  assert.equal(checkNotifyUrlSync('http://127.0.0.2:8080/hook').ok, false);
  delete process.env.DEVBOARD_NOTIFY_ALLOW_HOSTS;
});
t('主机白名单：*.子域 通配 + 大小写 / 末尾点归一', () => {
  assert.equal(hostMatchesAllowList('a.corp.example', ['*.corp.example']), true);
  assert.equal(hostMatchesAllowList('corp.example', ['*.corp.example']), false);
  assert.equal(hostMatchesAllowList('evilcorp.example', ['*.corp.example']), false);
  assert.equal(hostMatchesAllowList('Hook.Example.COM', ['hook.example.com']), true);
  assert.equal(normalizeHost('[::1]'), '::1');
  assert.deepEqual(notifyAllowHosts(' a, *.b.c '), ['a', '*.b.c']);
});
t('DEVBOARD_NOTIFY_ALLOW_PRIVATE=1 放行全部内网', () => {
  process.env.DEVBOARD_NOTIFY_ALLOW_PRIVATE = '1';
  assert.equal(checkNotifyUrlSync('http://127.0.0.1:8080/hook').ok, true);
  assert.equal(checkNotifyUrlSync('http://localhost:8080/hook').ok, true);
  delete process.env.DEVBOARD_NOTIFY_ALLOW_PRIVATE;
  assert.equal(checkNotifyUrlSync('http://127.0.0.1:8080/hook').ok, false);
});

// ─── 4. 发送时异步校验：同步被拒的直接返回，不查 DNS ───
await ta('async：同步阶段已拒的 URL 直接返回 ok=false', async () => {
  const r = await checkNotifyUrl('http://169.254.169.254/latest/meta-data/');
  assert.equal(r.ok, false);
  assert.match(r.reason, /内网/);
});
await ta('async：无 DNS 的非法主机名被拒（不抛异常）', async () => {
  const r = await checkNotifyUrl('http://definitely-not-a-real-host.invalid/hook');
  assert.equal(r.ok, false);
});

// ─── 5. 环境指纹探测缓存 ───
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-guard-fp-'));
const fakeEntry = { project: { id: 'p1', path: tmpDir } };

t('指纹：首轮探测后二次调用命中缓存（不再 spawn）', () => {
  clearEnvProbeCache();
  resetEnvProbeStats();
  const fp1 = collectEnvFingerprint(fakeEntry);
  const afterFirst = getEnvProbeStats();
  assert.ok(afterFirst.tool >= 2, `首轮应探测 npm/python，实际 tool=${afterFirst.tool}`);
  assert.ok(afterFirst.git >= 1, `首轮应探测 git，实际 git=${afterFirst.git}`);
  const fp2 = collectEnvFingerprint(fakeEntry);
  const afterSecond = getEnvProbeStats();
  assert.equal(afterSecond.tool, afterFirst.tool, '第二次不应再 spawn 工具版本');
  assert.equal(afterSecond.git, afterFirst.git, '第二次不应再 spawn git');
  assert.ok(afterSecond.hits >= 3, `第二次应全部命中缓存，hits=${afterSecond.hits}`);
  assert.deepEqual(fp2, fp1, '两次指纹应一致');
  assert.equal(typeof fp1.os, 'string');
  assert.equal(fp1.node, process.version);
});
t('指纹：TTL=0 关闭缓存，每次重新探测', () => {
  process.env.DEVBOARD_ENV_PROBE_TTL_MS = '0';
  process.env.DEVBOARD_ENV_GIT_TTL_MS = '0';
  const before = getEnvProbeStats();
  collectEnvFingerprint(fakeEntry);
  collectEnvFingerprint(fakeEntry);
  const after = getEnvProbeStats();
  assert.equal(after.tool - before.tool, 4, 'TTL=0 时两次调用应各探测 npm/python（共 4 次）');
  assert.ok(after.git - before.git >= 2, 'TTL=0 时两次调用应各探测 git');
  delete process.env.DEVBOARD_ENV_PROBE_TTL_MS;
  delete process.env.DEVBOARD_ENV_GIT_TTL_MS;
});
t('指纹：git 探测能拿到仓库 HEAD 与脏标记（临时 git 仓库）', () => {
  const probe = spawnSync('git', ['--version'], { encoding: 'utf8', windowsHide: true });
  if (probe.status !== 0) { console.log('  (git 不可用，跳过)'); return; }
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'net-guard-git-'));
  const git = (...args) => spawnSync('git', ['-c', 'user.email=t@t.invalid', '-c', 'user.name=t', ...args], { cwd: repo, encoding: 'utf8', windowsHide: true });
  assert.equal(git('init', '-q').status, 0);
  assert.equal(git('commit', '--allow-empty', '-m', 'init', '-q').status, 0);
  clearEnvProbeCache();
  const clean = collectEnvFingerprint({ project: { id: 'p2', path: repo } });
  assert.match(String(clean.git_head || ''), /^[0-9a-f]{7,40}$/, `git_head 应为 commit 哈希，实际 ${clean.git_head}`);
  assert.equal(clean.git_dirty, false);
  fs.writeFileSync(path.join(repo, 'dirty.txt'), 'x');
  clearEnvProbeCache(); // 清掉缓存后才会重新探测，看到新产生的未跟踪文件
  const dirty = collectEnvFingerprint({ project: { id: 'p2', path: repo } });
  assert.equal(dirty.git_dirty, true);
  fs.rmSync(repo, { recursive: true, force: true });
});

// ─── 6. 回环服务器实证：异步校验后真实可达（白名单放行时能发出） ───
await ta('async：白名单放行 127.0.0.1（与发送路径一致）', async () => {
  process.env.DEVBOARD_NOTIFY_ALLOW_HOSTS = '127.0.0.1';
  const r = await checkNotifyUrl('http://127.0.0.1:9/hook');
  assert.equal(r.ok, true);
  delete process.env.DEVBOARD_NOTIFY_ALLOW_HOSTS;
  const blocked = await checkNotifyUrl('http://127.0.0.1:9/hook');
  assert.equal(blocked.ok, false);
  assert.match(blocked.reason, /内网|回环/);
});

void net;

// ─── 7. R-13：发送时固定已校验 IP（防 DNS rebinding），保留 Host 头且不跟随重定向 ───
await ta('fetchPinned：固定已校验 IP 直连，Host 与 body 正确', async () => {
  const seen = {};
  const srv = http.createServer((req, res) => {
    seen.host = req.headers.host;
    seen.method = req.method;
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seen.body = body;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  try {
    const res = await fetchPinned(`http://example.invalid:${port}/hook`, ['127.0.0.1'], {
      body: JSON.stringify({ event: 'run.finished' }),
      headers: { 'content-type': 'application/json' },
    });
    assert.equal(res.ok, true);
    assert.equal(res.status, 200);
    assert.equal(seen.host, `example.invalid:${port}`);
    assert.equal(seen.method, 'POST');
    assert.equal(seen.body, '{"event":"run.finished"}');
  } finally {
    srv.close();
  }
});

await ta('fetchPinned：3xx 不跟随，返回非 ok', async () => {
  const srv = http.createServer((_req, res) => {
    res.writeHead(302, { location: 'http://127.0.0.1/internal' });
    res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const res = await fetchPinned(`http://example.invalid:${srv.address().port}/hook`, ['127.0.0.1']);
    assert.equal(res.status, 302);
    assert.equal(res.ok, false);
  } finally {
    srv.close();
  }
});

restoreEnv();
fs.rmSync(tmpDir, { recursive: true, force: true });

console.log(`\n出站地址防护 / 环境指纹缓存单测：${pass} 通过 / ${failed} 失败`);
process.exit(failed ? 1 : 0);
