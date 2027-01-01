// tests/skill_proxy_smoke.mjs — Skill 管理（仅当前项目）+ 代理管理 REST / SSE 冒烟（隔离临时服务，不触碰真实库）
// 覆盖：代理 REST CRUD/默认/掩码/校验；Skill REST 列表（按项目）/同步安装/SSE 安装/更新/文件读写/元数据/排序/
//       安装日志/扫描发现/删除/路径穿越拒绝；可选 UI 渲染检查。
// 退出码：0=通过 / 1=有失败
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { createClient, isSuccess, errorText } from './longterm/lib/http.mjs';
import { startServer } from './longterm/lib/server.mjs';
import { pickPort } from './longterm/lib/util.mjs';

const require = createRequire(path.resolve('server/package.json'));
const AdmZip = require('adm-zip');

let failures = 0;
const check = (name, cond, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail && !cond ? `  (${detail})` : ''}`);
  if (!cond) failures++;
};

const makeZip = (file, files) => {
  const zip = new AdmZip();
  for (const [rel, content] of Object.entries(files)) zip.addFile(rel, Buffer.from(content, 'utf-8'));
  zip.writeZip(file);
};

const collectSse = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
  const text = await res.text();
  const events = [];
  for (const block of text.split('\n\n')) {
    let event = null;
    let data = '';
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data += line.slice(5).trim();
    }
    if (!event) continue;
    let parsed = data;
    try { parsed = JSON.parse(data); } catch { /* 原样 */ }
    events.push({ event, data: parsed });
  }
  return events;
};

const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-proxy-smoke-'));
const dataDir = path.join(runDir, 'data');
const configDir = path.join(runDir, 'config');
const logFile = path.join(runDir, 'server.log');
const projDir = path.join(runDir, 'project');
fs.mkdirSync(projDir, { recursive: true });

const port = await pickPort(5310);
const server = await startServer({ port, dataDir, configDir, logFile });
const api = createClient(server.apiBase);

let pid = null;
try {
  // ─── 代理 REST ───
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

  // ─── 准备临时项目 ───
  console.log('== Skill 管理 REST（仅项目级）==');
  const projRes = await api.post('/projects', { name: 'Skill 代理冒烟项目', path: projDir });
  check('创建临时项目 200', isSuccess(projRes) && projRes.body.data?.id, errorText(projRes));
  pid = projRes.body?.data?.id;

  const noPid = await api.get('/skills');
  check('缺少 project_id 返回 400', noPid.status === 400 && noPid.body.errors?.[0]?.field === 'project_id', errorText(noPid));
  const p0 = await api.get('/skills', { params: { project_id: pid } });
  check('项目 Skill 列表初始为空', isSuccess(p0) && Array.isArray(p0.body.data) && p0.body.data.length === 0, errorText(p0));

  // 本地 ZIP：安装到当前项目（同步）
  const zipA = path.join(runDir, 'smoke-skill.zip');
  makeZip(zipA, {
    'smoke-skill/SKILL.md': '# Smoke Skill\n\nSmoke test skill.\n',
    'smoke-skill/docs/readme.md': 'doc content',
  });
  const inst = await api.post('/skills/install', { type: 'zip', zipPath: zipA, zipSkillName: 'smoke-skill', projectId: pid, sortOrder: 1, sync: true });
  check('ZIP 同步安装到项目 200', isSuccess(inst) && inst.body.data?.slug === 'smoke-skill', errorText(inst));
  const skillId = inst.body?.data?.id;
  check('安装目录为 <项目>/skills/<slug>', inst.body?.data?.path === path.join(projDir, 'skills', 'smoke-skill'), String(inst.body?.data?.path));
  check('安装后 SKILL.md 落盘', fs.existsSync(path.join(projDir, 'skills', 'smoke-skill', 'SKILL.md')));
  check('安装结果带项目信息', inst.body?.data?.projectId === pid, JSON.stringify({ p: inst.body?.data?.projectId }));

  const pList = await api.get('/skills', { params: { project_id: pid } });
  check('项目 Skill 列表含新装 Skill', isSuccess(pList) && pList.body.data.some((s) => s.id === skillId), errorText(pList));

  // 未指定项目被拒绝（无全局安装）
  const noProj = await api.post('/skills/install', { type: 'zip', zipPath: zipA, zipSkillName: 'no-proj-skill', sync: true });
  check('未指定 projectId 安装被拒绝 400', noProj.status === 400 && noProj.body.errors?.[0]?.field === 'projectId', errorText(noProj));

  // 重复安装拒绝
  const dup = await api.post('/skills/install', { type: 'zip', zipPath: zipA, zipSkillName: 'smoke-skill', projectId: pid, sync: true });
  check('重复安装同名 Skill 400', dup.status === 400 && dup.body.errors?.[0]?.field === 'slug', errorText(dup));

  // 文件浏览 / 读取 / 保存 / 穿越防护
  const files = await api.get(`/skills/${skillId}/files`);
  check('文件列表 200', isSuccess(files) && files.body.data.join(',') === 'SKILL.md,docs/readme.md', errorText(files));
  const fileRead = await api.get(`/skills/${skillId}/file`, { params: { path: 'SKILL.md' } });
  check('读取 SKILL.md 200', isSuccess(fileRead) && String(fileRead.body.data).includes('# Smoke Skill'), errorText(fileRead));
  const fileSave = await api.put(`/skills/${skillId}/file`, { path: 'docs/readme.md', content: 'updated doc' });
  check('保存文件 200', isSuccess(fileSave), errorText(fileSave));
  check('保存后内容已更新', fs.readFileSync(path.join(projDir, 'skills', 'smoke-skill', 'docs', 'readme.md'), 'utf-8') === 'updated doc');
  const traversal = await api.get(`/skills/${skillId}/file`, { params: { path: '../other/SKILL.md' } });
  check('路径穿越读取被拒绝 400', traversal.status === 400 && traversal.body.errors?.[0]?.field === 'path', errorText(traversal));
  const traversal2 = await api.put(`/skills/${skillId}/file`, { path: '../../evil.md', content: 'x' });
  check('路径穿越写入被拒绝 400', traversal2.status === 400, errorText(traversal2));
  const rmSkillMd = await api.del(`/skills/${skillId}/file`, { params: { path: 'SKILL.md' } });
  check('删除 SKILL.md 被拒绝 400', rmSkillMd.status === 400, errorText(rmSkillMd));
  const rmDoc = await api.del(`/skills/${skillId}/file`, { params: { path: 'docs/readme.md' } });
  check('删除普通文件 200', isSuccess(rmDoc) && !fs.existsSync(path.join(projDir, 'skills', 'smoke-skill', 'docs', 'readme.md')), errorText(rmDoc));

  // readme 读写
  const readmePut = await api.put(`/skills/${skillId}/readme`, { content: '# Smoke Skill V1.1\n\nUpdated via readme api.\n' });
  check('保存 SKILL.md（readme 接口）200', isSuccess(readmePut), errorText(readmePut));
  const readmeGet = await api.get(`/skills/${skillId}/readme`);
  check('读取 SKILL.md 反映新内容', isSuccess(readmeGet) && String(readmeGet.body.data).includes('V1.1'), errorText(readmeGet));

  // 元数据 / 排序
  const meta = await api.put(`/skills/${skillId}/meta`, { alias: '冒烟技能', remark: '备注', tags: 'mcp, test' });
  check('更新元数据 200', isSuccess(meta) && meta.body.data?.alias === '冒烟技能' && meta.body.data?.tags?.join(',') === 'mcp,test', errorText(meta));
  const sortR = await api.put(`/skills/${skillId}/sort`, { sortOrder: 7 });
  check('更新排序 200', isSuccess(sortR) && sortR.body.data?.sort_order === 7, errorText(sortR));

  // SSE 安装（异步）
  const zipB = path.join(runDir, 'sse-skill.zip');
  makeZip(zipB, { 'sse-skill/SKILL.md': '# SSE Skill\n\nInstalled via SSE.\n' });
  const sseStart = await api.post('/skills/install', { type: 'zip', zipPath: zipB, zipSkillName: 'sse-skill', projectId: pid });
  check('异步安装返回 streamId', isSuccess(sseStart) && !!sseStart.body.data?.streamId, errorText(sseStart));
  const streamId = sseStart.body?.data?.streamId;
  const events = await collectSse(`${server.apiBase}/skills/install/sse/${streamId}`);
  check('SSE 收到 progress 事件', events.some((e) => e.event === 'progress'), JSON.stringify(events.map((e) => e.event)));
  check('SSE 收到 log 事件', events.some((e) => e.event === 'log' && typeof e.data?.message === 'string'), JSON.stringify(events.map((e) => e.event)));
  check('SSE 收到 complete 事件且成功', events.some((e) => e.event === 'complete' && e.data?.success === true && e.data?.data?.slug === 'sse-skill'), JSON.stringify(events.filter((e) => e.event !== 'progress').slice(-2)));
  const sseId = events.find((e) => e.event === 'complete')?.data?.data?.id;
  check('SSE 安装后落库可查', !!sseId && isSuccess(await api.get(`/skills/${sseId}`)));

  // SSE 失败路径：不存在 streamId
  const badSse = await collectSse(`${server.apiBase}/skills/install/sse/not-exist`);
  check('SSE 无效 streamId 返回 error 事件', badSse.some((e) => e.event === 'error'), JSON.stringify(badSse));

  // 更新（同步）
  const zipB2 = path.join(runDir, 'sse-skill-v2.zip');
  makeZip(zipB2, { 'sse-skill/SKILL.md': '# SSE Skill V2\n\nSecond version.\n' });
  const upd = await api.post('/skills/update', { skillId: sseId, type: 'zip', zipPath: zipB2, zipSkillName: 'sse-skill', sync: true });
  check('同步更新 Skill 200', isSuccess(upd) && upd.body.data?.name === 'SSE Skill V2', errorText(upd));
  check('更新后磁盘内容已替换', fs.readFileSync(path.join(projDir, 'skills', 'sse-skill', 'SKILL.md'), 'utf-8').includes('Second version'));

  // 安装日志
  const logR = await api.get('/skills/install-log');
  check('安装日志 200 且有内容', isSuccess(logR) && String(logR.body.data).includes('Skill'), errorText(logR));
  check('清除安装日志 200', isSuccess(await api.del('/skills/install-log')));
  check('清除后日志为空', (await api.get('/skills/install-log')).body?.data === '');

  // 扫描发现（临时项目里手放一个本地 Skill）
  fs.mkdirSync(path.join(projDir, 'skills', 'local-smoke'), { recursive: true });
  fs.writeFileSync(path.join(projDir, 'skills', 'local-smoke', 'SKILL.md'), '# Local Smoke\n\nLocal scanned.\n', 'utf-8');
  const disc = await api.post('/skills/discover', { projectId: pid });
  check('扫描发现本地 Skill 200', isSuccess(disc) && disc.body.data.found >= 1 && disc.body.data.added >= 1, errorText(disc));

  // 非法参数
  const badRepo = await api.post('/skills/install', { type: 'github', repoUrl: 'https://gitlab.com/a/b', projectId: pid, sync: true });
  check('非 GitHub 地址 400', badRepo.status === 400 && badRepo.body.errors?.[0]?.field === 'repoUrl', errorText(badRepo));
  const badUrl = await api.post('/skills/install', { type: 'zip', zipUrl: 'http://127.0.0.1:1/x.zip', projectId: pid, sync: true });
  check('内网 zipUrl 被拒绝 400', badUrl.status === 400 && badUrl.body.errors?.[0]?.field === 'zipUrl', errorText(badUrl));

  // 删除
  const delR = await api.del(`/skills/${skillId}`);
  check('删除 Skill 200', isSuccess(delR) && delR.body.data?.removed === true, errorText(delR));
  check('删除后目录移除', !fs.existsSync(path.join(projDir, 'skills', 'smoke-skill')));
  check('删除后 GET 404', (await api.get(`/skills/${skillId}`)).status === 404);
  check('删除不存在 Skill 404', (await api.del('/skills/skill_nope')).status === 404);

  // ─── UI 渲染检查（可选：dist 存在且 playwright 可用时）───
  try {
    const distIndex = path.resolve('web/dist/index.html');
    if (fs.existsSync(distIndex) && process.env.RUN_UI !== '0') {
      const { runPreview } = await import('./longterm/lib/server.mjs');
      const previewPort = await pickPort(4290);
      const preview = await runPreview({ port: previewPort, apiTarget: server.base, logFile: path.join(runDir, 'preview.log') });
      try {
        const { chromium } = await import('playwright');
        const browser = await chromium.launch({ headless: true });
        const page = await browser.newPage();
        // 当前项目选择（localStorage 由 projectStore 读取；先进入首页让它加载项目并选中默认项目）
        await page.goto(`${preview.base}/#/projects`);
        await page.waitForTimeout(1200);
        await page.goto(`${preview.base}/#/skills`);
        await page.waitForSelector('.skill-page', { timeout: 8000 }).catch(() => {});
        await page.waitForTimeout(600);
        check('Skill 页渲染', (await page.locator('.skill-page').count()) === 1);
        check('Skill 页显示当前项目栏', (await page.locator('.project-bar').count()) === 1);
        check('Skill 页无全局/项目 Tab', (await page.locator('.skill-page .el-tabs').count()) === 0);
        await page.goto(`${preview.base}/#/proxies`);
        await page.waitForSelector('.proxy-card, .brand-empty', { timeout: 8000 }).catch(() => {});
        check('代理页渲染', (await page.locator('.proxy-card').count()) >= 1 || (await page.locator('.brand-empty').count()) >= 1);
        await browser.close();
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
  try { if (pid) await api.del(`/projects/${pid}`); } catch { /* ignore */ }
  try { server.stop(); } catch { /* ignore */ }
  try { fs.rmSync(runDir, { recursive: true, force: true }); } catch { /* ignore */ }
}

if (failures) { console.error(`FAILED: ${failures} 项`); process.exit(1); }
console.log('skill/proxy smoke ALL PASS');
