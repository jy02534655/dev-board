// core/constraints.js — 项目注册时自动写入硬约束到 AGENTS.md + 创建配套文档骨架
//
// 功能：
//   1. 把 dev-board docs/项目硬约束.md 的「一、门禁互斥」「二、调试排队」「三、检查清单」「四、闭环」四节
//      写入项目 AGENTS.md（已有则跳过，不覆盖已有内容）
//   2. 创建 docs/需求台账.md 骨架（如不存在）
//   3. 创建 docs/验收清单.md 骨架（如不存在）
//   4. 返回写入结果摘要

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HARD_CONSTRAINTS_PATH = path.resolve(__dirname, '../../../docs/项目硬约束.md');

// 骨架模板
const REQUIREMENT_LEDGER_TEMPLATE = `# 需求台账

> 本文件由 dev-board 项目注册时自动创建。需求录入走 dev-board「需求」页或 REST/MCP 接口。

## 需求

| 编号 | 标题 | 分类 | 依据文档 | 实现状态 | 验收编号 | 关联 bug/计划 |
| --- | --- | --- | --- | --- | --- | --- |
`;

const ACCEPTANCE_CHECKLIST_TEMPLATE = `# 验收清单

> 本文件由 dev-board 项目注册时自动创建。验收条目录入走 dev-board REST/MCP 接口。

## 1. 基础验收

| 编号 | 必须项 | 禁止项 | 验收方式 |
|---|---|---|---|
`;

// 判断 AGENTS.md 是否已有通用约束章节（按关键词检测，避免重复写入）
function hasConstraintSections(agentsMd) {
  const keywords = ['门禁互斥', '调试排队', '需求 → 计划 → 测试记录闭环', '需求→计划→测试记录闭环'];
  return keywords.some((kw) => agentsMd.includes(kw));
}

// 从项目硬约束.md 提取四节内容
function extractConstraintSections() {
  if (!fs.existsSync(HARD_CONSTRAINTS_PATH)) {
    return null;
  }
  const raw = fs.readFileSync(HARD_CONSTRAINTS_PATH, 'utf-8');
  // 提取「一、门禁互斥」到「五、各项目落地位置」之前的内容
  const startMarker = '## 一、门禁互斥';
  const endMarker = '## 五、各项目落地位置';
  const startIdx = raw.indexOf(startMarker);
  const endIdx = raw.indexOf(endMarker);
  if (startIdx === -1 || endIdx === -1) {
    return null;
  }
  return raw.slice(startIdx, endIdx).trimEnd();
}

// 把通用约束章节追加到项目 AGENTS.md
function writeConstraintsToAgents(projectPath) {
  const agentsPath = path.join(projectPath, 'AGENTS.md');
  const sections = extractConstraintSections();
  if (!sections) {
    return { written: false, reason: '模板文件不存在或格式异常' };
  }

  let existing = '';
  let fileExisted = false;
  if (fs.existsSync(agentsPath)) {
    fileExisted = true;
    existing = fs.readFileSync(agentsPath, 'utf-8');
  }

  if (hasConstraintSections(existing)) {
    return { written: false, reason: 'AGENTS.md 已包含通用约束章节，跳过' };
  }

  // 构建追加内容
  let appendText = '';
  if (fileExisted) {
    appendText = `\n\n---\n\n## 通用硬约束（dev-board 自动写入）\n\n> 以下章节由 dev-board 项目注册时自动写入，通用原文见 dev-board \`docs/项目硬约束.md\`。\n\n${sections}\n`;
  } else {
    // AGENTS.md 不存在，创建新文件
    appendText = `# AGENTS.md — ${path.basename(projectPath)} 项目约定\n\n> 适用范围：本仓库内所有人类与 AI 会话。开工前先读完本文件。\n\n---\n\n${sections}\n`;
  }

  fs.writeFileSync(agentsPath, existing + appendText, 'utf-8');
  return { written: true, path: agentsPath, created: !fileExisted };
}

// 创建 docs/需求台账.md 骨架
function ensureRequirementLedger(projectPath) {
  const docsDir = path.join(projectPath, 'docs');
  fs.mkdirSync(docsDir, { recursive: true });
  const ledgerPath = path.join(docsDir, '需求台账.md');
  if (fs.existsSync(ledgerPath)) {
    return { created: false };
  }
  fs.writeFileSync(ledgerPath, REQUIREMENT_LEDGER_TEMPLATE, 'utf-8');
  return { created: true, path: ledgerPath };
}

// 创建 docs/验收清单.md 骨架
function ensureAcceptanceChecklist(projectPath) {
  const docsDir = path.join(projectPath, 'docs');
  fs.mkdirSync(docsDir, { recursive: true });
  const checklistPath = path.join(docsDir, '验收清单.md');
  if (fs.existsSync(checklistPath)) {
    return { created: false };
  }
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
