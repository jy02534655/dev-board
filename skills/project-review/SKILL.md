---
name: project-review
description: dev-board 全栈项目评审技能（整合架构、代码细节、安全与 UI/UX 交互）。按 P0/P1/P2/P3 分级输出带文件行号、证据与修复建议的报告。触发词：评审当前项目、代码审查、代码评审、架构评审、UI 交互评审、通篇检测、P0/P1/P2/P3 分级、技术债审计。
---

# dev-board 全栈项目评审

## 1. 定位与硬边界

- **只读评审**：只读取源码、配置、文档与测试结果，输出问题与建议；**不得**修改业务代码、直接改 `.dev-board/*.db`、绕过 REST/MCP 改台账数据，也不得在评审中顺手"修一下"。
- **结论可追责**：每条发现必须给出 `文件:行号`（或可复现的命令）+ 具体影响 + 可操作建议；没有证据的猜测一律放进「待确认问题」，不得写成确定结论。
- **与项目约束衔接**：评审中发现的问题如要落地修复，须先按 `AGENTS.md` 登记需求/Bug，再走计划→测试记录闭环；评审本身不替代台账。
- **门禁与真实库安全**：评审过程中如需验证（构建/回归），须先过 `AGENTS.md` 的「运行前检查」：确认无门禁在跑、端口未占用；回归只能用隔离临时项目，真实项目库零写入。评审默认不运行任何写操作命令。

## 2. 评审流程（五步）

### Step 0 — 确认范围
明确本次是全量通读，还是限定模块（如 `server/src/core/`、`web/src/views/plan/`、UI 交互专项）。全量评审按 Step 1→5 依次执行；专项评审只加载对应参考文件。

### Step 1 — 建立项目事实
先读取事实，不凭印象下结论：
- `AGENTS.md`（含托管硬约束）、`docs/项目硬约束.md`、`docs/数据模型.md`
- `server/package.json`、`web/package.json`、`web/vite.config.js`、路由与入口文件
- `docs/项目通篇检测报告-*.md`（如存在）：仅作**历史线索**，逐条复核当前是否已修复，禁止照抄
- 目录树与文件规模：`find <dir> -type f | sort`、`wc -l <files> | sort -nr | head -30`
- 最近的 `git log --oneline -10` 与 `git status --short`（判断改动范围与在途工作）

### Step 2 — 只读扫描取证
按 `references/project-profile.md` 中的只读命令清单扫描热点（大文件、长函数、重复片段、循环依赖、`v-html`、`JSON.parse`、`spawn/exec`、SQL 拼接、硬编码、TODO/FIXME、i18n 键、未使用导入等）。扫描结果只是线索，必须回到源码上下文确认后才算发现。

### Step 3 — 分域审查
按职责分四域逐项检查，避免在同一处代码上重复做全维度扫描：

1. **项目结构 / 架构** → 加载 `references/architecture-review.md`
2. **代码细节** → 加载 `references/code-review.md`
3. **安全专项** → 加载 `references/security-review.md`
4. **UI 与交互** → 加载 `references/ui-review.md`，并对照 `web/src/views/*`、`web/src/components/*`、`web/src/composition/*`

同时用 `references/project-profile.md` 核对 dev-board 的项目约定（校验层、闭环、弹窗、迁移、i18n、令牌、Python 同步、进程内队列等）是否被违反。

### Step 4 — 合并、定级、复核
- **同一根因合并**：同一文件同一根因只保留一条主发现，在 `Dimension` 中列出涉及维度；同一模式跨多文件合并为一条模式级发现并列出代表性位置。
- **就高不就低**：跨维度同一根因取最高严重级别；置信度不足的降级或移入「待确认问题」。
- **二次复核**：对每条 P0/P1 再读一次相关代码（含调用方与被调方），确认不是误报；对性能/复杂度类结论尽量给出量化证据（行数、chunk 体积、扫描命中数）。
- **不把风格偏好当问题**：自动化 lint/format 能稳定捕获的格式问题不作为人工评审主发现。

### Step 5 — 输出报告
默认在对话输出完整报告；用户要求落盘时按 `references/report-template.md` 写入 `docs/review/review-YYYY-MM-DD-HHmm.md`。开头必须「结论先行」，随后按 P0→P3 排列，最后给修复顺序建议。

## 3. 五轴收敛与架构/UX 评分

结论用五轴收敛：**正确性、可维护性、接口与契约、用户体验、验证覆盖**。另外两张必备评估表见模板：

- 架构评估：内聚、耦合、扩展性、可测试性、可运维性（含依赖方向与循环依赖结论）
- UI/UX 评估：Nielsen 10 条可用性启发式逐项评分 + Top 5 优先级问题

## 4. P0~P3 分级定义与映射

| 级别 | 定义 | dev-board 典型例子 | 源技能级别映射 |
|---|---|---|---|
| **P0 阻塞** | 数据丢失/损坏、安全漏洞、崩溃或整页白屏、核心闭环失效 | 越权访问其他项目库、路径穿越读写任意文件、命令注入、SQL 注入、令牌/密钥泄露、转需求/完成门槛被绕过、真实库被误写 | CRITICAL / Blocker / 🔴高（用户无法完成任务） |
| **P1 高风险** | 功能缺陷、边界/空值引发 500、竞态、明显性能瓶颈、核心路径无测试或强耦合阻碍改动 | 未校验外部输入导致异常、`managers.js` 级别巨石导致频繁回归、脚本队列竞态、首屏超大 chunk、REST/MCP 语义不一致 | HIGH / Critical / 🟠高 |
| **P2 可维护性** | 重复代码、复杂度与命名、错误提示、非关键性能、UI 状态/一致性缺口 | 多个列表页重复筛选逻辑、函数超长/深嵌套、loading/empty/error 缺失、i18n 中英不同步、移动端溢出 | MEDIUM / Warning / 🟡中 |
| **P3 建议** | 风格、注释、微优化、可选重构 | 命名微调、注释补充、小范围抽取、冗余样式 | LOW / Suggestion / Info / 🔵低 |

每条发现附置信度：`确证`（源码/命令直接证明）｜`高概率`（有明确迹象但缺运行时验证）｜`待确认`（放入待确认问题，不计入分级数量）。

## 5. 参考文件索引

| 文件 | 内容 |
|---|---|
| `references/project-profile.md` | dev-board 技术栈、真实目录、项目约定核查点、只读扫描命令、历史热点复核清单 |
| `references/architecture-review.md` | 分层/模块边界/依赖方向/循环依赖/耦合/重复代码/扩展性检查清单与架构评估 |
| `references/code-review.md` | 命名/长度/复杂度/错误处理/空值/边界/安全/性能/测试覆盖缺口清单 |
| `references/security-review.md` | 针对 Express + SQLite + 令牌 + spawn + Markdown 渲染的安全审计清单 |
| `references/ui-review.md` | UI 代码（设计系统/组件/响应式/状态）+ Nielsen 10 条交互启发式 |
| `references/report-template.md` | P0~P3 统一报告模板与修复顺序建议格式 |
