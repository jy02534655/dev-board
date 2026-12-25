// tests/constraints_smoke.mjs — 新项目 AGENTS.md 约束托管块回归（隔离临时目录，不写注册库）
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { initProjectConstraints, getConstraintsVersion, getConstraintsStatus, CONSTRAINTS_START, CONSTRAINTS_END } from '../server/src/core/constraints.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'db-constraints-'));
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fxRoot = path.join(repoRoot, 'tests', '.tmp-consmgr'); // 仓库内目录：不被 os.tmpdir 排除规则判为 test 项目
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
};

try {
  // 1. 已有 AGENTS.md 且含关键词（旧实现会整体跳过）→ 仍必须追加托管块且保留自定义内容
  const agentsPath = path.join(tmp, 'AGENTS.md');
  fs.writeFileSync(agentsPath, '# 项目约定\n\n自定义内容：禁止覆盖。\n\n## 旧章节\n\n这里提到门禁互斥与需求 → 计划 → 测试记录闭环，但并不是 dev-board 托管块。\n', 'utf-8');
  const r1 = initProjectConstraints(tmp);
  ok('init 返回成功', !r1.errors, JSON.stringify(r1.errors || {}));
  ok('已有 AGENTS.md 时追加托管块', r1.data?.agents_md?.action === 'appended' && r1.data.agents_md.written === true, JSON.stringify(r1.data?.agents_md));
  const t1 = fs.readFileSync(agentsPath, 'utf-8');
  ok('保留原有自定义内容', t1.includes('自定义内容：禁止覆盖。') && t1.includes('## 旧章节'));
  ok('托管块起止标记齐全', t1.includes(CONSTRAINTS_START) && t1.includes(CONSTRAINTS_END));
  ok('托管块含新增强约束（Bug 台账）', t1.includes('问题 / 评审 / 修复必须录入 Bug 台账'));
  ok('托管块含代码提交约束', t1.includes('代码提交：完成计划 / 修复 Bug 后直接提交'));
  ok('托管块含约束同步规则', t1.includes('约束规则变更同步'));
  ok('托管块含版本号', t1.includes(`版本：${getConstraintsVersion()}`));
  ok('自动创建需求台账骨架', fs.existsSync(path.join(tmp, 'docs', '需求台账.md')));
  ok('自动创建验收清单骨架', fs.existsSync(path.join(tmp, 'docs', '验收清单.md')));

  // 2. 再次调用：幂等，不重复追加
  const r2 = initProjectConstraints(tmp);
  const t2 = fs.readFileSync(agentsPath, 'utf-8');
  ok('重复调用返回 unchanged', r2.data?.agents_md?.action === 'unchanged' && r2.data.agents_md.written === false, JSON.stringify(r2.data?.agents_md));
  ok('重复调用不重复写块', t2 === t1 && (t2.match(/dev-board:constraints:start/g) || []).length === 1);

  // 3. 模拟旧版本托管块 → 同步原地更新，块外内容不动
  const stale = t1.replace(`版本：${getConstraintsVersion()}`, '版本：oldversion00');
  fs.writeFileSync(agentsPath, stale, 'utf-8');
  const r3 = initProjectConstraints(tmp);
  const t3 = fs.readFileSync(agentsPath, 'utf-8');
  ok('旧版本托管块被原地更新', r3.data?.agents_md?.action === 'updated' && t3.includes(`版本：${getConstraintsVersion()}`), JSON.stringify(r3.data?.agents_md));
  ok('更新后自定义内容与旧章节保留', t3.includes('自定义内容：禁止覆盖。') && t3.includes('## 旧章节'));
  ok('更新后仍只有一个托管块', (t3.match(/dev-board:constraints:start/g) || []).length === 1);

  // 4. 无 AGENTS.md 的新目录 → 创建并写入
  const fresh = path.join(tmp, 'fresh');
  fs.mkdirSync(fresh);
  const r4 = initProjectConstraints(fresh);
  const t4 = fs.readFileSync(path.join(fresh, 'AGENTS.md'), 'utf-8');
  ok('无 AGENTS.md 时创建新文件并写托管块', r4.data?.agents_md?.action === 'created' && t4.includes(CONSTRAINTS_START) && t4.includes('## 通用硬约束'));
  const ledgerTpl = fs.readFileSync(path.join(fresh, 'docs', '需求台账.md'), 'utf-8');
  ok('新项目需求台账骨架章节对齐默认落点「补充需求」', /^## 补充需求\s*$/m.test(ledgerTpl) && !/^## 需求\s*$/m.test(ledgerTpl));
  const accTpl = fs.readFileSync(path.join(fresh, 'docs', '验收清单.md'), 'utf-8');
  ok('新项目验收清单骨架章节存在', /^## 1\. 基础验收\s*$/m.test(accTpl));

  // 5. 约束状态盘点（注入项目列表，不读注册库）：self/test/latest/outdated/no_block/no_file/no_dir 识别
  const mk = (name, agents) => {
    const dir = path.join(fxRoot, name);
    fs.mkdirSync(dir, { recursive: true });
    if (agents !== undefined) fs.writeFileSync(path.join(dir, 'AGENTS.md'), agents, 'utf-8');
    return dir;
  };
  const freshDir = mk('fresh', t3);
  const staleDir = mk('stale', t3.replace(`版本：${getConstraintsVersion()}`, '版本：deadbeef0000'));
  const noblockDir = mk('noblock', '# 自定义约定\n\n没有托管块。\n');
  const nofileDir = mk('nofile');
  const st = getConstraintsStatus({ projects: [
    { id: 'p_self', name: 'dev-board 自身', path: repoRoot },
    { id: 'p_tmp', name: '临时目录项目', path: tmp },
    { id: 'p_latest', name: '最新项目', path: freshDir },
    { id: 'p_stale', name: '落后项目', path: staleDir },
    { id: 'p_noblock', name: '缺块项目', path: noblockDir },
    { id: 'p_nofile', name: '无文件项目', path: nofileDir },
    { id: 'p_nodir', name: '目录缺失项目', path: path.join(fxRoot, 'no-such-dir') },
  ] });
  ok('状态盘点返回成功且版本一致', !st.errors && st.data?.version === getConstraintsVersion(), JSON.stringify(st.errors || {}));
  ok('节标题含「一、」与「八、代码提交」', Array.isArray(st.data?.section_titles) && (st.data.section_titles[0] || '').startsWith('一、') && st.data.section_titles.some((s) => s.startsWith('八、')));
  const row = (id) => st.data.projects.find((p) => p.project_id === id);
  ok('约束源项目标记 kind=self 且状态 no_block', row('p_self')?.kind === 'self' && row('p_self')?.status === 'no_block');
  ok('临时目录项目标记 kind=test', row('p_tmp')?.kind === 'test');
  ok('最新项目识别 latest', row('p_latest')?.status === 'latest' && row('p_latest')?.up_to_date === true);
  ok('落后项目识别 outdated', row('p_stale')?.status === 'outdated' && row('p_stale')?.block_version === 'deadbeef0000');
  ok('缺托管块识别 no_block', row('p_noblock')?.status === 'no_block');
  ok('无 AGENTS.md 识别 no_file', row('p_nofile')?.status === 'no_file');
  ok('目录缺失识别 no_dir', row('p_nodir')?.status === 'no_dir');
  ok('待同步统计只计普通项目（=4）', st.data.outdated === 4, `outdated=${st.data.outdated}`);
  ok('latest 统计按状态计数含 test 项目（=2）', st.data.latest === 2, `latest=${st.data.latest}`);
} finally {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
  try { fs.rmSync(fxRoot, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
process.exit(fail ? 1 : 0);
