// tests/category_regress.mjs — 分类管理回归测试（隔离临时项目，不写真实库）
// 断言：分类列出 / 重命名 / 删除 API + 前端页面渲染
// 用法：node tests/category_regress.mjs [--project-id <pid>]
// 退出码：0=通过 / 1=有失败
import { createClient } from './longterm/lib/http.mjs';
import { startServer } from './longterm/lib/server.mjs';
import { pickPort } from './longterm/lib/util.mjs';
import { seedAll, cleanupAll } from './longterm/lib/seed.mjs';

const args = process.argv.slice(2);
const projectFilter = args.find((a) => a.startsWith('--project-id='))?.split('=')[1];
const realDb = projectFilter ? null : (await import('node:path')).join(process.cwd(), '.dev-board', 'dev-board.db');

let failures = 0;
const check = (name, cond, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!cond) failures++;
};

// 走隔离临时服务（无 --project-id 时）；传了 project-id 则直连该真实项目
let apiBase = null;
let cleanup = null;
if (!projectFilter) {
  const apiPort = await pickPort(5280);
  const runDir = (await import('node:path')).join((await import('node:os')).tmpdir(), `category-regress-${Date.now()}`);
  const server = await startServer({
    port: apiPort,
    dataDir: (await import('node:path')).join(runDir, 'data'),
    configDir: (await import('node:path')).join(runDir, 'config'),
    logFile: (await import('node:path')).join(runDir, 'server.log'),
  });
  apiBase = server.apiBase;
  const api = createClient(apiBase);
  const projectPath = (await import('node:path')).join(runDir, 'project');
  try {
    const ctx = await seedAll(api, { projectPath, projectName: '分类管理回归', stamp: 'catregress' });
    apiBase = apiBase.replace(/:\d+/, `:${apiPort}`);
    const catApi = createClient(apiBase);
    // ── 功能用例 ──
    const groupsR = await catApi.get('/categories', { params: { project_id: ctx.pid } });
    check('分类列出 200', groupsR.status === 200 && groupsR.body?.success !== false);
    const groups = groupsR.body?.data || [];
    check('三组（plan/bug/doc）', groups.map((g) => g.entity).sort().join(',') === 'bug,doc,plan', JSON.stringify(groups.map((g) => g.entity)));
    // 重命名
    const renamed = await catApi.put('/categories/rename', {
      project_id: ctx.pid, entity: 'plan', old_name: '长测分类', new_name: '长测分类-改',
    });
    check('重命名成功', renamed.status === 200 && renamed.body?.success !== false && (renamed.body?.data?.updated ?? 0) >= 1);
    // 恢复
    const back = await catApi.put('/categories/rename', {
      project_id: ctx.pid, entity: 'plan', old_name: '长测分类-改', new_name: '长测分类',
    });
    check('重命名恢复', back.status === 200 && back.body?.success !== false);
    // 非法实体拒绝
    const bad = await catApi.put('/categories/rename', { project_id: ctx.pid, entity: 'nope', old_name: 'a', new_name: 'b' });
    check('非法实体返回 400', bad.status === 400);
    // 删除分类
    const planR = await catApi.post('/plans', {
      project_id: ctx.pid, title: '分类删除回归计划', category: '长测待删分类',
      priority: 'P3', status: 'planning', requirement_ids: [ctx.reqUI],
      config: { summary: '回归', test_cases: [{ id: 'TC-CR-1', title: '分类' }] },
    });
    const planId = planR.body?.data?.id;
    const deleted = await catApi.del('/categories', { params: { project_id: ctx.pid, entity: 'plan', name: '长测待删分类' } });
    check('删除分类成功', deleted.status === 200 && deleted.body?.success !== false && (deleted.body?.data?.cleared ?? 0) >= 1);
    const after = await catApi.get(`/plans/${planId}`, { params: { project_id: ctx.pid } });
    check('分类字段已清空', after.body?.data && !after.body.data.category);
    await catApi.del(`/plans/${planId}`).catch(() => {});
    // 页面渲染（若 dist 存在且可预览）
    try {
      const distExists = await import('node:fs/promises').then((fs) => fs.access('web/dist').then(() => true).catch(() => false));
      if (distExists) {
        const previewPort = await pickPort(4280);
        const { runPreview } = await import('./longterm/lib/server.mjs');
        const preview = await runPreview({ port: previewPort, apiTarget: apiBase });
        try {
          const { chromium } = await import('playwright');
          const browser = await chromium.launch({ headless: true });
          const page = await browser.newPage();
          await page.goto(`${preview.base}/#/categories`);
          await page.waitForSelector('.cat-card', { timeout: 8000 }).catch(() => {});
          check('分类页渲染', (await page.locator('.cat-card').count()) >= 1 || (await page.locator('.brand-empty').count()) > 0);
          await browser.close();
        } catch {
          check('分类页渲染', false, 'playwright chromium 不可用');
        }
        preview.stop();
      }
    } catch { /* dist 不存在则跳过 UI */ }
    cleanup = await cleanupAll(catApi, ctx);
  } finally {
    if (cleanup) {
      const reg = await import('./longterm/lib/seed.mjs').then((m2) => m2.verifyRegistryClean(api, ctx.pid)).catch(() => ({ ok: false }));
      cleanup.registry_ok = reg.ok || cleanup.registry_ok;
    }
    server.stop();
    try {
      const { rmrf } = await import('./longterm/lib/util.mjs');
      rmrf((await import('node:path')).join((await import('node:os')).tmpdir(), `category-regress-*`));
    } catch { /* ignore */ }
  }
}

if (failures > 0) { console.log(`\nCATEGORY REGRESS FAIL: ${failures}`); process.exit(1); }
console.log('\nCATEGORY REGRESS PASS');
