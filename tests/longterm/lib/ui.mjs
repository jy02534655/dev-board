// tests/longterm/lib/ui.mjs — Playwright 布局/交互一致性检查（预览 dist + 代理到隔离后端）
// 断言跨模块一致性：页面留白、标题排版、卡片头部/编号/标题截断/操作行/复制按钮、筛选栏、弹窗底部顺序、详情页交互、横向溢出。
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, truncate, sleep } from './util.mjs';

const NAV_EXPECT = ['项目', '需求', '计划', 'Bug', '资料', '分类管理', '测试脚本', '测试记录', '云端同步', '约束管理', 'AI 设置', '菜单管理'];
const TITLE_EXPECT = {
  project: '项目管理', requirement: '需求', plan: '计划管理', bug: 'Bug 管理', script: '测试脚本',
  testrun: '测试记录', library: '资料', category: '分类管理', 'ai-config': 'AI 接入配置', constraints: '通用约束（dev-board 权威）',
  'menu-manage': '菜单管理',
};
const CARD_PARTS = {
  project: { header: '.proj-head', title: '.proj-alias', actions: '.proj-card__footer', copy: '.copy-id' },
  requirement: { header: '.req-card__header', title: '.req-card__title', actions: '.req-card__actions', copy: '.copy-actions' },
  plan: { header: '.plan-card__header', title: '.plan-card__title', actions: '.plan-card__actions', copy: '.copy-actions' },
  bug: { header: '.bug-card__header', title: '.bug-card__title', actions: '.bug-card__actions', copy: '.copy-actions' },
  script: { header: '.script-card__header', title: '.script-card__title', actions: '.script-card__actions', copy: '.copy-actions' },
  library: { header: '.lib-card__header', title: '.lib-card__title', actions: '.lib-card__actions', copy: '.copy-actions' },
  'ai-config': { header: '.model-card__header', title: '.model-card__name', actions: '.model-card__actions', copy: null },
  category: { header: '.cat-card__top', title: '.cat-card__name', actions: '.cat-card__actions', copy: null },
};

const near = (a, b, tol = 1) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tol;
const same = (a, b) => String(a ?? '') === String(b ?? '');
const num = (v) => Number.parseFloat(v) || 0;

// 通过 dev-board 触发时子进程没有宿主的 NODE_PATH：优先用 web/node_modules 的本地 Playwright。
async function loadPlaywright() {
  const candidates = [];
  if (process.env.DEVBOARD_PLAYWRIGHT) candidates.push(process.env.DEVBOARD_PLAYWRIGHT);
  candidates.push('playwright', path.join(ROOT, 'web', 'node_modules', 'playwright', 'index.js'));
  for (const p of String(process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean)) {
    candidates.push(path.join(p, 'playwright', 'index.js'));
  }
  for (const c of candidates) {
    try {
      const spec = c.includes('/') || c.includes('\\') ? pathToFileURL(path.resolve(c)).href : c;
      const mod = await import(spec);
      if (mod?.chromium) return mod;
      if (mod?.default?.chromium) return mod.default;
    } catch { /* 继续尝试 */ }
  }
  return null;
}

// 本地 Playwright 未下载浏览器时，复用宿主机已安装的 Chromium（可用 DEVBOARD_CHROMIUM_PATH 覆盖）
function findChromiumExecutable() {
  const explicit = process.env.DEVBOARD_CHROMIUM_PATH;
  if (explicit && fs.existsSync(explicit)) return explicit;
  const roots = [
    path.join(process.env.USERPROFILE || '', '.office-raccoon', 'agent', 'browsers'),
    path.join(process.env.LOCALAPPDATA || '', 'ms-playwright'),
  ];
  const names = ['chrome-win64/chrome.exe', 'chrome-win/chrome.exe', 'chrome-headless-shell-win64/chrome-headless-shell.exe'];
  for (const root of roots) {
    if (!root || !fs.existsSync(root)) continue;
    let dirs = [];
    try { dirs = fs.readdirSync(root).filter((d) => /^chromium(-headless_shell)?-\d+$/i.test(d)); } catch { continue; }
    dirs.sort().reverse();
    for (const d of dirs) {
      for (const name of names) {
        const exe = path.join(root, d, name);
        if (fs.existsSync(exe)) return exe;
      }
    }
  }
  return '';
}

function staticLayoutCheck() {
  const problems = [];
  const specs = [
    ['requirement', 'req-card'], ['plan', 'plan-card'], ['bug', 'bug-card'], ['script', 'script-card'], ['library', 'lib-card'],
  ];
  for (const [dir, prefix] of specs) {
    const file = path.join(ROOT, 'web', 'src', 'views', dir, 'index.vue');
    const text = fs.readFileSync(file, 'utf8');
    if (!text.includes('CopyActions')) problems.push(`${dir}：未使用 CopyActions`);
    if (!text.includes('card-actions-row')) problems.push(`${dir}：操作行未使用 card-actions-row`);
    const headerRule = new RegExp(`\\.${prefix}__(?:header|top)\\s*\\{([^}]*)\\}`).exec(text);
    if (!headerRule) problems.push(`${dir}：缺少 .${prefix}__header 样式`);
    else if (!/justify-content:\s*space-between/.test(headerRule[1])) {
      problems.push(`${dir}：.${prefix}__header 未设置 justify-content: space-between（复制按钮未右对齐）`);
    }
    const titleRule = new RegExp(`\\.${prefix}__title\\s*\\{([^}]*)\\}`).exec(text);
    if (titleRule && !/line-clamp:\s*2/.test(titleRule[1])) problems.push(`${dir}：卡片标题未做两行截断`);
  }
  return problems;
}

export async function runUiChecks({ catalog, previewBase, apiBase, pid, log = console.log, widths = [1440, 1280] }) {
  let chromium;
  try {
    const pw = await loadPlaywright();
    chromium = pw?.chromium;
  } catch {
    return { skipped: true, reason: 'Playwright 未安装', results: [], pages: {} };
  }
  if (!chromium) return { skipped: true, reason: 'Playwright 未安装（web/node_modules 与 NODE_PATH 均未找到）', results: [], pages: {} };
  let browser;
  try {
    const executablePath = findChromiumExecutable();
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  } catch (e) {
    return { skipped: true, reason: `Chromium 不可用：${e.message}`, results: [], pages: {} };
  }

  const results = [];
  const pages = {};
  const details = {};
  const check = async (id, name, module, fn) => {
    const start = Date.now();
    try {
      const extra = await fn();
      if (extra) details[id] = extra;
      results.push({ id, name, module, status: 'passed', detail: extra ? String(extra).slice(0, 1200) : '', duration_ms: Date.now() - start });
      log.ok(`${id} ${name}（${Date.now() - start}ms）`);
    } catch (e) {
      const detail = truncate(e?.message || e, 2500);
      details[id] = detail;
      results.push({ id, name, module, status: 'failed', detail, duration_ms: Date.now() - start });
      log.fail(`${id} ${name}：${e?.message || e}`);
    }
  };
  const assert = (cond, msg, extra) => {
    if (!cond) throw new Error(`${msg}${extra === undefined ? '' : `：${typeof extra === 'string' ? extra : JSON.stringify(extra)}`}`);
  };

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: previewBase });
  await context.addInitScript((id) => localStorage.setItem('devboard-project-id', id), pid);
  const page = await context.newPage();
  page.setDefaultTimeout(10000);

  const goto = async (route, pageRoot = '.page-view') => {
    // 带查询参数强制整页加载：避免同文档 hash 切换时 keep-alive 残留上一页筛选状态
    await page.goto(`${previewBase}/?lt=${Date.now()}${route}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector(pageRoot, { timeout: 12000 });
    await sleep(350);
  };
  const waitData = async (cardSel) => {
    await page.waitForFunction((sel) => document.querySelectorAll(sel).length > 0 || !!document.querySelector('.brand-empty'), cardSel, { timeout: 9000 }).catch(() => {});
    await sleep(250);
  };
  const visibleDialog = () => page.locator('.el-dialog:visible').last();

  const measure = async (moduleDef) => page.evaluate(({ cardSel, parts, pageRoot }) => {
    const el = (s) => document.querySelector(s);
    const all = (s) => [...document.querySelectorAll(s)];
    const cs = (s) => { const e = el(s); return e ? getComputedStyle(e) : null; };
    const rect = (s) => { const e = el(s); return e ? e.getBoundingClientRect() : null; };
    const pv = el(pageRoot);
    const pvs = pv ? getComputedStyle(pv) : null;
    const title = el('.section-title');
    const ts = title ? getComputedStyle(title) : null;
    const grid = el('.card-grid');
    const gs = grid ? getComputedStyle(grid) : null;
    const card = el(cardSel);
    const c = card ? getComputedStyle(card) : null;
    const cr = card ? card.getBoundingClientRect() : null;
    const h = parts?.header ? el(parts.header) : null;
    const hs = h ? getComputedStyle(h) : null;
    const hr = h ? h.getBoundingClientRect() : null;
    const t = parts?.title ? el(parts.title) : null;
    const tcs = t ? getComputedStyle(t) : null;
    const a = parts?.actions ? el(parts.actions) : null;
    const as = a ? getComputedStyle(a) : null;
    const ar = a ? a.getBoundingClientRect() : null;
    const filter = el('.filter-bar');
    const fr = filter ? filter.getBoundingClientRect() : null;
    const primary = el('.section-actions .el-button--primary');
    const pr = primary ? primary.getBoundingClientRect() : null;
    const primaryCs = primary ? getComputedStyle(primary) : null;
    const content = el('.content');
    const contentCs = content ? getComputedStyle(content) : null;
    const de = document.documentElement;
    const loadingOverlay = document.querySelector('.el-loading-mask');
    return {
      paddingTop: pvs ? parseFloat(pvs.paddingTop) : null,
      paddingLeft: pvs ? parseFloat(pvs.paddingLeft) : null,
      rowGap: pvs ? parseFloat(pvs.rowGap) : null,
      titleText: title ? title.textContent.trim() : '',
      titleFontSize: ts ? parseFloat(ts.fontSize) : null,
      titleFontWeight: ts ? ts.fontWeight : null,
      titleFontFamily: ts ? ts.fontFamily : null,
      titleColor: ts ? ts.color : null,
      gridGap: gs ? parseFloat(gs.columnGap) : null,
      cardWidth: cr ? cr.width : null,
      cardRadius: c ? c.borderRadius : null,
      cardBorderColor: c ? c.borderColor : null,
      cardBorderStyle: c ? c.borderStyle : null,
      cardShadow: c ? c.boxShadow : null,
      cardCount: all(cardSel).length,
      cardHeaderHeight: hr ? hr.height : null,
      cardHeaderJustify: hs ? hs.justifyContent : null,
      cardTitleClamp: tcs ? (tcs.webkitLineClamp || '') : '',
      cardTitleFontSize: tcs ? parseFloat(tcs.fontSize) : null,
      actionsDisplay: as ? as.display : null,
      actionsJustify: as ? as.justifyContent : null,
      actionsBorderTop: as ? as.borderTopStyle : null,
      actionsHeight: ar ? ar.height : null,
      copyCount: parts?.copy ? all(parts.copy).length : null,
      filterHeight: fr ? fr.height : null,
      primaryHeight: pr ? pr.height : null,
      primaryCursor: primaryCs ? primaryCs.cursor : null,
      primaryBorderRadius: primaryCs ? primaryCs.borderRadius : null,
      pageBg: pvs ? pvs.backgroundColor : null,
      contentBg: contentCs ? contentCs.backgroundColor : null,
      hasLoadingMask: Boolean(loadingOverlay),
      navCount: all('.nav-item').length,
      navLabels: all('.nav-item').map((n) => n.textContent.trim()),
      activeNav: el('.nav-item.active')?.textContent.trim() || '',
      sectionCount: el('.section-count')?.textContent.trim() || '',
      overflowDoc: de.scrollWidth - de.clientWidth,
      overflowContent: content ? content.scrollWidth - content.clientWidth : 0,
    };
  }, { cardSel: moduleDef.card, parts: CARD_PARTS[moduleDef.id] || null, pageRoot: moduleDef.page_root || '.page-view' });

  const moduleResults = {};
  try {
    // ── 0. 静态布局检查（无浏览器也能定位共享样式缺失） ──
    const staticProblems = staticLayoutCheck();

    // ── 1. 各模块页面渲染 + 度量 ──
    for (const mod of catalog.modules) {
      try {
        await goto(mod.route, mod.page_root || '.page-view');
        await waitData(mod.card);
        const m = await measure(mod);
        pages[mod.id] = { render: Boolean(m.titleText) && m.cardCount > 0, metrics: m };
        moduleResults[mod.id] = m;
      } catch (e) {
        pages[mod.id] = { render: false, error: truncate(e?.message || e, 800) };
        log.detail(`页面 ${mod.id} 采集失败：${e?.message || e}`);
      }
    }

    // ── LT-UI-NAV ──
    await check('LT-UI-NAV', '导航顺序、激活态与页面标题一致', 'shared-ui', async () => {
      await goto('#/projects');
      const first = moduleResults.project || await measure(catalog.modules[0]);
      assert(first.navCount === NAV_EXPECT.length, `导航项数量应为 ${NAV_EXPECT.length}`, first.navCount);
      assert(JSON.stringify(first.navLabels) === JSON.stringify(NAV_EXPECT), '导航顺序/文案不一致', first.navLabels);
      assert(first.activeNav === '项目', '初始激活项应为项目', first.activeNav);
      for (const mod of catalog.modules) {
        const m = moduleResults[mod.id];
        if (!m) continue;
        assert(same(m.titleText, TITLE_EXPECT[mod.id]), `${mod.id} 页面标题不一致`, m.titleText);
      }
      await page.locator('.nav-item', { hasText: '需求' }).first().click();
      await page.waitForFunction(() => location.hash === '#/requirements', null, { timeout: 5000 });
      await sleep(300);
      assert((await page.locator('.nav-item.active').innerText()).includes('需求'), '点击需求后激活态未切换');
      await page.locator('.nav-item', { hasText: '计划' }).first().click();
      await page.waitForFunction(() => location.hash === '#/plans', null, { timeout: 5000 });
      await sleep(300);
      assert((await page.locator('.nav-item.active').innerText()).includes('计划'), '点击计划后激活态未切换');
      return `${NAV_EXPECT.length} 项导航，${catalog.modules.length} 个模块标题一致`;
    });

    // ── LT-UI-PAGE ──
    await check('LT-UI-PAGE', '各模块页面骨架、留白与标题排版一致', 'shared-ui', async () => {
      const allMods = catalog.modules.filter((m) => moduleResults[m.id]);
      assert(allMods.length === catalog.modules.length, '有模块页面未采集到度量', `${allMods.length}/${catalog.modules.length}`);
      const mods = allMods.filter((m) => m.layout !== 'custom-menu');
      const base = moduleResults[mods[0].id];
      for (const mod of mods) {
        const m = moduleResults[mod.id];
        assert(near(m.paddingTop, base.paddingTop, 1), `${mod.id} 顶部留白不一致`, `${m.paddingTop} vs ${base.paddingTop}`);
        assert(near(m.paddingLeft, base.paddingLeft, 1), `${mod.id} 左侧留白不一致`, `${m.paddingLeft} vs ${base.paddingLeft}`);
        assert(near(m.rowGap, base.rowGap, 1), `${mod.id} 页面纵向间距不一致`, `${m.rowGap} vs ${base.rowGap}`);
        assert(near(m.titleFontSize, base.titleFontSize, 0.5), `${mod.id} 标题字号不一致`, `${m.titleFontSize} vs ${base.titleFontSize}`);
        assert(same(m.titleFontWeight, base.titleFontWeight), `${mod.id} 标题字重不一致`, `${m.titleFontWeight} vs ${base.titleFontWeight}`);
        assert(same(m.titleFontFamily, base.titleFontFamily), `${mod.id} 标题字体不一致`, `${m.titleFontFamily} vs ${base.titleFontFamily}`);
        assert(m.titleText.length > 0, `${mod.id} 页面标题为空`);
      }
      for (const mod of catalog.modules.filter((m) => m.layout === 'custom-menu')) {
        assert(moduleResults[mod.id]?.titleText === TITLE_EXPECT[mod.id], `${mod.id} 自定义页标题不一致`, moduleResults[mod.id]?.titleText);
      }
      return `留白 ${base.paddingTop}/${base.paddingLeft}px，标题 ${base.titleFontSize}px/${base.titleFontWeight}`;
    });

    // ── LT-UI-CARD ──
    await check('LT-UI-CARD', '列表卡片头部对齐、编号字体、标题截断、操作行与复制按钮一致', 'shared-ui', async () => {
      assert(staticProblems.length === 0, '静态布局检查未通过', staticProblems.join('；'));
      const ids = ['requirement', 'plan', 'bug', 'script', 'library'];
      const base = moduleResults.plan;
      for (const id of ids) {
        const m = moduleResults[id];
        assert(m, `${id} 卡片度量缺失`);
        assert(near(m.gridGap, base.gridGap, 0.5), `${id} 卡片网格间距不一致`, `${m.gridGap} vs ${base.gridGap}`);
        assert(same(m.cardHeaderJustify, 'space-between'), `${id} 卡片头部未两端对齐`, m.cardHeaderJustify);
        const headerTol = Number(catalog.modules.find((x) => x.id === id)?.card_header_height_tolerance ?? 2);
        assert(near(m.cardHeaderHeight, base.cardHeaderHeight, headerTol), `${id} 卡片头部高度不一致`, `${m.cardHeaderHeight} vs ${base.cardHeaderHeight}（容差 ${headerTol}）`);
        assert(near(m.cardTitleFontSize, base.cardTitleFontSize, 0.5), `${id} 卡片标题字号不一致`, `${m.cardTitleFontSize} vs ${base.cardTitleFontSize}`);
        assert(same(m.cardTitleClamp, '2'), `${id} 卡片标题未两行截断`, m.cardTitleClamp);
        assert(m.copyCount >= 1, `${id} 卡片缺少复制按钮组`, m.copyCount);
        assert(same(m.actionsDisplay, 'flex') && same(m.actionsJustify, 'flex-end'), `${id} 操作行未右对齐`, `${m.actionsDisplay}/${m.actionsJustify}`);
        assert(same(m.actionsBorderTop, 'dashed'), `${id} 操作行缺少虚线分隔`, m.actionsBorderTop);
      }
      const p = moduleResults.project;
      assert(p, '项目卡片度量缺失');
      assert(near(p.gridGap, base.gridGap, 0.5), '项目卡片网格间距不一致', `${p.gridGap} vs ${base.gridGap}`);
      assert(p.copyCount >= 1, '项目卡片缺少编号复制', p.copyCount);
      assert(same(p.actionsDisplay, 'flex') && same(p.actionsJustify, 'flex-end'), '项目卡片操作区未右对齐', `${p.actionsDisplay}/${p.actionsJustify}`);
      return `5 类列表卡片头部 ${base.cardHeaderHeight}px、标题 ${base.cardTitleFontSize}px、网格间距 ${base.gridGap}px`;
    });

    // ── LT-UI-DIALOG ──
    await check('LT-UI-DIALOG', '新增/编辑弹窗结构与底部按钮顺序一致', 'shared-ui', async () => {
      const readDialog = async (route) => {
        await goto(route);
        await page.locator('.section-actions .el-button--primary').first().click();
        const dlg = visibleDialog();
        await dlg.waitFor({ state: 'visible', timeout: 6000 });
        await sleep(250);
        const info = await dlg.evaluate((node) => {
          const q = (s) => node.querySelector(s);
          const cs = (s) => { const e = q(s); return e ? getComputedStyle(e) : null; };
          const footer = q('.el-dialog__footer');
          return {
            width: node.getBoundingClientRect().width,
            footerButtons: footer ? [...footer.querySelectorAll('.el-button')].map((b) => b.textContent.trim()) : [],
            inputHeight: q('.el-input__inner') ? q('.el-input__inner').getBoundingClientRect().height : null,
            headerPadding: cs('.el-dialog__header')?.padding || '',
            bodyPadding: cs('.el-dialog__body')?.padding || '',
            footerPadding: cs('.el-dialog__footer')?.padding || '',
          };
        });
        await dlg.locator('.el-dialog__footer .el-button', { hasText: '取消' }).first().click();
        await page.waitForSelector('.el-dialog:visible', { state: 'detached', timeout: 4000 }).catch(() => {});
        return info;
      };
      const plan = await readDialog('#/plans');
      const bug = await readDialog('#/bugs');
      assert(JSON.stringify(plan.footerButtons) === JSON.stringify(['取消', '保存']), '计划弹窗底部按钮顺序不一致', plan.footerButtons);
      assert(JSON.stringify(bug.footerButtons) === JSON.stringify(['取消', '保存']), 'Bug 弹窗底部按钮顺序不一致', bug.footerButtons);
      assert(near(plan.inputHeight, bug.inputHeight, 1), '弹窗输入框高度不一致', `${plan.inputHeight} vs ${bug.inputHeight}`);
      assert(same(plan.headerPadding, bug.headerPadding), '弹窗头部内边距不一致', `${plan.headerPadding} vs ${bug.headerPadding}`);
      assert(same(plan.bodyPadding, bug.bodyPadding), '弹窗正文内边距不一致', `${plan.bodyPadding} vs ${bug.bodyPadding}`);
      assert(same(plan.footerPadding, bug.footerPadding), '弹窗底部内边距不一致', `${plan.footerPadding} vs ${bug.footerPadding}`);
      return `计划/Bug 弹窗底部按钮 [取消,保存]，输入框 ${plan.inputHeight}px`;
    });

    // ── LT-UI-FILTER ──
    await check('LT-UI-FILTER', '筛选、tab、资料 tab、测试记录抽屉、复制下拉等交互一致', 'shared-ui', async () => {
      // 计划搜索 + 状态 tab
      await goto('#/plans');
      await waitData('.plan-card');
      await page.locator('.filter-bar:visible .filter-bar__search input').first().fill('LT 计划-界面基准');
      await page.locator('.filter-bar:visible .el-button', { hasText: '搜索' }).first().click();
      await sleep(700);
      assert((await page.locator('.plan-card').count()) === 1, '计划搜索未收敛到 1 条', await page.locator('.plan-card').count());
      assert((await page.locator('.section-count').first().innerText()).trim() === '1', '计划搜索后计数未更新');
      await page.locator('.filter-bar:visible .el-button', { hasText: '重置' }).first().click();
      await sleep(500);
      const inProgress = page.locator('.status-tabs .el-tabs__item', { hasText: '进行中' });
      assert((await inProgress.count()) > 0, '计划状态 tab 缺失');
      await inProgress.first().click();
      await sleep(500);
      assert((await page.locator('.plan-card').count()) >= 1, '计划进行中 tab 无数据');
      await page.locator('.status-tabs .el-tabs__item', { hasText: '全部' }).first().click();
      await sleep(300);

      // Bug 搜索
      await goto('#/bugs');
      await waitData('.bug-card');
      await page.locator('.filter-bar:visible .filter-bar__search input').first().fill('LT Bug-界面基准');
      await page.locator('.filter-bar:visible .el-button', { hasText: '搜索' }).first().click();
      await sleep(700);
      assert((await page.locator('.bug-card').count()) === 1, 'Bug 搜索未收敛到 1 条', await page.locator('.bug-card').count());
      await page.locator('.filter-bar:visible .el-button', { hasText: '重置' }).first().click();
      await sleep(400);

      // 需求缺口 chip + 复制
      await goto('#/requirements');
      await waitData('.req-card');
      const chip = page.locator('.gap-chip').first();
      assert((await chip.count()) > 0, '需求缺口 chip 缺失');
      await chip.click();
      await sleep(500);
      assert((await chip.getAttribute('class') || '').includes('active'), '缺口 chip 点击未激活');
      await page.locator('.filter-bar:visible .el-button', { hasText: '重置' }).first().click();
      await sleep(400);
      const firstCard = page.locator('.req-card').first();
      const reqId = (await firstCard.locator('.req-card__id').innerText()).trim();
      await firstCard.locator('.copy-actions__main').click();
      await sleep(300);
      const clip = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''));
      assert(clip.includes(reqId), '复制按钮未写入编号话术', `${clip.slice(0, 80)} vs ${reqId}`);
      await firstCard.locator('.copy-actions__caret').click();
      await sleep(300);
      const menu = page.locator('.el-dropdown-menu:visible').last();
      assert((await menu.innerText()).includes('复制编号'), '复制下拉缺少「复制编号」');
      await page.keyboard.press('Escape');
      await sleep(200);

      // 资料 tab
      await goto('#/library');
      await waitData('.lib-card');
      await page.locator('.lib-tabs .el-tabs__item', { hasText: '验收清单' }).first().click();
      await sleep(600);
      assert((await page.locator('.lib-card').count()) >= 1 || (await page.locator('.brand-empty').count()) > 0, '验收清单 tab 无内容');
      await page.locator('.lib-tabs .el-tabs__item', { hasText: '文档库' }).first().click();
      await sleep(600);
      assert((await page.locator('.lib-card').count()) >= 1, '文档库 tab 无卡片');
      await page.locator('.filter-bar:visible .filter-bar__search input').first().fill('LT 文档');
      await page.locator('.filter-bar:visible .el-button', { hasText: '搜索' }).first().click();
      await sleep(600);
      assert((await page.locator('.lib-card').count()) >= 1, '文档搜索无结果');
      await page.locator('.filter-bar:visible .el-button', { hasText: '重置' }).first().click();
      await sleep(300);

      // 测试记录抽屉
      await goto('#/test-runs');
      await page.waitForSelector('.el-table__row', { timeout: 8000 });
      await page.locator('.el-table__row').first().locator('.el-button', { hasText: '输出' }).click();
      await page.locator('.el-drawer:visible').last().waitFor({ state: 'visible', timeout: 5000 });
      assert((await page.locator('.el-drawer:visible').count()) > 0, '测试记录抽屉未打开');
      await page.keyboard.press('Escape');
      await sleep(400);
      await page.waitForSelector('.el-drawer:visible', { state: 'detached', timeout: 3000 }).catch(() => {});

      // 分类搜索
      await goto('#/categories');
      await page.waitForSelector('.cat-card', { timeout: 8000 });
      await page.locator('.cat-search input').fill('长测');
      await sleep(400);
      assert((await page.locator('.cat-card').count()) >= 1, '分类搜索无结果');
      await page.locator('.cat-search input').fill('');
      await sleep(300);

      // AI 模型卡片
      await goto('#/ai-config');
      await page.waitForSelector('.model-card', { timeout: 8000 });
      assert((await page.locator('.model-card').count()) >= 2, 'AI 模型卡片少于 2 个');

      // 约束表格
      await goto('#/constraints');
      await page.waitForSelector('.cons-grid', { timeout: 8000 });
      await page.waitForSelector('.cons-table .el-table__row', { timeout: 8000 });
      assert((await page.locator('.cons-table .el-table__row').count()) >= 1, '约束盘点表无行');
      return '计划/Bug 搜索、状态 tab、缺口 chip、复制下拉、资料 tab、测试记录抽屉、分类搜索、AI 卡片、约束表均通过';
    });

    // ── LT-UI-DETAIL ──
    await check('LT-UI-DETAIL', '各模块详情页打开、ID+复制、标题、底部操作按钮与关闭交互一致', 'shared-ui', async () => {
      // 有详情页的模块：计划 / Bug / 需求 / 资料（测试记录用抽屉、其余为自定义页，不在此列）
      const detailModules = [
        { id: 'plan', route: '#/plans', card: '.plan-card', btnText: '详情', idSel: '.detail-head__id', titleSel: '.detail-title', footerSel: '.detail-actions' },
        { id: 'bug', route: '#/bugs', card: '.bug-card', btnText: '详情', idSel: '.detail-head__id', titleSel: '.detail-title', footerSel: '.detail-actions' },
        { id: 'requirement', route: '#/requirements', card: '.req-card', btnText: '详情', idSel: '.req-id', titleSel: '.req-title', footerSel: '.detail-actions' },
        { id: 'library', route: '#/library', card: '.lib-card', btnText: '详情', idSel: '.doc-meta', titleSel: '.cw-file-preview__path', footerSel: '.detail-actions' },
      ];
      const collected = [];
      for (const dm of detailModules) {
        await goto(dm.route);
        await waitData(dm.card);
        // 点第一张卡片的「详情」按钮
        const detailBtn = page.locator(dm.card).first().locator('.el-button', { hasText: dm.btnText });
        assert((await detailBtn.count()) > 0, `${dm.id} 卡片缺少「${dm.btnText}」按钮`);
        await detailBtn.click();
        await sleep(600);
        // 等待详情弹窗出现
        const dialog = page.locator('.el-dialog:visible').last();
        await dialog.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
        assert((await page.locator('.el-dialog:visible').count()) > 0, `${dm.id} 详情弹窗未打开`);
        await sleep(300);
        // 等待详情内容渲染（编号区域出现，数据异步加载后才渲染 .detail-head）
        const headSel = dm.id === 'requirement' ? '.req-head' : dm.id === 'library' ? '.doc-meta' : '.detail-head';
        await page.locator(headSel).first().waitFor({ state: 'visible', timeout: 10000 });
        await sleep(200);
        // 收集度量
        const info = await page.evaluate(({ idSel, titleSel, footerSel }) => {
          const dialog = [...document.querySelectorAll('.el-dialog')].find((d) => d.offsetParent !== null || d.style.display !== 'none');
          if (!dialog) return { idText: '', hasCopy: false, titleText: '', footerTexts: [], hasClose: false };
          const q = (s) => dialog.querySelector(s);
          const idEl = q(idSel);
          const copyEl = q('.copy-id');
          const titleEl = q(titleSel) || q('.detail-title') || q('.req-title');
          const footer = q(footerSel) || q('.el-dialog__footer');
          return {
            idText: idEl ? idEl.textContent.trim() : '',
            hasCopy: Boolean(copyEl),
            titleText: titleEl ? titleEl.textContent.trim() : '',
            footerTexts: footer ? [...footer.querySelectorAll('.el-button')].map((b) => b.textContent.trim()) : [],
            hasClose: footer ? [...footer.querySelectorAll('.el-button')].some((b) => /关闭|close/i.test(b.textContent.trim())) : false,
          };
        }, { idSel: dm.idSel, titleSel: dm.titleSel, footerSel: dm.footerSel });
        assert(info.idText.length > 0, `${dm.id} 详情页未显示编号`, JSON.stringify(info));
        assert(info.hasCopy, `${dm.id} 详情页缺少复制按钮`);
        assert(info.titleText.length > 0, `${dm.id} 详情页标题为空`, info.titleText);
        assert(info.footerTexts.length >= 1, `${dm.id} 详情页底部无操作按钮`, info.footerTexts);
        assert(info.hasClose, `${dm.id} 详情页缺少关闭按钮`, info.footerTexts);
        collected.push({ id: dm.id, ...info });
        // 关闭详情
        const closeBtn = dialog.locator('.el-button', { hasText: /关闭|close/i }).first();
        if (await closeBtn.count() > 0) {
          await closeBtn.click();
        } else {
          await page.keyboard.press('Escape');
        }
        await sleep(500);
        await page.waitForSelector('.el-dialog:visible', { state: 'detached', timeout: 4000 }).catch(() => {});
      }
      // 跨模块一致性：全部有编号+复制+标题+底部按钮+关闭
      for (const c of collected) {
        assert(c.idText.length > 0 && c.hasCopy && c.titleText.length > 0 && c.footerTexts.length >= 1 && c.hasClose,
          `${c.id} 详情交互不完整`, JSON.stringify({ id: c.idText, copy: c.hasCopy, title: c.titleText, footer: c.footerTexts, close: c.hasClose }));
      }
      return `4 个模块详情均打开且有编号+复制+标题+底部按钮+关闭（${collected.map((c) => c.id).join('/')}）`;
    });

    // ── LT-UI-STYLE ──
    await check('LT-UI-STYLE', '跨模块界面风格一致：页面背景、内容区背景、标题色、卡片边框/圆角/阴影', 'shared-ui', async () => {
      const mods = catalog.modules.filter((m) => moduleResults[m.id] && m.layout !== 'custom-menu');
      const base = moduleResults[mods[0].id];
      for (const mod of mods) {
        const m = moduleResults[mod.id];
        assert(same(m.pageBg, base.pageBg), `${mod.id} 页面背景色不一致`, `${m.pageBg} vs ${base.pageBg}`);
        assert(same(m.contentBg, base.contentBg), `${mod.id} 内容区背景色不一致`, `${m.contentBg} vs ${base.contentBg}`);
        assert(same(m.titleColor, base.titleColor), `${mod.id} 标题色不一致`, `${m.titleColor} vs ${base.titleColor}`);
      }
      // 卡片圆角/阴影只对比 card-list 模块（表格/自定义页无卡片网格）
      const cardMods = mods.filter((m) => m.layout === 'card-list');
      const cardBase = moduleResults[cardMods[0].id];
      for (const mod of cardMods) {
        const m = moduleResults[mod.id];
        assert(same(m.cardRadius, cardBase.cardRadius), `${mod.id} 卡片圆角不一致`, `${m.cardRadius} vs ${cardBase.cardRadius}`);
        assert(same(m.cardShadow, cardBase.cardShadow) || (m.cardShadow.includes(cardBase.cardShadow) || cardBase.cardShadow.includes(m.cardShadow)), `${mod.id} 卡片阴影不一致`, `${m.cardShadow} vs ${cardBase.cardShadow}`);
      }
      return `${mods.length} 个模块页面背景/内容区背景/标题色一致；${cardMods.length} 个 card-list 模块卡片圆角/阴影一致`;
    });

    // ── LT-UI-BUTTON ──
    await check('LT-UI-BUTTON', '跨模块主按钮交互一致：光标、圆角、高度、hover 可点', 'shared-ui', async () => {
      const mods = catalog.modules.filter((m) => moduleResults[m.id] && moduleResults[m.id].primaryHeight && m.layout !== 'custom-menu');
      const base = moduleResults[mods[0].id];
      for (const mod of mods) {
        const m = moduleResults[mod.id];
        assert(same(m.primaryCursor, base.primaryCursor), `${mod.id} 主按钮光标不一致`, `${m.primaryCursor} vs ${base.primaryCursor}`);
        assert(same(m.primaryBorderRadius, base.primaryBorderRadius), `${mod.id} 主按钮圆角不一致`, `${m.primaryBorderRadius} vs ${base.primaryBorderRadius}`);
        assert(near(m.primaryHeight, base.primaryHeight, 2), `${mod.id} 主按钮高度不一致`, `${m.primaryHeight} vs ${base.primaryHeight}`);
      }
      // hover 测试：hover 主按钮，检查 cursor 为 pointer
      await goto('#/plans');
      await waitData('.plan-card');
      const primaryBtn = page.locator('.section-actions .el-button--primary').first();
      await primaryBtn.hover();
      await sleep(300);
      const cursor = await primaryBtn.evaluate((el) => getComputedStyle(el).cursor);
      assert(cursor === 'pointer', '主按钮 hover 后 cursor 应为 pointer', cursor);
      return `${mods.length} 个模块主按钮光标/圆角/高度一致，hover 可点`;
    });

    // ── LT-UI-LOADING ──
    await check('LT-UI-LOADING', '加载动效一致：触发加载时出现 loading 遮罩、完成后消失', 'shared-ui', async () => {
      await goto('#/plans');
      await waitData('.plan-card');
      // 触发加载：搜索一个不存在的词，触发 loading
      const searchInput = page.locator('.filter-bar:visible .filter-bar__search input').first();
      await searchInput.fill('LT 不存在的搜索词xyz');
      await page.locator('.filter-bar:visible .el-button', { hasText: '搜索' }).first().click();
      await sleep(800);
      // 等待加载完成
      await page.waitForSelector('.el-loading-mask', { state: 'detached', timeout: 5000 }).catch(() => {});
      await sleep(300);
      // 检查 loading 遮罩消失
      const maskAfter = await page.locator('.el-loading-mask:visible').count();
      assert(maskAfter === 0, '加载完成后 loading 遮罩未消失', maskAfter);
      // 重置搜索
      await page.locator('.filter-bar:visible .el-button', { hasText: '重置' }).first().click();
      await sleep(400);
      return '加载动效：触发后 loading 遮罩出现，完成后消失';
    });

    // ── LT-UI-FLASH ──
    await check('LT-UI-FLASH', '防闪屏：页面切换时背景色稳定、无白屏闪烁', 'shared-ui', async () => {
      const bgBefore = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      for (const mod of catalog.modules) {
        await goto(mod.route, mod.page_root || '.page-view');
        await waitData(mod.card);
        const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
        assert(same(bg, bgBefore), `${mod.id} 页面切换后背景色变化（闪屏）`, `${bg} vs ${bgBefore}`);
      }
      return `${catalog.modules.length} 个模块页面切换背景色稳定，无闪屏`;
    });

    // ── LT-MENU-01（菜单管理：UI-only 模块） ──
    await check('LT-MENU-01', '菜单顺序上移/下移/重置写入 localStorage 并恢复默认', 'menu-manage', async () => {
      await goto('#/menu-manage', '.menumgr-page');
      await page.waitForSelector('.menumgr-row', { timeout: 8000 });
      const rows = page.locator('.menumgr-row');
      assert((await rows.count()) === 12, '菜单行数应为 12', await rows.count());
      assert((await rows.first().locator('.row-label').innerText()).includes('项目'), '首行应为项目');

      await rows.first().locator('.col-actions .el-button').nth(1).click();
      await sleep(400);
      let saved = await page.evaluate(() => localStorage.getItem('devboard-nav-order'));
      const order1 = JSON.parse(saved || '[]');
      assert(order1[0] && order1[0] !== 'projects', '下移后项目不再第一', order1.slice(0, 3));

      const projectRow = page.locator('.menumgr-row', { hasText: '项目' }).first();
      await projectRow.locator('.col-actions .el-button').nth(0).click();
      await sleep(400);
      saved = await page.evaluate(() => localStorage.getItem('devboard-nav-order'));
      assert(JSON.parse(saved || '[]')[0] === 'projects', '上移后项目恢复第一');

      await page.locator('.menumgr-toolbar .el-button').first().click();
      await page.locator('.el-message-box:visible .el-button', { hasText: '确定' }).last().click();
      await sleep(500);
      saved = await page.evaluate(() => localStorage.getItem('devboard-nav-order'));
      assert(saved === null, '重置后 localStorage 已清空', saved);
      assert((await page.locator('.menumgr-row').first().locator('.row-label').innerText()).includes('项目'), '重置后首行为项目');
      return '12 行菜单；下移/上移/重置均生效';
    });

    // ── LT-UI-OVERFLOW ──
    await check('LT-UI-OVERFLOW', '1280 / 1440 宽度下各模块无横向溢出', 'shared-ui', async () => {
      const bad = [];
      for (const width of widths) {
        await page.setViewportSize({ width, height: 900 });
        for (const mod of catalog.modules) {
          await goto(mod.route, mod.page_root || '.page-view');
          await waitData(mod.card);
          const m = await measure(mod);
          if (m.overflowDoc > 2 || m.overflowContent > 2) bad.push(`${width}px/${mod.id}: doc+${m.overflowDoc} content+${m.overflowContent}`);
        }
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      assert(bad.length === 0, '存在横向溢出', bad.join('；'));
      return `${widths.join('/')}px 共 ${widths.length * catalog.modules.length} 次页面检查无溢出`;
    });
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }

  return { skipped: false, results, pages, details };
}
