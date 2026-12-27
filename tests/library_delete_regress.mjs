// tests/library_delete_regress.mjs — 资料库删除功能回归（文档 / 验收清单，隔离临时项目，真实库零写入）
// 覆盖：DELETE /api/docs/:id（记录删除 + 源 .md 移入 .dev-board/trash + 同步不复活）；
//       DELETE /api/acceptance/:key（回写 docs/验收清单.md 删行 + 派生表同步 + change_log 留痕）；
//       缺少 project_id / 跨项目误删被拒绝且不删数据。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const BASE = process.env.DEVBOARD_BASE || 'http://127.0.0.1:5180/api';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'db-libdel-'));
let pass = 0;
let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
};

async function api(method, urlPath, body) {
  const res = await fetch(`${BASE}${urlPath}`, {
    method,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: body ? JSON.stringify(body) : undefined,
  });
  let j = {};
  try { j = await res.json(); } catch { /* 非 JSON */ }
  return { status: res.status, body: j };
}

let pid = null;
const cleanup = async () => {
  if (pid) {
    try { await api('DELETE', `/projects/${pid}`); } catch { /* ignore */ }
  }
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* Windows 文件锁，忽略 */ }
};

const main = async () => {
  // ── 0. 建隔离临时项目 ──
  const projDir = path.join(TMP, `libdel-${Date.now()}`);
  fs.mkdirSync(projDir, { recursive: true });
  const proj = await api('POST', '/projects', { name: '资料删除回归', path: projDir });
  if (proj.body.success !== true) throw new Error(`建项目失败: ${JSON.stringify(proj.body)}`);
  pid = proj.body.data.id;

  // ── 1. 文档删除（TC1）──
  const relA = 'docs/libdel-a.md';
  const absA = path.join(projDir, relA);
  const docA = await api('POST', '/docs', {
    project_id: pid, title: '删除回归文档A', category: '测试报告', path: relA,
    content: '# 删除回归文档A\n\n正文内容。\n',
  });
  check('创建待删文档成功', docA.body.success === true && !!docA.body.data?.id, JSON.stringify(docA.body).slice(0, 300));
  const docId = docA.body.data.id;
  check('文档源文件已落盘', fs.existsSync(absA), relA);

  const delDoc = await api('DELETE', `/docs/${docId}?project_id=${pid}`);
  check('删除文档成功', delDoc.body.success === true && delDoc.body.data?.deleted === true, JSON.stringify(delDoc.body).slice(0, 300));
  check('返回回收路径位于 .dev-board/trash 下', String(delDoc.body.data?.trashed_to || '').startsWith('.dev-board/trash/'), String(delDoc.body.data?.trashed_to || ''));
  check('原路径源文件已移除', !fs.existsSync(absA));
  const trashAbs = delDoc.body.data?.trashed_to ? path.join(projDir, delDoc.body.data.trashed_to) : '';
  check('回收目录中保留源文件内容', !!trashAbs && fs.existsSync(trashAbs) && fs.readFileSync(trashAbs, 'utf8').includes('正文内容'), trashAbs);

  const getDocAfter = await api('GET', `/docs/${docId}?project_id=${pid}`);
  check('删除后详情返回 404', getDocAfter.status === 404, `status=${getDocAfter.status}`);
  const listAfter = await api('GET', `/docs?project_id=${pid}&q=${encodeURIComponent('删除回归文档A')}`);
  check('删除后列表不再包含该文档', listAfter.body.success === true && Number(listAfter.body.total) === 0, `total=${listAfter.body.total}`);

  const sync = await api('POST', '/library/sync', { project_id: pid });
  check('全量同步成功', sync.body.success === true, JSON.stringify(sync.body).slice(0, 300));
  const listAfterSync = await api('GET', `/docs?project_id=${pid}&q=${encodeURIComponent('删除回归文档A')}`);
  check('同步后已删文档不会复活', Number(listAfterSync.body.total) === 0, `total=${listAfterSync.body.total}`);

  const delDocAgain = await api('DELETE', `/docs/${docId}?project_id=${pid}`);
  check('重复删除文档返回 404', delDocAgain.status === 404, `status=${delDocAgain.status}`);

  // ── 2. 参数与跨项目保护（TC3）──
  const relB = 'docs/libdel-b.md';
  const absB = path.join(projDir, relB);
  const docB = await api('POST', '/docs', {
    project_id: pid, title: '删除回归文档B', category: '测试报告', path: relB,
    content: '# 删除回归文档B\n\n保护校验。\n',
  });
  const docBId = docB.body.data.id;
  const noPid = await api('DELETE', `/docs/${docBId}`);
  check('删除文档缺少 project_id 被拒绝', noPid.status === 400 && JSON.stringify(noPid.body).includes('project_id'), `status=${noPid.status}`);
  const wrongPid = await api('DELETE', `/docs/${docBId}?project_id=proj_not_exists_xyz`);
  check('删除文档跨项目被拒绝', wrongPid.status === 404 || wrongPid.status === 400, `status=${wrongPid.status}`);
  const stillDoc = await api('GET', `/docs/${docBId}?project_id=${pid}`);
  check('被拒绝后文档记录仍在', stillDoc.body.success === true && fs.existsSync(absB));

  // ── 3. 验收条目删除（TC2）──
  const accCreate = await api('POST', '/acceptance', {
    project_id: pid, id: 'DEL-A1', section: '1. 基础验收',
    must: '删除回归验收项一', forbid: '禁止项示例', method: '自动测试', status: '待验证',
  });
  check('创建待删验收条目成功', accCreate.body.success === true, JSON.stringify(accCreate.body).slice(0, 300));
  const accKeep = await api('POST', '/acceptance', {
    project_id: pid, id: 'DEL-A2', section: '1. 基础验收',
    must: '删除回归验收项二（保留）', method: '自动测试', status: '待验证',
  });
  check('创建对照验收条目成功', accKeep.body.success === true, JSON.stringify(accKeep.body).slice(0, 300));
  const accKey = accCreate.body.data.key;
  const keepKey = accKeep.body.data.key;
  const checklistFile = path.join(projDir, 'docs', '验收清单.md');
  check('验收清单 Markdown 已写入两条', fs.readFileSync(checklistFile, 'utf8').includes('DEL-A1') && fs.readFileSync(checklistFile, 'utf8').includes('DEL-A2'));

  const accNoPid = await api('DELETE', `/acceptance/${encodeURIComponent(accKey)}`);
  check('删除验收条目缺少 project_id 被拒绝', accNoPid.status === 400 && JSON.stringify(accNoPid.body).includes('project_id'), `status=${accNoPid.status}`);

  const delAcc = await api('DELETE', `/acceptance/${encodeURIComponent(accKey)}?project_id=${pid}`);
  check('删除验收条目成功', delAcc.body.success === true && delAcc.body.data?.deleted === true, JSON.stringify(delAcc.body).slice(0, 300));
  const mdAfter = fs.readFileSync(checklistFile, 'utf8');
  check('验收清单 Markdown 已移除被删行', !mdAfter.includes('DEL-A1') && mdAfter.includes('DEL-A2'));
  check('验收清单 Markdown 保留对照行', mdAfter.includes('删除回归验收项二（保留）'));

  const accList = await api('GET', `/acceptance?project_id=${pid}&q=DEL-A`);
  const ids = (accList.body.data || []).map((r) => r.id);
  check('验收列表仅剩对照条目', ids.length === 1 && ids[0] === 'DEL-A2', JSON.stringify(ids));
  const getAccAfter = await api('GET', `/acceptance/${encodeURIComponent(accKey)}?project_id=${pid}`);
  check('删除后验收详情返回 404', getAccAfter.status === 404, `status=${getAccAfter.status}`);
  const keepDetail = await api('GET', `/acceptance/${encodeURIComponent(keepKey)}?project_id=${pid}`);
  check('对照验收条目仍可读取', keepDetail.body.success === true && keepDetail.body.data?.id === 'DEL-A2');

  const changes = await api('GET', `/acceptance/${encodeURIComponent(accKey)}/changes?project_id=${pid}`);
  const rows = changes.body.data || [];
  check('变更留痕记录删除动作', rows.some((c) => c.action === 'delete'), JSON.stringify(rows).slice(0, 300));

  const delAccAgain = await api('DELETE', `/acceptance/${encodeURIComponent(accKey)}?project_id=${pid}`);
  check('重复删除验收条目返回 404', delAccAgain.status === 404, `status=${delAccAgain.status}`);
};

try {
  await main();
} catch (e) {
  fail++;
  console.error('  FAIL 未捕获异常', e?.stack || e);
} finally {
  await cleanup();
}

console.log(`\n资料删除回归：${pass} 通过，${fail} 失败`);
process.exitCode = fail ? 1 : 0;
