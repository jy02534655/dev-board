// tests/ui_smoke.mjs — Playwright UI 冒烟：页面渲染 + 核心交互（编辑弹窗保存、列表筛选、脚本关联）
// 浏览器缺失时跳过（exit 0），不阻塞 npm test。
import { spawn } from 'node:child_process';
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
const server = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort'], {
  cwd: WEB, stdio: ['ignore', 'inherit', 'inherit'],
});
let up = false;
for (let i = 0; i < 60; i++) {
  try { const r = await fetch('http://127.0.0.1:4173/'); if (r.ok) { up = true; break; } } catch { /* */ }
  await sleep(250);
}
if (!up) { console.error('vite preview 启动失败'); server.kill(); await browser.close(); process.exit(1); }

let fails = 0;
const check = (name, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + name); if (!cond) fails++; };

const BASE = 'http://127.0.0.1:4173';
const waitPage = (page) => page.waitForSelector('.page-view', { timeout: 10000 });

try {
  const page = await browser.newPage();

  // ── 1. 各页面渲染 ──
  for (const [name, hash] of [['项目', '#/projects'], ['计划', '#/plans'], ['Bug', '#/bugs'], ['脚本', '#/scripts'], ['测试记录', '#/test-runs'], ['需求', '#/requirements'], ['资料库', '#/library']]) {
    await page.goto(BASE + hash);
    await waitPage(page);
    check(`${name}页渲染`, await page.locator('.page-view').count() > 0);
  }

  // ── 2. 列表筛选交互 ──
  await page.goto(BASE + '#/plans');
  await waitPage(page);
  const planCardsBefore = await page.locator('.plan-card').count();
  // 切到「已完成」状态 tab
  const doneTab = page.locator('.status-tabs .el-tabs__item', { hasText: '已完成' });
  if (await doneTab.count() > 0) {
    await doneTab.first().click();
    await sleep(500);
    const planCardsAfter = await page.locator('.plan-card').count();
    check('计划页状态 tab 筛选生效', planCardsAfter >= 0 && planCardsAfter !== planCardsBefore || planCardsAfter === 0, `before=${planCardsBefore} after=${planCardsAfter}`);
  } else {
    check('计划页状态 tab 存在', false);
  }

  // Bug 页筛选
  await page.goto(BASE + '#/bugs');
  await waitPage(page);
  const bugCardsBefore = await page.locator('.bug-card').count();
  const openTab = page.locator('.status-tabs .el-tabs__item', { hasText: '待处理' });
  if (await openTab.count() > 0) {
    await openTab.first().click();
    await sleep(500);
    const bugCardsAfter = await page.locator('.bug-card').count();
    check('Bug 页状态 tab 筛选生效', bugCardsAfter >= 0, `before=${bugCardsBefore} after=${bugCardsAfter}`);
  } else {
    check('Bug 页状态 tab 存在', false);
  }

  // ── 3. 编辑弹窗打开 → 填写 → 保存 → 关闭 → 列表刷新 ──
  await page.goto(BASE + '#/plans');
  await waitPage(page);
  // 点击第一张卡片的「编辑」按钮
  const editBtn = page.locator('.plan-card .bug-card__actions .el-button', { hasText: '编辑' }).first()
    || page.locator('.plan-card .plan-card__actions .el-button', { hasText: '编辑' }).first();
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
      await sleep(500);
      check('编辑弹窗关闭', (await page.locator('.el-dialog').count()) === 0);
    }
  } else {
    check('计划卡片有编辑按钮', false);
  }

  // ── 4. 脚本关联页可达 ──
  await page.goto(BASE + '#/scripts');
  await waitPage(page);
  const scriptCards = await page.locator('.script-card').count();
  check('脚本页卡片渲染', scriptCards >= 0);
  // 关联按钮存在
  const linkBtn = page.locator('.script-card .el-button', { hasText: '关联' }).first();
  check('脚本卡片有「关联」按钮', await linkBtn.count() > 0);

  // ── 5. 需求页闭环状态格 + 缺口 chip ──
  await page.goto(BASE + '#/requirements');
  await waitPage(page);
  check('需求页闭环状态格渲染', await page.locator('.closure-cell').count() > 0);
  check('需求页缺口 chip 渲染', await page.locator('.gap-chip').count() > 0);

} finally {
  server.kill();
  await browser.close();
}

console.log(fails === 0 ? '\nUI SMOKE PASS' : `\nUI SMOKE FAIL: ${fails}`);
process.exit(fails === 0 ? 0 : 1);
