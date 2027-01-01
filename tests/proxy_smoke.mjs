// tests/proxy_smoke.mjs — 代理管理 REST 冒烟（隔离临时服务，不触碰真实库）
// 覆盖：代理 REST CRUD / 默认 / 掩码 / 字段校验；dist 存在时用 Playwright 检查代理页渲染。
// 退出码：0=通过 / 1=有失败
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { createClient, isSuccess, errorText } from './longterm/lib/http.mjs';
import { startServer } from './longterm/lib/server.mjs';
import { pickPort } from './longterm/lib/util.mjs';

let failures = 0;
const check = (name, cond, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail && !cond ? `  (${detail})` : ''}`);
  if (!cond) failures++;
};

const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proxy-smoke-'));
const dataDir = path.join(runDir, 'data');
const configDir = path.join(runDir, 'config');
const logFile = path.join(runDir, 'server.log');

const port = await pickPort(5310);
const server = await startServer({ port, dataDir, configDir, logFile });
const api = createClient(server.apiBase);

try {
  console.log('== 代理管理 REST ==');
  const px0 = await api.get('/proxies');
  check('代理列表初始为空', isSuccess(px0) && Array.isArray(px0.body.data) && px0.body.data.length === 0, errorText(px0));

  const pxAdd = await api.post('/proxies', { alias: '冒烟代理', type: 'socks5', host: '127.0.0.1', port: 1080, auth: { username: 'u', password: 'p' } });
  check('新增代理 200', isSuccess(pxAdd) && pxAdd.body.data?.id, errorText(pxAdd));
  const pxId = pxAdd.body?.data?.id;
  check('首个代理自动默认', pxAdd.body?.data?.default === true);
  check('新增返回密码已掩码', pxAdd.body?.data?.auth?.password === '******', JSON.stringify(pxAdd.body?.data?.auth));

  const pxAdd2 = await api.post('/proxies', { alias: 'HTTP 代理', type: 'http', host: 'proxy.example.com', port: 8080 });
  check('新增第二个代理 200', isSuccess(pxAdd2) && pxAdd2.body.data?.default === false, errorText(pxAdd2));
  const pxId2 = pxAdd2.body?.data?.id;

  const pxBad = await api.post('/proxies', { alias: '', type: 'ftp', host: 'bad host', port: 99999 });
  check('非法代理返回 400 + 字段错误', pxBad.status === 400 && Array.isArray(pxBad.body?.errors) && pxBad.body.errors.length >= 3, errorText(pxBad));

  const pxUpd = await api.put(`/proxies/${pxId}`, { alias: '冒烟代理-改', port: 1081, auth: { username: 'u', password: '******' } });
  check('更新代理 200', isSuccess(pxUpd) && pxUpd.body.data?.port === 1081 && pxUpd.body.data?.alias === '冒烟代理-改', errorText(pxUpd));
  check('更新后密码仍为掩码', pxUpd.body?.data?.auth?.password === '******');

  const pxDef = await api.put(`/proxies/${pxId2}/default`, {});
  check('设为默认 200', isSuccess(pxDef) && pxDef.body.data?.default === true, errorText(pxDef));
  const pxList = await api.get('/proxies');
  check('默认代理排首位', pxList.body?.data?.[0]?.id === pxId2, JSON.stringify((pxList.body?.data || []).map((p) => p.alias)));
  check('列表密码全部掩码', (pxList.body?.data || []).every((p) => !p.auth || p.auth.password === '******' || p.auth.password === ''));

  const pxDel = await api.del(`/proxies/${pxId2}`);
  check('删除默认代理 200', isSuccess(pxDel) && pxDel.body.data?.removed === true, errorText(pxDel));
  const pxList2 = await api.get('/proxies');
  check('删除默认后剩余代理自动默认', pxList2.body?.data?.[0]?.id === pxId && pxList2.body.data[0].default === true, JSON.stringify(pxList2.body?.data));
  check('删除不存在的代理 404', (await api.del('/proxies/proxy_nope')).status === 404);

  // ─── UI 渲染检查（可选：dist 存在且 playwright 可用时）───
  try {
    const distIndex = path.resolve('web/dist/index.html');
    if (fs.existsSync(distIndex) && process.env.RUN_UI !== '0') {
      const { runPreview } = await import('./longterm/lib/server.mjs');
      const previewPort = await pickPort(4290);
      const preview = await runPreview({ port: previewPort, apiTarget: server.base, logFile: path.join(runDir, 'preview.log') });
      try {
        // 优先按当前环境解析 playwright；失败时回退到 web/package.json（playwright 装在 web/node_modules）
        let chromium = null;
        try {
          ({ chromium } = await import('playwright'));
        } catch {
          try {
            const webRequire = createRequire(path.resolve('web/package.json'));
            ({ chromium } = webRequire('playwright'));
          } catch { /* 未安装 */ }
        }
        if (!chromium) {
          console.log('SKIP  UI 渲染检查（playwright 未安装）');
        } else {
          const browser = await chromium.launch({ headless: true });
          const page = await browser.newPage();
          await page.goto(`${preview.base}/#/proxies`);
          await page.waitForSelector('.proxy-card, .brand-empty', { timeout: 8000 }).catch(() => {});
          check('代理页渲染', (await page.locator('.proxy-card').count()) >= 1 || (await page.locator('.brand-empty').count()) >= 1);
          check('侧边栏无 Skill 管理入口', (await page.locator('.nav-item', { hasText: 'Skill 管理' }).count()) === 0);
          await browser.close();
        }
      } catch (e) {
        console.log(`SKIP  UI 渲染检查（${e.message?.slice(0, 80)}）`);
      } finally {
        preview.stop();
      }
    } else {
      console.log('SKIP  UI 渲染检查（未构建或 RUN_UI=0）');
    }
  } catch (e) {
    console.log(`SKIP  UI 渲染检查（${e.message?.slice(0, 80)}）`);
  }
} finally {
  try { server.stop(); } catch { /* ignore */ }
  try { fs.rmSync(runDir, { recursive: true, force: true }); } catch { /* ignore */ }
}

if (failures) { console.error(`FAILED: ${failures} 项`); process.exit(1); }
console.log('proxy smoke ALL PASS');
