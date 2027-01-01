// tests/proxy_unit.mjs — 代理管理 单元测试（直连 core，不依赖服务）
// 覆盖：代理 CRUD / 默认代理 / 密码掩码 / 字段校验 / 删除默认后自动提升。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const ownsDataDir = !process.env.DEVBOARD_DATA_DIR;
const dataDir = ownsDataDir ? fs.mkdtempSync(path.join(os.tmpdir(), 'db-px-data-')) : '';
if (dataDir) process.env.DEVBOARD_DATA_DIR = dataDir;

const px = await import('../server/src/core/proxies.js');

const fails = [];
const ok = (name, cond, extra = '') => {
  if (cond) console.log(`  PASS ${name}`);
  else { fails.push(name); console.error(`  FAIL ${name} ${extra}`); }
};

const cleanup = () => {
  if (dataDir) { try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ } }
};
process.on('exit', cleanup);

console.log('== 代理管理 ==');
const emptyPx = px.listProxies();
ok('空代理列表返回 []', !emptyPx.errors && Array.isArray(emptyPx.data) && emptyPx.data.length === 0, JSON.stringify(emptyPx.errors || {}));

const p1 = px.addProxy({ alias: '公司代理', type: 'socks5', host: '127.0.0.1', port: 1080, auth: { username: 'u1', password: 'secret' } });
ok('新增代理成功', !p1.errors && p1.data?.id?.startsWith('proxy_'), JSON.stringify(p1.errors || {}));
ok('首个代理自动设为默认', p1.data?.default === true, String(p1.data?.default));
ok('返回给前端的密码已掩码', p1.data?.auth?.password === px.MASKED_PASSWORD, JSON.stringify(p1.data?.auth));

const p2 = px.addProxy({ alias: '家用代理', type: 'http', host: 'proxy.example.com', port: 8080 });
ok('第二个代理新增成功且非默认', !p2.errors && p2.data?.default === false, JSON.stringify(p2.errors || p2.data));

// 校验
ok('缺 alias 被拒绝', px.addProxy({ type: 'http', host: '127.0.0.1', port: 8080 }).errors?.[0]?.field === 'alias');
ok('非法 type 被拒绝', px.addProxy({ alias: 'x', type: 'ftp', host: '127.0.0.1', port: 8080 }).errors?.[0]?.field === 'type');
ok('非法 host 被拒绝', px.addProxy({ alias: 'x', type: 'http', host: 'bad host!', port: 8080 }).errors?.[0]?.field === 'host');
ok('非法 port 被拒绝（越界）', px.addProxy({ alias: 'x', type: 'http', host: '127.0.0.1', port: 70000 }).errors?.[0]?.field === 'port');
ok('非法 port 被拒绝（非整数）', px.addProxy({ alias: 'x', type: 'http', host: '127.0.0.1', port: 'abc' }).errors?.[0]?.field === 'port');
ok('IPv6 主机被接受', !px.addProxy({ alias: 'v6', type: 'http', host: '::1', port: 3128 }).errors);

// 更新：掩码密码回传时保留原密码
const upd = px.updateProxy(p1.data.id, { port: 1081, auth: { username: 'u1', password: px.MASKED_PASSWORD } });
ok('更新代理成功', !upd.errors && upd.data?.port === 1081, JSON.stringify(upd.errors || upd.data));
ok('掩码密码不覆盖原密码', px.getProxyRaw(p1.data.id)?.auth?.password === 'secret', JSON.stringify(px.getProxyRaw(p1.data.id)?.auth));
const upd2 = px.updateProxy(p2.data.id, { auth: { username: 'u2', password: 'p2' } });
ok('新增认证信息生效', !upd2.errors && px.getProxyRaw(p2.data.id)?.auth?.password === 'p2', JSON.stringify(upd2.errors || {}));
ok('清空 auth 后不再有认证信息', !px.updateProxy(p2.data.id, { auth: null }).errors && !px.getProxy(p2.data.id)?.auth);
ok('更新不存在的代理返回 404 标记', px.updateProxy('proxy_nope', { alias: 'x' }).notFound === true);

// 默认切换
const def = px.setDefaultProxy(p2.data.id);
ok('设为默认成功', !def.errors && def.data?.default === true, JSON.stringify(def.errors || {}));
ok('原默认被取消', px.getProxy(p1.data.id)?.default === false);
const list2 = px.listProxies().data;
ok('默认代理排在列表首位', list2[0]?.id === p2.data.id, JSON.stringify(list2.map((x) => x.alias)));
ok('列表密码均掩码', list2.every((x) => !x.auth || x.auth.password === px.MASKED_PASSWORD || x.auth.password === ''), JSON.stringify(list2.map((x) => x.auth)));

// 删除默认代理 → 剩余第一个自动成为默认
const delDef = px.removeProxy(p2.data.id);
ok('删除默认代理成功', !delDef.errors && delDef.data?.removed === true, JSON.stringify(delDef.errors || {}));
ok('删除后剩余代理自动成为默认', px.getProxy(p1.data.id)?.default === true);
ok('删除不存在的代理返回 404 标记', px.removeProxy('proxy_nope').notFound === true);
ok('设默认不存在的代理返回 404 标记', px.setDefaultProxy('proxy_nope').notFound === true);

// 全部删除后列表为空
for (const p of px.listProxies().data) px.removeProxy(p.id);
ok('全部删除后列表为空', px.listProxies().data.length === 0);

if (fails.length) { console.error(`FAILED: ${fails.length} 项`); process.exit(1); }
console.log('proxy unit ALL PASS');
