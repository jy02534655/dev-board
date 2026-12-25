// tests/longterm/lib/seed.mjs — 隔离临时项目的种子数据与清理（所有写入只落在临时项目目录）
import fs from 'node:fs';
import path from 'node:path';
import { exists, rmrf, sleep, nowIso } from './util.mjs';
import { isSuccess, errorText } from './http.mjs';

const must = (r, label) => {
  if (!isSuccess(r)) throw new Error(`${label} 失败（HTTP ${r?.status}）：${errorText(r)}`);
  return r.body?.data;
};

export async function waitRun(api, pid, runId, timeoutMs = 30000) {
  const start = Date.now();
  let last = null;
  while (Date.now() - start < timeoutMs) {
    const r = await api.get(`/test-runs/${runId}`, { params: { project_id: pid } });
    if (isSuccess(r)) {
      last = r.body.data;
      if (!['running', 'queued', 'retrying'].includes(last.status)) return last;
    }
    await sleep(400);
  }
  throw new Error(`等待脚本执行超时（${timeoutMs}ms）：${runId}，最后状态 ${last?.status || '未知'}`);
}

export async function seedAll(api, { projectPath, projectName, stamp, log = console.log, state = {} }) {
  fs.mkdirSync(projectPath, { recursive: true });
  const created = {};
  const project = must(await api.post('/projects', { name: projectName, path: projectPath }), '创建临时项目');
  const pid = project.id;
  created.project = pid;
  state.pid = pid;
  state.projectPath = projectPath;
  state.projectName = projectName;
  log(`  [seed] 临时项目 ${pid} → ${projectPath}`);

  const req = async (id, title, extra = {}) => must(await api.post('/requirements', {
    project_id: pid, id, kind: 'requirement', section: '补充需求', title,
    status: '有效', basis: '长测自动生成', impl_status: '', ...extra,
  }), `创建需求 ${id}`);

  const reqUI = await req('REQ-LT-UI-001', 'LT 需求-界面基准');
  const reqFilter = await req('REQ-LT-UI-002', 'LT 需求-筛选目标');
  const reqGate = await req('REQ-LT-GATE-001', 'LT 需求-完成门槛');

  const plan = async (title, reqId, { category = '长测分类', priority = 'P2', status = 'planning', testCases = true } = {}) => must(await api.post('/plans', {
    project_id: pid, title, category, priority, status,
    requirement_ids: [reqId],
    config: {
      summary: `${title} 摘要`,
      acceptance: `${title} 验收`,
      checklist: [{ date: '2026-12-26', action: '长测种子' }],
      test_cases: testCases ? [{ id: `TC-${title.slice(0, 8)}`, name: '界面渲染' }] : [],
    },
  }), `创建计划 ${title}`);

  const planUI = await plan('LT 计划-界面基准', reqUI.id, { priority: 'P1', status: 'in_progress' });
  const planFilter = await plan('LT 计划-筛选目标', reqFilter.id, { priority: 'P2', status: 'planning' });
  const planGate = await plan('LT 计划-完成门槛', reqGate.id, { priority: 'P3', status: 'planning' });

  const bug = async (title, extra = {}) => must(await api.post('/bugs', {
    project_id: pid, title, type: '长测界面', severity: 'normal', status: 'open',
    description: `${title} 描述`, ...extra,
  }), `创建 Bug ${title}`);

  const bugUI = await bug('LT Bug-界面基准', { plan_id: planUI.id, severity: 'high', focus: true, focus_reason: '长测重点关注' });
  const bugFilter = await bug('LT Bug-筛选目标', { type: '长测功能', status: 'fixed' });
  const bugTransfer = await bug('LT Bug-转需求', { plan_id: planFilter.id, severity: 'low' });

  const scriptUI = must(await api.post('/scripts', {
    project_id: pid, name: 'LT 脚本-界面基准', type: 'e2e',
    command: `node -e "console.log('LT_SCRIPT_UI_OK')"`, timeout: 30,
    description: '长测种子：界面渲染与记录列表',
  }), '创建脚本 scriptUI');
  const scriptRun = must(await api.post('/scripts', {
    project_id: pid, name: 'LT 脚本-执行回写', type: 'e2e',
    command: `node -e "console.log('LT_RUN_OK')"`, timeout: 30,
    description: '长测种子：执行回写与关联',
  }), '创建脚本 scriptRun');

  const link = must(await api.post('/links', {
    project_id: pid, script_id: scriptRun.id, source_type: 'bug', source_id: bugFilter.id, relation_type: 'regression',
  }), '创建脚本-Bug 关联');

  const runResp = must(await api.post(`/test-runs/run/${scriptRun.id}`), '执行种子脚本');
  const runUI = await waitRun(api, pid, runResp.id);
  if (runUI.status !== 'passed') throw new Error(`种子脚本执行未通过：${runUI.status} ${String(runUI.output || '').slice(0, 300)}`);

  const doc = must(await api.post('/docs', {
    project_id: pid, title: 'LT 文档-界面基准', category: '测试报告',
    path: `docs/longterm-${stamp}.md`,
    content: `# LT 文档-界面基准\n\n> 长测自动生成，随临时项目目录删除。\n\n## 用途\n- 资料库卡片与检索。\n`,
  }), '创建资料文档');

  const acc = must(await api.post('/acceptance', {
    project_id: pid, id: 'LT-A1', section: '1. 基础验收',
    must: '长测验收项：列表卡片头部与操作行布局一致', forbid: '禁止卡片头部复制按钮错位',
    method: '自动测试（tests/longterm）', status: '待验证',
  }), '创建验收条目');

  // AI 配置：临时配置目录内新增模型，长测结束随 .tmp 删除；真实 server/config 不受影响
  must(await api.post('/ai/config', {
    active: 'lt-model',
    models: [{ id: 'lt-model', name: '长测模型', base_url: 'http://127.0.0.1:9', api_key: 'lt-secret', model: 'lt-model' }],
  }), '写入隔离 AI 配置');

  log(`  [seed] 需求 3 / 计划 3 / Bug 3 / 脚本 2 / 关联 1 / 执行 1 / 文档 1 / 验收 1`);

  const ctx = {
    pid, projectPath, projectName,
    reqUI: reqUI.id, reqFilter: reqFilter.id, reqGate: reqGate.id,
    planUI: planUI.id, planFilter: planFilter.id, planGate: planGate.id,
    bugUI: bugUI.id, bugFilter: bugFilter.id, bugTransfer: bugTransfer.id,
    scriptUI: scriptUI.id, scriptRun: scriptRun.id, linkId: link.id, runUI: runUI.id,
    docUI: doc.id, accUI: acc.id,
    created,
  };
  state.ctx = ctx;
  return ctx;
}

const tolerant = async (api, method, urlPath, body, results) => {
  const r = method === 'DELETE' ? await api.del(urlPath, body ? { body } : undefined) : await api[method](urlPath, body);
  const ok = r.status === 200 || r.status === 404;
  results.push({ label: `${method} ${urlPath}`, status: r.status, ok, detail: ok ? '' : errorText(r) });
  return r;
};

export async function cleanupAll(api, ctx, { log = console.log } = {}) {
  const results = [];
  const pid = ctx.pid;
  // 1) 脚本：级联删除 link + test_run
  for (const sid of [ctx.scriptRun, ctx.scriptUI].filter(Boolean)) {
    await tolerant(api, 'DELETE', `/scripts/${sid}`, { project_id: pid }, results);
  }
  // 2) Bug
  for (const bid of [ctx.bugTransfer, ctx.bugFilter, ctx.bugUI].filter(Boolean)) {
    await tolerant(api, 'DELETE', `/bugs/${bid}`, { project_id: pid }, results);
  }
  // 3) 计划（路由会清理需求台账反向引用）
  for (const plid of [ctx.planGate, ctx.planFilter, ctx.planUI].filter(Boolean)) {
    await tolerant(api, 'DELETE', `/plans/${plid}`, { project_id: pid }, results);
  }
  // 4) 需求（必须先解除计划关联）
  for (const rid of [ctx.reqGate, ctx.reqFilter, ctx.reqUI].filter(Boolean)) {
    await tolerant(api, 'DELETE', `/requirements/${rid}`, { project_id: pid }, results);
  }
  // 4.1) 资料同步会按源 Markdown 重建需求派生表：把临时项目里剩余的测试需求一并删除
  const remainingReq = await api.get('/requirements', { params: { project_id: pid } });
  if (isSuccess(remainingReq)) {
    for (const row of remainingReq.body.data || []) {
      await tolerant(api, 'DELETE', `/requirements/${row.id}`, { project_id: pid }, results);
    }
  }

  const lists = {};
  for (const [key, urlPath] of [['plans', '/plans'], ['bugs', '/bugs'], ['scripts', '/scripts'], ['requirements', '/requirements'], ['links', '/links']]) {
    const r = await api.get(urlPath, { params: { project_id: pid } });
    lists[key] = isSuccess(r) ? Number(r.body.total || 0) : -1;
  }
  const docs = await api.get('/docs', { params: { project_id: pid } });
  const runs = await api.get('/test-runs', { params: { project_id: pid } });
  const docsTotal = isSuccess(docs) ? Number(docs.body.total || 0) : -1;
  const runsTotal = isSuccess(runs) ? Number(runs.body.total || 0) : -1;

  // 5) 项目登记 + 临时目录
  const delProject = await tolerant(api, 'DELETE', `/projects/${pid}`, null, results);
  const dirRemoved = rmrf(ctx.projectPath);
  const dirGone = !exists(ctx.projectPath);

  const ok = results.every((x) => x.ok)
    && Object.values(lists).every((n) => n === 0)
    && delProject.status === 200
    && dirGone;

  log(`  [cleanup] 实体删除 ${results.filter((x) => x.ok).length}/${results.length}；列表残留 ${JSON.stringify(lists)}；文档 ${docsTotal}、测试记录 ${runsTotal}（随临时项目库删除）；目录已删除=${dirGone}`);
  return {
    ok,
    results,
    lists,
    docsTotal,
    runsTotal,
    dirGone,
    dirRemoved,
    note: '文档/验收条目无删除接口，测试记录含人工验证；它们只存在于临时项目库，随项目目录与隔离数据目录一并删除。',
  };
}

export async function verifyRegistryClean(api, pid) {
  const r = await api.get('/projects', { params: { limit: 1000 } });
  if (!isSuccess(r)) return { ok: false, detail: errorText(r) };
  const list = Array.isArray(r.body.data) ? r.body.data : [];
  const hit = list.find((p) => p.id === pid);
  return { ok: !hit, total: list.length, detail: hit ? `注册表仍存在 ${pid}` : '' };
}

export function realDbSnapshot(paths) {
  const out = {};
  for (const p of paths) {
    try {
      const st = fs.statSync(p);
      out[p] = { mtimeMs: st.mtimeMs, size: st.size };
    } catch {
      out[p] = null;
    }
  }
  return out;
}

export function compareRealDb(before, after) {
  const changed = [];
  for (const [p, b] of Object.entries(before || {})) {
    const a = after?.[p];
    if (!b || !a) continue;
    if (b.mtimeMs !== a.mtimeMs || b.size !== a.size) changed.push(path.basename(p));
  }
  return changed;
}
