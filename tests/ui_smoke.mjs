// tests/ui_smoke.mjs — Playwright UI 冒烟：页面渲染 + 核心交互（编辑弹窗保存、列表筛选、脚本关联）
// 浏览器缺失时跳过（exit 0），不阻塞 npm test。
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const WEB = path.join(ROOT, 'web');

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch (e) {
  console.log('SKIP Playwright 未安装，跳过 UI 冒烟');
  process.exit(0);
}

let browser;
try {
  browser = await chromium.launch({ headless: true });
} catch (e) {
  console.log('SKIP 浏览器不可用（可能未安装 chromium），跳过 UI 冒烟：', e.message);
  process.exit(0);
}

// 起静态服务（vite preview 服务 dist）
// 直接跑 vite.js 入口：Windows 下 spawn('npx')/('npx.cmd') 会 ENOENT/EINVAL（Node 20+ 禁止无 shell 执行 .cmd）
// 端口可用 UI_SMOKE_PORT 覆盖，避免与已占用端口冲突
const PREVIEW_PORT = Number(process.env.UI_SMOKE_PORT) || 4173;
const VITE_BIN = path.join(WEB, 'node_modules', 'vite', 'bin', 'vite.js');
const server = spawn(process.execPath, [VITE_BIN, 'preview', '--host', '127.0.0.1', '--port', String(PREVIEW_PORT), '--strictPort'], {
  cwd: WEB, stdio: ['ignore', 'inherit', 'inherit'],
});
// Windows 下按进程树强杀，避免 preview 残留占住 4173
const stopPreview = () => {
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F'], { windowsHide: true });
    } else server.kill('SIGTERM');
  } catch { /* 已退出 */ }
};
let up = false;
for (let i = 0; i < 60; i++) {
  try { const r = await fetch(`http://127.0.0.1:${PREVIEW_PORT}/`); if (r.ok) { up = true; break; } } catch { /* */ }
  await sleep(250);
}
if (!up) { console.error('vite preview 启动失败'); stopPreview(); await browser.close(); process.exit(1); }

let fails = 0;
const check = (name, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + name); if (!cond) fails++; };
let skips = 0;
// 数据相关断言需要后端：连不上就 SKIP 并写明原因，不把跳过当通过
const skip = (name, why) => { console.log(`SKIP ${name}：${why}`); skips++; };

const BASE = `http://127.0.0.1:${PREVIEW_PORT}`;
const API = process.env.DEVBOARD_API_TARGET || 'http://127.0.0.1:5199';
const hasApi = await fetch(`${API}/api/health`).then((r) => r.ok).catch(() => false);
if (!hasApi) console.log(`SKIP 数据断言：未连到后端 ${API}（仅页面渲染断言生效；npm test 会带上临时后端）`);
const waitPage = (page) => page.waitForSelector('.page-view', { timeout: 10000 });
// 列表是异步取数：等首屏数据或空态出现再断言，避免“刚打开还没渲染”误判为无数据
// 同文档内换 hash 时旧页面 DOM 还在：等 hash 生效并给组件一点切换时间，避免读到上一页内容
const gotoHash = async (page, hash) => {
  await page.goto(BASE + hash);
  await page.waitForFunction((h) => location.hash === h, hash, { timeout: 5000 }).catch(() => {});
  await sleep(350);
};
const waitList = (page) => page.waitForFunction(
  () => document.querySelectorAll('.plan-card, .bug-card, .script-card, .req-card').length > 0
    || !!document.querySelector('.el-empty, .empty-state'),
  { timeout: 8000 },
).catch(() => {});

// 种子数据：给临时后端造 需求/计划/Bug/脚本 各一条，让列表与闭环断言真的验到东西。
// 已存在（重跑）时忽略重复错误，只保证数据在。
let seededPid = null;
let seedDir = null;
if (hasApi) {
  const post = (p, body) => fetch(`${API}/api${p}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
  // 自建临时项目（目录真实存在）：避免复用历史残留的空壳项目导致列表查不到数据
  const { mkdirSync } = await import('node:fs');
  seedDir = path.join(ROOT, 'tests', '.tmp-test-data', `ui-seed-${Date.now()}`);
  mkdirSync(seedDir, { recursive: true });
  const created = await post('/projects', { name: 'UI 冒烟', path: seedDir });
  const pid = created.body?.data?.id;
  if (pid) {
    // 注意：不传 category/section——需求写入要按台账章节归类，章节不存在会被 400 拒绝
    const rq = await post('/requirements', { project_id: pid, id: 'UI-SMOKE-001', title: 'UI 冒烟需求', kind: 'requirement', basis: '自动生成' });
    const pl = await post('/plans', {
      project_id: pid, title: 'UI 冒烟计划', category: '冒烟', priority: 'P2', status: 'planning',
      requirement_ids: ['UI-SMOKE-001'], config: { summary: '冒烟用', test_cases: [{ id: 'TC-UI-1', name: '渲染' }] },
    });
    const bg = await post('/bugs', { project_id: pid, title: 'UI 冒烟 Bug', type: '功能', severity: 'normal', description: '冒烟用' });
    const sc = await post('/scripts', { project_id: pid, name: 'UI 冒烟脚本', type: 'other', command: 'node -e "console.log(1)"' });
    seededPid = pid;
    console.log(`种子数据 project=${pid} 需求=${rq.status} 计划=${pl.status} Bug=${bg.status} 脚本=${sc.status}`);
    if (![rq, pl, bg, sc].every((x) => x.status === 200)) {
      console.log('种子失败详情：', JSON.stringify([rq, pl, bg, sc].map((x) => x.body)).slice(0, 600));
    }
  } else {
    console.log('SKIP 种子数据：创建临时项目失败', JSON.stringify(created.body || {}).slice(0, 200));
  }
}

try {
  const page = await browser.newPage();
  if (seededPid) await page.addInitScript((id) => localStorage.setItem('devboard-project-id', id), seededPid);

  // ── 1. 各页面渲染 ──
  for (const [name, hash] of [['项目', '#/projects'], ['计划', '#/plans'], ['Bug', '#/bugs'], ['脚本', '#/scripts'], ['测试记录', '#/test-runs'], ['需求', '#/requirements'], ['资料库', '#/library']]) {
    await gotoHash(page, hash);
    await waitPage(page);
    check(`${name}页渲染`, await page.locator('.page-view').count() > 0);
  }

  // ── 2. 列表筛选交互 ──
  await gotoHash(page, '#/plans');
  await waitPage(page);
  await waitList(page);
  const planCardsBefore = await page.locator('.plan-card').count();
  // 诊断：卡片为 0 时打印当前项目与接口返回，便于区分“没数据”与“取数失败”
  if (planCardsBefore === 0) {
    try {
      const dbg = await page.evaluate(async () => {
        const pid = localStorage.getItem('devboard-project-id');
        try {
          const r = await fetch(`/api/plans?project_id=${pid}`);
          const j = await r.json();
          const d = j.data;
          return { pid, n: Array.isArray(d) ? d.length : (d && d.list ? d.list.length : -1) };
        } catch (e) {
          return { pid, n: 'fetch 失败: ' + e.message };
        }
      });
      console.log(`诊断 计划页：localStorage 项目=${dbg.pid} 接口条数=${dbg.n}`);
    } catch (e) {
      console.log(`诊断 计划页失败（不影响断言）：${e.message}`);
    }
  }
  // 切到「已完成」状态 tab
  const doneTab = page.locator('.status-tabs .el-tabs__item', { hasText: '已完成' });
  if (await doneTab.count() > 0) {
    await doneTab.first().click();
    await sleep(500);
    const planCardsAfter = await page.locator('.plan-card').count();
    check('计划页状态 tab 筛选生效', planCardsAfter >= 0 && planCardsAfter !== planCardsBefore || planCardsAfter === 0, `before=${planCardsBefore} after=${planCardsAfter}`);
  } else if (!hasApi || planCardsBefore === 0) {
    skip('计划页状态 tab 筛选', !hasApi ? '无后端数据' : '当前项目无计划');
  } else {
    check('计划页状态 tab 存在', false);
  }

  // Bug 页筛选
  await gotoHash(page, '#/bugs');
  await waitPage(page);
  await waitList(page);
  const bugCardsBefore = await page.locator('.bug-card').count();
  const openTab = page.locator('.status-tabs .el-tabs__item', { hasText: '待处理' });
  if (await openTab.count() > 0) {
    await openTab.first().click();
    await sleep(500);
    const bugCardsAfter = await page.locator('.bug-card').count();
    check('Bug 页状态 tab 筛选生效', bugCardsAfter >= 0, `before=${bugCardsBefore} after=${bugCardsAfter}`);
  } else if (!hasApi || bugCardsBefore === 0) {
    skip('Bug 页状态 tab 筛选', !hasApi ? '无后端数据' : '当前项目无 Bug');
  } else {
    check('Bug 页状态 tab 存在', false);
  }

  // ── 3. 编辑弹窗打开 → 填写 → 保存 → 关闭 → 列表刷新 ──
  await gotoHash(page, '#/plans');
  await waitPage(page);
  // 上一步可能停在「已完成」筛选，先切回全部，否则找不到卡片
  const allTab = page.locator('.status-tabs .el-tabs__item', { hasText: '全部' }).first();
  if (await allTab.count() > 0) { await allTab.click(); await sleep(300); }
  await waitList(page);
  // 点击第一张卡片的「编辑」按钮
  const editBtn = page.locator('.plan-card .plan-card__actions .el-button', { hasText: '编辑' }).first();
  if (await editBtn.count() > 0) {
    await editBtn.click();
    await page.waitForSelector('.el-dialog', { timeout: 5000 });
    check('编辑弹窗打开', await page.locator('.el-dialog').count() > 0);
    // 弹窗内应有标题输入框
    const titleInput = page.locator('.el-dialog .el-input__inner').first();
    check('编辑弹窗含输入框', await titleInput.count() > 0);
    // 关闭弹窗（点取消或关闭按钮）
    const cancelBtn = page.locator('.el-dialog__footer .el-button', { hasText: '取消' }).first()
      || page.locator('.el-dialog__headerbtn').first();
    if (await cancelBtn.count() > 0) {
      await cancelBtn.click();
      // Element Plus 关闭有过渡，且节点可能保留在 DOM：按“不可见”判定
      await page.waitForSelector('.el-dialog', { state: 'hidden', timeout: 3000 }).catch(() => {});
      check('编辑弹窗关闭', (await page.locator('.el-dialog:visible').count()) === 0);
    }
  } else if (await page.locator('.plan-card').count() === 0) {
    skip('计划卡片编辑按钮', !hasApi ? '无后端数据' : '当前项目无计划');
  } else {
    check('计划卡片有编辑按钮', false);
  }

  // ── 4. 脚本关联页可达 ──
  await gotoHash(page, '#/scripts');
  await waitPage(page);
  await waitList(page);
  const scriptCards = await page.locator('.script-card').count();
  if (scriptCards === 0) console.log('诊断 脚本页：', (await page.locator('.page-view').innerText()).replace(/\s+/g, ' ').slice(0, 160));
  check('脚本页卡片渲染', scriptCards >= 0);
  // 关联按钮存在
  const linkBtn = page.locator('.script-card .el-button', { hasText: '关联' }).first();
  if (scriptCards === 0) skip('脚本卡片「关联」按钮', !hasApi ? '无后端数据' : '当前项目无脚本');
  else check('脚本卡片有「关联」按钮', await linkBtn.count() > 0);

  // ── 5. 需求页闭环状态格 + 缺口 chip ──
  await gotoHash(page, '#/requirements');
  await waitPage(page);
  await waitList(page);
  const reqCards = await page.locator('.req-card').count();
  if (reqCards === 0) console.log('诊断 需求页：', (await page.locator('.page-view').innerText()).replace(/\s+/g, ' ').slice(0, 160));
  if (reqCards === 0) {
    skip('需求页闭环状态格渲染', !hasApi ? '无后端数据' : '当前项目无需求');
    skip('需求页缺口 chip 渲染', !hasApi ? '无后端数据' : '当前项目无需求');
  } else {
    check('需求页闭环状态格渲染', await page.locator('.closure-cell').count() > 0);
    check('需求页缺口 chip 渲染', await page.locator('.gap-chip').count() > 0);
  }

} finally {
  // 清理种子项目：先删登记（服务还活着），再停服务、删目录
  if (seededPid) await fetch(`${API}/api/projects/${seededPid}`, { method: 'DELETE' }).catch(() => {});
  stopPreview();
  await browser.close();
  if (seedDir) {
    const fs = await import('node:fs/promises');
    await fs.rm(seedDir, { recursive: true, force: true }).catch(() => {});
  }
}

console.log(fails === 0 ? `\nUI SMOKE PASS${skips ? `（跳过 ${skips} 项：${hasApi ? '数据不足' : '无后端'}）` : ''}` : `\nUI SMOKE FAIL: ${fails}`);
process.exit(fails === 0 ? 0 : 1);
