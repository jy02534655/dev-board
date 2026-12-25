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

- **需求先行**：新计划必须关联至少 1 条需求（`requirement_ids`，来自需求台账）；未关联需求的新计划会被 `createPlan` 拒绝。需求先登记在 `docs/需求台账.md`（走 REST/MCP 写回），不要先建计划再补需求。
- **计划承接**：创建/调整计划后，需求台账「关联 bug/计划」列必须出现该计划编号；通过 REST/MCP 创建计划时服务端自动写回，手工改库不算。
- **完成门槛**：计划 `status=done` 前必须有非空 `config.test_cases`、至少 1 条关联需求、至少 1 条 `test_run`（`plan_id` 指向该计划，`status=passed`，脚本执行或人工验证均可）。门槛未过返回 400，不得绕过接口直接改库。
- **测试记录**：跑脚本走 `run_script` / `POST /api/test-runs/run/:scriptId`；没有脚本可跑的计划用 `POST /api/plans/:id/verify` 或 MCP `record_plan_verification` 记录人工验证。`skipped` / `queued` 如实保留，不得改成 `passed`。
- **缺口查询**：`GET /api/requirements?gap=...`、`GET /api/plans?gap=...`；需求派生状态由关联计划状态 + 测试记录计算，`impl_status` 仅作人工备注。
- 完整规则原文见 `docs/项目硬约束.md` 第四节；新项目登记时必须把该节复制到项目 `AGENTS.md`。

### 2.6 问题 / 评审 / 修复必须录入 Bug 台账（强制）

- 任何安全评估、代码评审、用户反馈、验收或回归发现的问题，只要形成可验证的问题项，必须录入本项目的 dev-board Bug 台账：未修复记 `open`，已修复并验证通过后更新为 `fixed`。
- 每条 Bug 必须写清 `title / type / severity / status / description`（现象、根因、影响）；`source` 写来源（报告路径 + 章节、commit 哈希或会话任务）；已修复项在 `fix_info` 写修复日期、涉及文件、验证命令与真实结果。
- 没有对应 Bug 记录、或状态/修复证据未更新的评审修复，不得宣称完成；交付说明必须列出关联 Bug 编号。
- 不得绕过接口直接改库或伪造证据；AI 通过 dev-board REST / MCP（`create_bug` / `update_bug`）维护。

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

- 回归脚本入库在 `tests/`，`tests/run_all.mjs` 为统一入口；单个脚本可单独运行（如 `node tests/fix_regress.mjs`）。
- 不带令牌的回归服务仅用于隔离临时项目；令牌模式可用 `node tests/auth_smoke.mjs`（临时端口 5198）单独验证。
- 真实库（`E:\游戏\我的传奇\.dev-board\dev-board.db`）零写入是回归的硬要求。
- 交付前核对 Bug 台账：本次评审/修复项是否已创建或更新 Bug 记录，状态与 `fix_info` 是否与验证结果一致；未入库不得宣告完成。

---

## 6. 项目注册时自动写入约束（强制）

### 6.1 自动链路

新项目通过 dev-board 注册（`create_project` / `POST /api/projects`）时，**自动**执行：

1. 把 `docs/项目硬约束.md` 的「一 ~ 六」节（门禁互斥、调试排队、检查清单、需求→计划→测试记录闭环、问题/评审/修复必须录入 Bug 台账、约束规则变更同步）写入项目 `AGENTS.md` 的托管块（带版本 hash 标记）；无托管块则追加，有托管块则按版本原地更新并保留块外自定义内容；
2. 创建项目 `docs/需求台账.md` 骨架（如不存在）；
3. 创建项目 `docs/验收清单.md` 骨架（如不存在）。

实现：`core/constraints.js` 的 `initProjectConstraints()`，由 `createProject()` 在注册后自动调用。

### 6.2 手动触发

已注册但 AGENTS.md 缺约束章节的项目，可手动补写：

- REST：`POST /api/projects/:id/init-constraints`
- MCP：`init_project_constraints` 工具（传 `project_id`）

### 6.3 AI 操作约定

- AI 新建项目后无需手工复制约束章节；注册接口已自动写入。
- 如项目 AGENTS.md 已有自定义内容，追加/更新托管块时只动 `<!-- dev-board:constraints:start -->
## 通用硬约束（dev-board 自动写入，请勿手改本块）
Version: e717afee12a7

## 一、门禁互斥：先查是否已有门禁在跑，有就等待或跳过

**门禁**指一切会长时间占用 CPU / Godot / 端口 / 日志目录的检查：`check_all.cmd`、`check_static.cmd`、GUT、E2E、UI 截图基线、soak，以及 dev-board 里注册的测试脚本。

跑门禁前必须做：

1. **通过 dev-board 触发**（MCP `run_script` / `POST /api/test-runs/run/:scriptId`）：服务端已内置互斥，不要绕过。
   - 同一脚本已在运行或排队 → 返回 `status=skipped`，本次不再起进程；
   - 同项目有别的脚本在运行 → 返回 `status=queued`，进入该项目 FIFO 队列，前一个结束后自动开始；
   - 拿到 `skipped` / `queued` 就照实记录，**不要绕过 dev-board 再手动起一份**。
2. **直接跑命令**（在项目目录里）：先查证据，再决定等待还是跳过。
   - `我的传奇`：`reports/latest/.gate.lock` 是否存在（存在即另一个门禁在跑；超过 6 小时视为残留，可接管）；
   - dev-board：`GET /api/test-runs?status=running`，或 `tasklist /FI "IMAGENAME eq Godot*"`。
   - 有门禁在跑 → **等待**（轮询上述证据，直到锁/记录消失）或**本次跳过**（在计划 `checklists.md` / 测试记录里写明“因另一门禁在跑而跳过”）。
3. **禁止**：并发跑两个门禁；门禁运行期间重启服务、清理日志或产物目录；改脚本名 / 换端口绕过去重；kill 别人的门禁进程（确认是超龄残留才可接管）。

## 二、调试排队：多会话禁止同时启动程序

同一时间、同一项目只允许一个会话启动“程序类”操作：Godot 编辑器 / 游戏实例、`npm start` / `npm run dev`、构建 / 导出、soak / E2E、UI 截图基线、需要独占端口的工具。

1. **启动前先查**：端口（dev-board 后端 `5180`、前端 `5175`）、进程（Godot、node）、`.dev-board` 里 `status=running` 的记录。
2. **已在运行就复用**：不要重启，也不要另起一个实例；确需重启时先说明，并只停自己启动的那个进程。
3. **被别的会话占用就排队**：等它结束（轮询端口 / 进程 / 记录）或跳过，把“已排队 / 已跳过”写进本次记录。
4. **需要独占时加锁**：`.dev-board/locks/<用途>.lock`（内容：会话标识、PID、开始时间），用完立即删除；锁超过 6 小时视为残留可接管。

**禁止**：多会话同时跑 Godot / soak / E2E；同时起两个 dev server；无提示 kill 别人的进程；把“没排上队”写成“跑过”。

## 三、检查清单（跑门禁 / 启动程序前逐条过）

- [ ] 这门禁 / 程序是不是已经有人在跑？（锁文件、running 记录、进程、端口）
- [ ] 在跑的是我自己刚起的，还是别人的？（别人的 → 排队或跳过）
- [ ] 我要用的端口 / 引擎实例是否已被占用？
- [ ] 结果里是否写清了“排队 / 跳过 / 等待了多久”？

## 四、需求 → 计划 → 测试记录闭环（强制）

**没有需求不建计划；没有测试用例与通过的测试记录，计划不得标记完成。**

1. **需求先行**：新增开发计划前，必须先在需求台账登记需求（项目 `docs/需求台账.md`，或 dev-board「需求」页录入）。创建计划时必须关联至少 1 条需求编号；dev-board 会拒绝未关联需求的新计划。
2. **计划承接**：计划创建后，需求台账的「关联 bug/计划」列必须出现该计划编号。通过 dev-board 创建计划时服务端自动写回；手工建计划必须自行补链。
3. **测试用例**：计划 `config.test_cases` 至少 1 条。没有测试用例的计划不得标记 `done`。
4. **测试记录**：每次完成计划、里程碑或门禁，必须通过 dev-board 跑测试脚本，或记录计划级人工验证，落一条 `test_run`（`plan_id` 指向该计划）。计划标记 `done` 前必须有至少 1 条 `status=passed` 的记录。
5. **如实记录**：被跳过 / 排队 / 等待的检查必须写清原因，不得写成通过；不得手工修改 `test_run.status`，也不得直接改 `.dev-board` 库伪造记录。
6. **闭环查询**：`GET /api/requirements?gap=no_plan|no_test_case|no_test_record|no_pass|no_acceptance|done_without_pass`、`GET /api/plans?gap=no_requirement|no_test_case|no_test_record|no_pass|last_run_failed`。需求实现状态由关联计划状态 + 测试记录派生，`impl_status` 只作人工口径备注；**最近一次测试失败即判「测试未通过」**（历史通过不算），人工归档的需求固定为「已归档」。
7. **一致性**：删除计划必须同时清理需求台账里对该计划的引用（dev-board 已自动处理）；资料同步重建派生表时必须保留 `archived / verified_at / ai_opinion` 三列，否则归档与核验状态会被冲掉。

## 五、问题 / 评审 / 修复必须录入 Bug 台账（强制）

**任何评审、安全评估、用户反馈、验收或回归发现的问题，只要形成可验证的问题项，就必须在项目 dev-board 的 Bug 台账里有记录。**

1. **录入时机**：发现问题时先建 Bug（`open`）；修复并验证通过后更新为 `fixed`。不允许只改代码、只在报告里写结论而不建 Bug。
2. **必填信息**：`title`、`type`、`severity`、`status`、`description`（现象 / 根因 / 影响）；`source` 写明来源（报告路径 + 章节、commit 哈希或会话任务）；已修复项在 `fix_info` 写清修复日期、涉及文件、验证命令与真实结果。
3. **完成定义**：没有对应 Bug 记录（或状态 / 修复证据未更新）的评审修复不得宣称完成；交付说明必须列出关联 Bug 编号。
4. **如实记录**：未修复的保持 `open`；未运行或被跳过的验证按本文件第三节要求写明，不得把未验证写成 `fixed`。
5. **AI 会话**：开工前查看相关 Bug 台账；收工前通过 dev-board REST / MCP（`create_bug` / `update_bug`）补录或更新，不要直接改库。

## 六、约束规则变更同步（强制）

1. **唯一权威**：通用约束以 dev-board `docs/项目硬约束.md` 为准；各项目 `AGENTS.md` 中的托管块由 dev-board 维护，使用带版本号的 dev-board constraints 起止注释标记包裹，块内不要手改。
2. **变更后必须评估并同步**：本文件或 dev-board 通用约束更新后，必须评估哪些已登记项目受影响；对适用的已关联项目执行约束同步（REST `POST /api/projects/sync-constraints`、MCP `sync_project_constraints` 或 managers 的同步入口），把新版本托管块写回各项目 `AGENTS.md`。
3. **保留自定义内容**：同步只替换托管块，不覆盖块外内容；各项目可保留自己的项目特有规则，但不得与通用硬约束冲突。
4. **同步后核验**：确认各项目 `AGENTS.md` 托管块版本号一致；未同步或暂不适用的项目要在交付说明里写明原因。

## 七、需求变更必须留痕并联动（强制）

**需求内容或验收口径发生变更时：先留痕，再联动计划测试用例与验收口径，最后重跑测试。**

1. **留痕**：需求台账条目的标题 / 状态 / 依据 / 实现备注 / 验收编号 / 关联等字段变更、验收清单条目的必须项 / 禁止项 / 验收方式变更，以及归档 / 取消归档 / 人工核验 / AI 意见落库等运维动作，都必须留下字段级变更记录（old→new、时间、动作），写项目库 `change_log` 表；派生表（requirement/acceptance）会被同步重建，变更历史不得只存在派生表里。查询走 REST `GET /api/requirements/:key/changes`、`GET /api/acceptance/:key/changes`、MCP `get_change_log`、需求详情页「变更记录」区块。
2. **联动**：需求内容变更后，其关联计划的 `config.test_cases` 与验收口径（`acceptance` / 验收清单条目）必须同步核对更新——行为变了测试用例必须跟着改，否则旧测试通过不代表新行为正确；只改需求不改计划测试用例的，视为闭环未完成。
3. **重测**：需求或验收口径变更后，旧测试记录保留作历史但不代表新行为，必须重跑测试产生新记录；派生状态自动反映（计划退回进行中或最新测试失败时，需求自动变「进行中 / 测试未通过」），不得手工改派生状态掩盖。
4. **如实留痕**：留痕由服务端写入点自动记录，不得手工补造或删除变更历史；无变更时不产生空记录。

---

<!-- dev-board:constraints:end -->` 之间，块外内容保留。
- 资料库三表（doc/acceptance/requirement）的源 Markdown 是本体，骨架创建后仍需走 REST/MCP 接口写入内容。

### 6.4 约束规则变更必须同步到已关联项目（强制）

- `docs/项目硬约束.md` 是通用约束唯一权威；只要本文件或 `docs/项目硬约束.md` 中的通用约束发生变化，就必须评估已登记项目是否受影响。
- 对适用的已关联项目执行约束同步：REST `POST /api/projects/sync-constraints`（body `{ project_ids?, dry_run? }`）、MCP `sync_project_constraints`，或直接调用 `syncConstraintsToRegisteredProjects()`；同步后核对各项目 `AGENTS.md` 托管块版本号一致。
- 同步只替换托管块，不覆盖项目自定义章节；若项目有与通用规则冲突的自定义内容，必须在交付说明中列出并给出处理结论。
