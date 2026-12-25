// tests/constraints_smoke.mjs — 新项目 AGENTS.md 约束托管块回归（隔离临时目录，不写注册库）
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { initProjectConstraints, getConstraintsVersion, CONSTRAINTS_START, CONSTRAINTS_END } from '../server/src/core/constraints.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'db-constraints-'));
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
} finally {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
process.exit(fail ? 1 : 0);
