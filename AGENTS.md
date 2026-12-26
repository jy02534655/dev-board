# AGENTS.md — dev-board 项目约定（开工前必读）

> 适用范围：本仓库内所有人类与 AI 会话。开工前先读完本文件。
> 本文件是「每个项目一份」的规则入口之一；硬约束原文见 `docs/项目硬约束.md`。**新项目登记进 dev-board 时自动把通用约束章节写入项目 AGENTS.md（见 §6），无需手工复制。**

---

## 1. 项目定位与数据边界

- 需求 / 计划 / Bug / 测试脚本 / 资料的可视化管理工具，**只注册和调用**测试脚本，不负责写脚本。需求台账是独立一级入口（排在计划之前），实现状态由关联计划 + 测试记录派生。
- 后端 Express + SQLite（`node:sqlite`），默认只监听 `127.0.0.1:5180`；前端 Vue 3 + Element Plus，默认 `5175`。
- **每个项目一个本地库**：`<项目路径>/.dev-board/dev-board.db`，附件在 `.dev-board/uploads/`；`server/data/registry.db` 只存项目登记表。
- 资料的源文件是项目内 Markdown：`doc` 落盘 `.md`，`acceptance` 回写 `docs/验收清单.md`，`requirement` 回写 `docs/需求台账.md`。**不要直接改派生表**，走 REST / MCP 接口由 `core/libraryWrite.js` 回写源文件再同步。
- 目标项目的数据不在本仓库 git 内；改真实库前先备份，回归一律用隔离临时项目。

---

## 2. 硬约束（强制，违反视为未完成）

### 2.1 门禁互斥：先查有没有门禁在跑，有就等待或跳过

- **通过 dev-board 触发脚本**（`run_script` / `POST /api/test-runs/run/:scriptId`）时，服务端已内置互斥：
  - 同一脚本已在运行或排队 → 返回 `status=skipped`，本次不再起进程；
  - 同项目有别的脚本在运行 → 返回 `status=queued`，进入该项目 FIFO 队列，前一个结束后自动开始。
  - 拿到 `skipped` / `queued` 必须照实记录，**禁止绕过 dev-board 再手动起一份**。
- **直接跑命令**（`.temp/rest_regress.py`、`npm run build`、其它重负载脚本）前，先查 `GET /api/test-runs?status=running`（或本项目的 `.dev-board` 库中 `test_run.status in ('running','queued')`）；有则等待或跳过，并写明原因。
- 禁止：并发跑两份回归 / 两份构建；运行期间重启服务或清理 `.temp` 产物；靠换端口、改脚本名绕过去重。

### 2.2 调试排队：多会话禁止同时启动程序

- 同一时间只允许一个会话启动“程序类”操作：`npm start`、`npm run dev`、`npm run build`、MCP server、回归脚本、无头 Chrome 冒烟。
- **不要自动启动 / 重启前后端服务**：由用户手动 `start.bat` 或 `npm start`；验证需要独立实例时用临时端口（如 `PORT=5183`）并在验证后关闭，不碰用户正在用的 5180 / 5175。
- 端口或进程已被占用 → 复用或排队等待，**禁止无提示 kill 别人的进程**；确需独占时用 `.dev-board/locks/<用途>.lock`（会话标识 + PID + 时间），用完即删，超 6 小时视为残留。
- 禁止多会话同时跑无头 Chrome / Playwright 冒烟、同时跑两份 `npm run build`。

### 2.3 结果记录要求

- 被跳过 / 排队 / 等待的检查，必须在交付说明或测试记录里写清楚“跳过了什么、为什么、等了多久”，**不得写成通过**。
- `test_run` 的 `skipped` / `queued` 状态是真实结论，不要手工改成 `passed`。

### 2.4 转需求标识（强制）

- Bug 状态改为 `transferred`（转需求）时，必须填写 `plan_id` 指向承接需求计划；该 Bug 视为「转需求 Bug」。
- **Bug 侧**：转需求 Bug 必须有明确标识——卡片/详情展示「转需求」徽标，并展示关联需求计划的完成状态（`plan.status`：规划中 / 进行中 / 已完成 / 已归档），让用户一眼看出需求是否已落地。
- **计划侧**：凡是被转需求 Bug 指向的计划（`bug.status='transferred' AND bug.plan_id=plan.id`），其卡片与详情必须标识「由 Bug 转需求」及转来的 Bug 数量，不得与普通计划混同。
- 需求完成状态以计划 `status` 为准（`done` 即视为完成）；计划状态变更后，Bug 侧展示的需求状态随之更新。
- 转需求标识只增不改：不得把「转需求」标识隐藏或改成普通 Bug；也不得为未转需求的 Bug 伪造该标识。

### 2.5 需求 → 计划 → 测试记录闭环（强制）

- **需求先行**：任何功能改动都算需求——包括 UI 修复、按钮/loading 体验优化、错误提示改进、菜单调整，一律先登记需求（`docs/需求台账.md` 或 REST 录入）再写代码，不得以「改动太小」为由跳过。新计划必须关联至少 1 条需求（`requirement_ids`）；未关联需求的新计划会被 `createPlan` 拒绝。需求先登记在 `docs/需求台账.md`（走 REST/MCP 写回），不要先建计划再补需求。
- **计划承接**：创建/调整计划后，需求台账「关联 bug/计划」列必须出现该计划编号；通过 REST/MCP 创建计划时服务端自动写回，手工改库不算。
- **完成门槛**：计划 `status=done` 前必须有非空 `config.test_cases`、至少 1 条关联需求、至少 1 条 `test_run`（`plan_id` 指向该计划，`status=passed`，脚本执行或人工验证均可）。门槛未过返回 400，不得绕过接口直接改库。
- **测试用例前置**：创建计划时必须同时登记对应的测试用例（`config.test_cases` 至少 1 条），dev-board 会拒绝缺测试用例的新计划（与「必须关联需求」同级门槛）；不得先建空计划后补。
- **测试脚本入库**：新写的测试脚本必须登记进 dev-board 测试脚本注册表（`POST /api/scripts` / MCP `register_script`，落项目库 `script` 表），写清名称、类型、执行命令、功能说明（测什么、前置依赖、产物位置、注意事项）、参数、超时、门控与标签；并通过 `POST /api/links` / MCP `link_script` 关联对应计划或 Bug（`source_type=plan|bug`）。只把脚本文件写进仓库、未在 dev-board 注册并关联的，视为脚本未入库、闭环未完成；计划 `done` 前其测试脚本必须已入库且能经 dev-board 触发执行。脚本文件与注册信息随改动一并提交入库。
- **测试记录**：跑脚本走 `run_script` / `POST /api/test-runs/run/:scriptId`；没有脚本可跑的计划用 `POST /api/plans/:id/verify` 或 MCP `record_plan_verification` 记录人工验证。`skipped` / `queued` 如实保留，不得改成 `passed`。
- **缺口查询**：`GET /api/requirements?gap=...`、`GET /api/plans?gap=...`；需求派生状态由关联计划状态 + 测试记录计算，`impl_status` 仅作人工备注。
- 完整规则原文见 `docs/项目硬约束.md` 第四节；新项目登记时必须把该节复制到项目 `AGENTS.md`。

### 2.6 问题 / 评审 / 修复必须录入 Bug 台账（强制）

- 任何安全评估、代码评审、用户反馈、验收或回归发现的问题，只要形成可验证的问题项，必须录入本项目的 dev-board Bug 台账：未修复记 `open`，已修复并验证通过后更新为 `fixed`。
- 每条 Bug 必须写清 `title / type / severity / status / description`（现象、根因、影响）；`source` 写来源（报告路径 + 章节、commit 哈希或会话任务）；已修复项在 `fix_info` 写修复日期、涉及文件、验证命令与真实结果。
- 没有对应 Bug 记录、或状态/修复证据未更新的评审修复，不得宣称完成；交付说明必须列出关联 Bug 编号。
- 不得绕过接口直接改库或伪造证据；AI 通过 dev-board REST / MCP（`create_bug` / `update_bug`）维护。

### 2.7 代码提交：完成计划 / 修复 Bug 后直接提交（强制）

- 完成计划（测试门槛通过）或修复并验证通过 Bug 后，**无特殊情况直接 `git add` + `git commit`，无需逐次请示**；commit message 写明关联的计划 / Bug 编号（如 `plan-12`、`bug-34`）与改动摘要。
- 例外（先说明原因再处理）：必需验证被跳过 / 排队或测试未通过、改动无法与其它任务干净拆分、涉及密钥或敏感信息、目标目录不是 git 仓库、用户明确要求暂缓 / 自行提交。
- 提交后把 commit 哈希写入交付说明或 `fix_info`；未经授权不 push 远端。原文见 `docs/项目硬约束.md` 第八节。

### 2.8 开工前强制检查（改代码前必过）

- **用户反馈 / 评审 / 验收发现的问题**：先建 Bug（`open`），再改代码；修复验证后更新为 `fixed`。
- **任何功能改动（含 UI 微调、按钮样式、间距调整、错误提示改进、枚举值补全）**：先录需求，再写代码。**没有「改动太小可以不录」的例外。**
- **Bug 与需求的关系**：用户反馈的问题先走 Bug 流程；如果修复涉及功能改动（新增枚举值、新接口、新 UI 入口等），再补录需求并建计划。Bug 先行，需求随后——两者不互相替代。
- **闭环顺序**：录需求 → 建计划（含测试用例）→ 开发 → 执行测试 → 更新状态（计划 `done` + 测试记录 `passed`）。每一步都有 dev-board 接口留痕，不得跳过。
- **自检**：改代码前问自己——"这个改动录 Bug 了吗？录需求了吗？" 两个都没录 → 先录再改。
- 原文见 `docs/项目硬约束.md` 第九节。

---

## 3. 改动规范

1. 写操作必须经过 `core/validation.js`（REST 与 MCP 共用），未知字段、非法枚举一律拒绝；新枚举要同步 `schemas.js`、`db.js`、前端 i18n。
2. 列表接口不传 `page`/`limit` 返回全部（避免 AI 被静默截断），传了才分页。
3. 前端编辑弹窗统一用 `compositionDialogForm` + `submitDialogForm`（保存后关窗并刷新），编辑必须带 `id`。
4. 数据库结构变更走 `db.js` 的平滑 `ALTER` 迁移，老库启动时自动补齐；不要手改 `.dev-board/dev-board.db` 结构。
5. 注释、文档、i18n 保持中文主文案（en 同步补齐），不要在 i18n 文案里写会被 vue-i18n 当插值的字面花括号。

## 4. 验证（改完必跑，按门禁互斥串行执行）

```powershell
cd web && npm run build            # 前端构建
cd server && npm test              # 自动起临时端口 5199 + 临时数据，依次跑：编码守卫单测 / REST 全链路回归 / 门禁互斥排队 / 执行闭环增强 / 修复项回归 / 令牌鉴权冒烟 / MCP 冒烟（可选 UI 冒烟）
```

- 回归脚本入库在 `tests/`，`tests/run_all.mjs` 为统一入口；单个脚本可单独运行（如 `node tests/fix_regress.mjs`）。新增回归脚本除落盘 `tests/` 并接入统一入口外，还须按 §2.5 登记进 dev-board 测试脚本注册表并关联对应计划 / Bug，脚本文件与注册信息一并提交。
- 不带令牌的回归服务仅用于隔离临时项目；令牌模式可用 `node tests/auth_smoke.mjs`（临时端口 5198）单独验证。
- 真实库（`E:\游戏\我的传奇\.dev-board\dev-board.db`）零写入是回归的硬要求。
- 交付前核对 Bug 台账：本次评审/修复项是否已创建或更新 Bug 记录，状态与 `fix_info` 是否与验证结果一致；未入库不得宣告完成。

---

## 6. 项目注册时自动写入约束（强制）

### 6.1 自动链路

新项目通过 dev-board 注册（`create_project` / `POST /api/projects`）时，**自动**执行：

1. 把 `docs/项目硬约束.md` 的「一 ~ 八」节（门禁互斥、调试排队、检查清单、需求→计划→测试记录闭环、问题/评审/修复必须录入 Bug 台账、约束规则变更同步、需求变更留痕联动、代码提交）写入项目 `AGENTS.md` 的托管块（带版本 hash 标记）；无托管块则追加，有托管块则按版本原地更新并保留块外自定义内容；
2. 创建项目 `docs/需求台账.md` 骨架（如不存在）；
3. 创建项目 `docs/验收清单.md` 骨架（如不存在）。

实现：`core/constraints.js` 的 `initProjectConstraints()`，由 `createProject()` 在注册后自动调用。

### 6.2 手动触发

已注册但 AGENTS.md 缺约束章节的项目，可手动补写：

- REST：`POST /api/projects/:id/init-constraints`
- MCP：`init_project_constraints` 工具（传 `project_id`）

### 6.3 AI 操作约定

- AI 新建项目后无需手工复制约束章节；注册接口已自动写入。
- 如项目 AGENTS.md 已有自定义内容，追加/更新托管块时只动 dev-board 托管块起止注释标记（<!-- dev-board:constraints:start --> 与 <!-- dev-board:constraints:end -->）之间，块外内容保留；托管块的当前内容与版本以 `docs/项目硬约束.md` 及约束同步结果为准，不要在本文件里再存一份副本。
- 资料库三表（doc/acceptance/requirement）的源 Markdown 是本体，骨架创建后仍需走 REST/MCP 接口写入内容。

### 6.4 约束规则变更必须同步到已关联项目（强制）

- `docs/项目硬约束.md` 是通用约束唯一权威；只要本文件或 `docs/项目硬约束.md` 中的通用约束发生变化，就必须评估已登记项目是否受影响。
- 对适用的已关联项目执行约束同步：REST `POST /api/projects/sync-constraints`（body `{ project_ids?, dry_run? }`）、MCP `sync_project_constraints`，或直接调用 `syncConstraintsToRegisteredProjects()`；同步后核对各项目 `AGENTS.md` 托管块版本号一致。
- 同步只替换托管块，不覆盖项目自定义章节；若项目有与通用规则冲突的自定义内容，必须在交付说明中列出并给出处理结论。
- 约束托管块状态盘点：`GET /api/projects/constraints-status`（只读；权威版本 + 各项目托管块状态，项目页「约束管理」入口）。
