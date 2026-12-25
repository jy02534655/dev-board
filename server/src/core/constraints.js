// core/constraints.js — 项目注册时自动写入硬约束到 AGENTS.md + 创建配套文档骨架
//
// 机制：docs/项目硬约束.md 的「一 ~ 八」节写入 AGENTS.md 的托管块（带版本 hash 与标记），
//   - 无托管块：追加托管块（不覆盖块外自定义内容）；已有旧版手写章节也保留，由托管块提供最新权威版本
//   - 有托管块：版本变化时原地替换块内容，保持幂等
//   - 同步入口：syncConstraintsToRegisteredProjects() 把最新托管块写回已登记项目（可指定项目 / dry-run）
//   - 另创建 docs/需求台账.md / docs/验收清单.md 骨架（如不存在）

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { regAll } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HARD_CONSTRAINTS_PATH = path.resolve(__dirname, '../../../docs/项目硬约束.md');
const SELF_PROJECT_ROOT = path.resolve(__dirname, '../../..');

export const CONSTRAINTS_START = '<!-- dev-board:constraints:start -->';
export const CONSTRAINTS_END = '<!-- dev-board:constraints:end -->';
const BLOCK_RE = /<!-- dev-board:constraints:start -->[\s\S]*?<!-- dev-board:constraints:end -->/;
const SECTION_START = '## 一、门禁互斥';
const SECTION_END = '## 九、各项目落地位置';

// 骨架模板
const REQUIREMENT_LEDGER_TEMPLATE = `# 需求台账

> 本文件由 dev-board 项目注册时自动创建。需求录入走 dev-board「需求」页或 REST/MCP 接口。

## 补充需求

| 编号 | 标题 | 分类 | 依据文档 | 实现状态 | 验收编号 | 关联 bug/计划 |
| --- | --- | --- | --- | --- | --- | --- |
`;

const ACCEPTANCE_CHECKLIST_TEMPLATE = `# 验收清单

> 本文件由 dev-board 项目注册时自动创建。验收条目录入走 dev-board REST/MCP 接口。

## 1. 基础验收

| 编号 | 必须项 | 禁止项 | 验收方式 |
|---|---|---|---|
`;

// 从项目硬约束.md 提取「一 ~ 八」节（到「九、各项目落地位置」之前）
function extractConstraintSections() {
  if (!fs.existsSync(HARD_CONSTRAINTS_PATH)) return null;
  const raw = fs.readFileSync(HARD_CONSTRAINTS_PATH, 'utf-8');
  const startIdx = raw.indexOf(SECTION_START);
  const endIdx = raw.indexOf(SECTION_END);
  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) return null;
  return raw.slice(startIdx, endIdx).trimEnd();
}

export function getConstraintsVersion() {
  const sections = extractConstraintSections();
  if (!sections) return '';
  return crypto.createHash('sha256').update(sections).digest('hex').slice(0, 12);
}

function buildManagedBlock(sections, version) {
  return [
    CONSTRAINTS_START,
    '## 通用硬约束（dev-board 自动写入，请勿手改本块）',
    '',
    `> 版本：${version} ｜ 来源：dev-board \`docs/项目硬约束.md\`。`,
    '> 本块由 dev-board 维护；修改规则请改 dev-board 源文件后执行约束同步，不要直接编辑块内内容。',
    '',
    sections,
    CONSTRAINTS_END,
  ].join('\n');
}

function planAgentsUpdate(projectPath) {
  const sections = extractConstraintSections();
  if (!sections) return { error: '模板文件不存在或格式异常' };
  const version = getConstraintsVersion();
  const block = buildManagedBlock(sections, version);
  const agentsPath = path.join(projectPath, 'AGENTS.md');
  const fileExisted = fs.existsSync(agentsPath);
  const existing = fileExisted ? fs.readFileSync(agentsPath, 'utf-8') : '';
  const hasBlock = BLOCK_RE.test(existing);
  let next;
  if (hasBlock) {
    next = existing.replace(BLOCK_RE, block);
  } else if (fileExisted) {
    next = `${existing.trimEnd()}\n\n---\n\n${block}\n`;
  } else {
    next = `# AGENTS.md — ${path.basename(projectPath)} 项目约定\n\n> 适用范围：本仓库内所有人类与 AI 会话。开工前先读完本文件。\n\n---\n\n${block}\n`;
  }
  const changed = next !== existing;
  let action = 'unchanged';
  if (changed) {
    if (!fileExisted) action = 'created';
    else if (hasBlock) action = 'updated';
    else action = 'appended';
  }
  return { agentsPath, fileExisted, hasBlock, changed, next, action, version };
}

// 把通用约束章节写入项目 AGENTS.md（追加或按版本更新托管块；保留块外自定义内容）
export function writeConstraintsToAgents(projectPath) {
  const plan = planAgentsUpdate(projectPath);
  if (plan.error) return { written: false, reason: plan.error };
  if (!plan.changed) {
    return { written: false, unchanged: true, action: 'unchanged', path: plan.agentsPath, version: plan.version, has_block: plan.hasBlock };
  }
  fs.writeFileSync(plan.agentsPath, plan.next, 'utf-8');
  return {
    written: true,
    path: plan.agentsPath,
    created: !plan.fileExisted,
    action: plan.action,
    version: plan.version,
    has_block: true,
  };
}

// 创建 docs/需求台账.md 骨架
function ensureRequirementLedger(projectPath) {
  const docsDir = path.join(projectPath, 'docs');
  fs.mkdirSync(docsDir, { recursive: true });
  const ledgerPath = path.join(docsDir, '需求台账.md');
  if (fs.existsSync(ledgerPath)) return { created: false };
  fs.writeFileSync(ledgerPath, REQUIREMENT_LEDGER_TEMPLATE, 'utf-8');
  return { created: true, path: ledgerPath };
}

// 创建 docs/验收清单.md 骨架
function ensureAcceptanceChecklist(projectPath) {
  const docsDir = path.join(projectPath, 'docs');
  fs.mkdirSync(docsDir, { recursive: true });
  const checklistPath = path.join(docsDir, '验收清单.md');
  if (fs.existsSync(checklistPath)) return { created: false };
  fs.writeFileSync(checklistPath, ACCEPTANCE_CHECKLIST_TEMPLATE, 'utf-8');
  return { created: true, path: checklistPath };
}

// 主入口：为项目初始化约束和文档骨架
export function initProjectConstraints(projectPath) {
  if (!projectPath || typeof projectPath !== 'string') {
    return { errors: [{ field: 'path', message: '项目路径必填' }] };
  }
  if (!fs.existsSync(projectPath)) {
    return { errors: [{ field: 'path', message: `项目目录不存在：${projectPath}` }] };
  }

  const result = {
    agents_md: writeConstraintsToAgents(projectPath),
    requirement_ledger: ensureRequirementLedger(projectPath),
    acceptance_checklist: ensureAcceptanceChecklist(projectPath),
  };

  return { data: result };
}

// 把最新约束同步到已登记项目。
// - 不指定 projectIds 时：同步全部已登记项目，但跳过 dev-board 自身与系统临时目录下的测试项目
// - dryRun=true：只计算将发生的动作，不写入
export function syncConstraintsToRegisteredProjects({ projectIds = null, dryRun = false } = {}) {
  const version = getConstraintsVersion();
  if (!version) return { errors: [{ field: 'constraints', message: '模板文件不存在或格式异常' }] };

  let projects = [];
  try {
    projects = regAll('SELECT id, name, path FROM project ORDER BY created_at');
  } catch (e) {
    return { errors: [{ field: 'registry', message: e?.message || '读取项目注册表失败' }] };
  }
  const explicit = Array.isArray(projectIds) && projectIds.length > 0;
  const wanted = explicit ? new Set(projectIds.map(String)) : null;
  const tmpRoot = path.resolve(os.tmpdir()).toLowerCase();
  const results = [];

  for (const p of projects) {
    if (wanted && !wanted.has(p.id)) continue;
    const abs = path.resolve(p.path || '');
    if (!wanted) {
      if (abs.toLowerCase() === SELF_PROJECT_ROOT.toLowerCase()) continue;
      if (abs.toLowerCase().startsWith(tmpRoot + path.sep)) continue;
    }
    if (!p.path || !fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
      results.push({ project_id: p.id, name: p.name, path: p.path, action: 'skipped', reason: '项目目录不存在' });
      continue;
    }
    const plan = planAgentsUpdate(abs);
    if (plan.error) {
      results.push({ project_id: p.id, name: p.name, path: abs, action: 'skipped', reason: plan.error });
      continue;
    }
    if (dryRun) {
      results.push({ project_id: p.id, name: p.name, path: abs, action: plan.changed ? `would_${plan.action}` : 'unchanged', version: plan.version });
      continue;
    }
    const r = writeConstraintsToAgents(abs);
    results.push({
      project_id: p.id, name: p.name, path: abs,
      action: r.action || (r.written ? 'updated' : 'unchanged'),
      changed: !!r.written, version: r.version, has_block: r.has_block,
    });
  }

  if (explicit) {
    const found = new Set(results.map((r) => r.project_id));
    for (const id of wanted) {
      if (!found.has(id)) results.push({ project_id: id, action: 'skipped', reason: '项目未登记' });
    }
  }

  return {
    data: {
      version,
      dry_run: !!dryRun,
      total: results.length,
      changed: results.filter((r) => r.changed || String(r.action || '').startsWith('would_')).length,
      results,
    },
  };
}

// ─── 约束托管块状态盘点（约束管理模块，需求 REQ-CONSMGR-001） ───

// 解析单个项目 AGENTS.md 的托管块状态
// status: latest（版本一致）/ outdated（版本落后）/ no_block（无托管块或块内无版本行）/ no_file（无 AGENTS.md）
function readProjectBlockStatus(absPath, version) {
  const item = { has_block: false, block_version: null, status: 'no_file' };
  const agentsPath = path.join(absPath, 'AGENTS.md');
  if (!fs.existsSync(agentsPath)) return item;
  const m = BLOCK_RE.exec(fs.readFileSync(agentsPath, 'utf-8'));
  if (!m) return { ...item, status: 'no_block' };
  const vm = /版本：([0-9a-f]{12})/.exec(m[0]);
  if (!vm) return { ...item, status: 'no_block' };
  return { has_block: true, block_version: vm[1], status: vm[1] === version ? 'latest' : 'outdated' };
}

// 约束状态总览：权威版本 + 节标题 + 各项目托管块状态（只读，不写盘）
// projects 可注入（冒烟测试隔离用）；缺省读注册库，跳过 dev-board 自身与系统临时目录项目（与同步口径一致）
export function getConstraintsStatus({ projects = null } = {}) {
  const version = getConstraintsVersion();
  const sections = extractConstraintSections();
  if (!version || !sections) return { errors: [{ field: 'constraints', message: '模板文件不存在或格式异常' }] };
  const sectionTitles = sections.split(/\r?\n/).filter((l) => l.startsWith('## ')).map((l) => l.slice(3).trim());
  const tmpRoot = path.resolve(os.tmpdir()).toLowerCase();

  let list = projects;
  if (!list) {
    try {
      list = regAll('SELECT id, name, path FROM project ORDER BY created_at').filter((p) => {
        const abs = p.path ? path.resolve(p.path).toLowerCase() : '';
        return abs !== SELF_PROJECT_ROOT.toLowerCase() && !abs.startsWith(tmpRoot + path.sep);
      });
    } catch (e) {
      return { errors: [{ field: 'registry', message: e?.message || '读取项目注册表失败' }] };
    }
  }

  const results = list.map((p) => {
    const abs = p.path ? path.resolve(p.path) : '';
    const isSelf = !!abs && abs.toLowerCase() === SELF_PROJECT_ROOT.toLowerCase();
    const isTmp = !!abs && abs.toLowerCase().startsWith(tmpRoot + path.sep);
    const item = {
      project_id: p.id, name: p.name, path: p.path || '',
      kind: isSelf ? 'self' : (isTmp ? 'test' : 'normal'),
      has_block: false, block_version: null, status: 'no_dir', up_to_date: false,
    };
    if (!abs || !fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) return item;
    const st = readProjectBlockStatus(abs, version);
    item.has_block = st.has_block;
    item.block_version = st.block_version;
    item.status = st.status;
    item.up_to_date = st.status === 'latest';
    return item;
  });

  return {
    data: {
      version,
      section_titles: sectionTitles,
      total: results.length,
      latest: results.filter((r) => r.status === 'latest').length,
      outdated: results.filter((r) => r.kind === 'normal' && r.status !== 'latest').length,
      projects: results,
    },
  };
}
