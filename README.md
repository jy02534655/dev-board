# dev-board

**需求 → 计划 → Bug → 测试脚本 → 测试记录 → 资料：一个跑在本机的闭环开发台账。**

`Vue 3` · `Element Plus` · `Express` · `SQLite` · `MCP Server（47 个工具）` · `纯本地，数据不出机`

本工具**只注册和调用**测试脚本，不负责编写脚本；人用界面，AI 用 MCP / REST——读写同一套数据和同一份校验。

它和普通看板不一样的地方在于：**状态是算出来的，不是手填的**。需求状态由「关联计划 + 最新一次测试记录」派生；计划要标完成，必须至少关联 1 条需求、有非空测试用例，并且有 1 条通过的测试记录。缺什么、卡在哪，「闭环缺口」直接列给你。

- **前端**：Vue 3 + Element Plus + Vue I18n（卡片式列表 + 模糊/分类/状态筛选）
- **后端**：Express + SQLite（Node 内置 `node:sqlite`），**每个项目一个本地库**
- **AI 接入**：MCP Server + 同语义 REST API 双通道，共用单一校验层与 JSON Schema 约束
- **定位**：本机使用（默认只监听 `127.0.0.1:5180`），项目数据只存本地、不提交 git

## 界面截图

| 需求：派生状态 + 闭环缺口 | 计划：来源需求 + 测试记录 |
|:---:|:---:|
| ![需求台账](docs/imges/需求.png) | ![计划管理](docs/imges/计划.png) |
| **Bug：状态 / 严重度 / 复现缩略图** | **测试脚本：功能说明 + 一键执行** |
| ![Bug 管理](docs/imges/bug.png) | ![测试脚本](docs/imges/测试脚本.png) |
| **测试记录：脚本执行 + 人工验证** | **资料：文档库 + 验收清单** |
| ![测试记录](docs/imges/测试记录.png) | ![资料库](docs/imges/资料.png) |
| **项目：卡片网格 + 状态统计** | **分类：分类管理** |
| ![项目](docs/imges/项目.png) | ![分类](docs/imges/分类.png) |
| **同步：进度弹窗 + 冲突解决** | **约束：硬约束管理** |
| ![同步](docs/imges/同步.png) | ![约束](docs/imges/约束.png) |
| **菜单：菜单管理** | **执行计划：执行确认** |
| ![菜单](docs/imges/菜单.png) | ![执行计划](docs/imges/执行计划.png) |
| **执行测试：测试执行** | |
| ![执行测试](docs/imges/执行测试.png) | |

## 核心特性

- **闭环驱动**：需求派生状态（未承接 / 已排期 / 进行中 / 部分完成 / 待测试 / 测试未通过 / 已实现 / 已归档）由关联计划与测试记录算出；`gap=` 直接筛出缺计划、缺用例、缺记录、未通过的条目。
- **人和 AI 同一套规则**：MCP Server（47 个工具）与 REST API 同语义，共用 `core/validation.js` + `core/schemas.js` 单一校验层，未知字段、非法枚举一律拒绝；列表不传分页参数就返回全部，避免 AI 被静默截断。
- **门禁互斥内置**：同项目脚本串行执行（默认并发 1）；同脚本重复触发返回 `skipped`，同项目其它脚本在跑则 `queued` 排队，超时记 `skipped`，不让多个会话同时把机器干卡。
- **源 Markdown 是权威**：文档、验收清单、需求台账先回写项目内源文件，再由唯一解析器重建派生表，失败自动回滚。
- **本地优先**：`<项目>/.dev-board/dev-board.db` 一项目一库，数据不进 git；Windows 双击 `start.bat`，一个窗口起前后端。

## 数据存储

| 数据 | 位置 | 是否进 git |
|---|---|---|
| 项目登记表（仅 `project` 表） | `server/data/registry.db` | 否（`.gitignore` 已忽略 `server/data/*.db*`） |
| 某项目的全部数据（计划/Bug/脚本/关联/测试记录/附件索引） | `<项目路径>/.dev-board/dev-board.db` | 否（目标项目 `.gitignore` 需包含 `.dev-board/`） |
| 附件文件 | `<项目路径>/.dev-board/uploads/` | 否 |
| 录入模板 / 计划 `config` 等配置数据 | JSON（接口返回 / 数据库 JSON 列） | — |

- 每个项目的数据**单独管理**：`project_id` 只用于库内标识，项目之间互不可见；换项目即换库。
- 删除项目只删登记表记录并关闭连接，**保留 `<项目>/.dev-board/`**，避免误删现场数据。
- 新建项目时会校验目录存在且未被登记，并立即创建 `.dev-board/`。

## 目录结构

```
dev-board/
├── docs/                # 需求、评审报告、迁移设计
├── server/              # 后端（Express + SQLite）
│   ├── src/
│   │   ├── core/        # db.js / validation.js / schemas.js / managers.js
│   │   ├── routes/      # REST 路由
│   │   └── mcp/         # MCP Server（stdio）
│   └── data/            # registry.db（仅项目登记表）
├── tools/               # migrate_legend_docs.py 等迁移工具
├── web/                 # 前端（Vue 3 + Element Plus）
└── tests/               # 回归脚本（run_all.mjs 统一入口；临时测试数据在 tests/.tmp-test-data/）
```

## 启动

**环境要求**：Node.js ≥ 22.5（数据层 `node:sqlite` 需要）与 Python 3（资料库验收/需求写入与全量同步由 `tools/sync_legend_library.py` 回写源 Markdown；回归脚本也使用 Python）。`start.bat` 会自动检查 `node` / `npm` / `python`。

**Windows 一键启动**：直接双击根目录 `start.bat`。脚本会自动检查 `node` / `npm` / `python`、按需安装前后端依赖，只在**一个窗口**内后台启动后端、前台运行前端（已运行的端口会自动跳过，避免重复启动）。启动后访问 `http://localhost:5175` 即可（后端 API 在 `http://127.0.0.1:5180`）；关闭这一个窗口即同时停止前后端。

手动启动（或需要覆盖端口时）：

后端（默认 `127.0.0.1:5180`，可用 `PORT` / `HOST` 覆盖）：

```powershell
cd server
npm install
npm start
```

> **暴露面与令牌**：默认只监听本机、无需令牌。若把 `HOST` 设为非本机地址（如 `0.0.0.0`），必须同时设置 `DEVBOARD_TOKEN`，否则拒绝启动；启用令牌后除 `GET /api/health` 公开外，所有读写接口（含 GET）均需携带令牌（`Authorization: Bearer <token>` / `?token=` / Cookie）。`GET /api/health` 会返回 `running` / `queued` 当前任务数。

前端（自动选可用端口，`/api` 代理到 5180）：

```powershell
cd web
npm install
npm run dev
```

## 硬约束（每个项目一份）

本机多会话并发是卡死电脑的主要来源。所有项目（`dev-board`、`我的传奇`，以及后续登记进来的项目）遵守同一条硬约束：原文见 `docs/项目硬约束.md`，各项目落在自己根目录的 `AGENTS.md`。

1. **门禁互斥**：跑门禁前先查是否已有门禁在跑，有就等待或跳过。经 dev-board 触发时服务端已内置——同一脚本返回 `skipped`，同项目其它脚本在跑返回 `queued` 排队；直接跑命令要先查锁/进程（`我的传奇` 为 `reports/latest/.gate.lock`，超过 6 小时视为残留）。
2. **调试排队**：同一时间同一项目只允许一个会话启动程序类操作（Godot 编辑器/游戏实例、`npm start` / `npm run dev`、构建/导出、soak/E2E、UI 基线）；已在运行就复用，被占用就排队或跳过，需要独占时用 `.dev-board/locks/<用途>.lock`（用完即删）。
3. **禁止**：并发跑门禁；运行期间清理日志/产物目录；多会话同时起引擎或两个 dev server；无提示 kill 别人的进程。被跳过或被排队的检查必须写明原因，**不得写成通过**。
4. **需求→计划→测试记录闭环**：新计划必须关联需求；计划完成前必须有测试用例与至少 1 条通过的测试记录。原文见 `docs/项目硬约束.md` 第四节。
5. **代码提交**：完成计划、修复 Bug 并验证通过后，无特殊情况直接 `git commit`（message 带计划 / Bug 编号），无需逐次请示。原文见 `docs/项目硬约束.md` 第八节。

新项目登记进 dev-board 时，把 `docs/项目硬约束.md` 的「一 ~ 八」节（门禁互斥、调试排队、检查清单、需求→计划→测试记录闭环、问题/评审/修复必须录入 Bug 台账、约束规则变更同步、需求变更留痕联动、代码提交）自动写入该项目 `AGENTS.md` 的托管块（`constraints.js` 的 `initProjectConstraints`，块外自定义内容保留）。

## 枚举与数据模型

- 计划：`status = planning | in_progress | done | archived`；`priority = P0 | P1 | P2 | P3`；`category` 为分类（如 `01-世界地图与NPC`）
- Bug：`status = open | in_progress | fixed | verified | closed | transferred | wont_fix | duplicate`；`severity = critical | high | normal | low`；`type` 为分类（界面/地图/NPC/…）
- Bug 额外字段：`type / actual / expected / code_location / source / related_bugs / fix_info / focus / focus_reason / raw_md`（`raw_md` 为原始 Markdown 章节原文，迁移时整段保留，详情页可展开查看，搜索 `q` 命中）
- **重点关注**：反复出现的 Bug 用 `focus=1` + `focus_reason` 标记，列表可只看重点关注
- `transferred` 必须有 `plan_id`（关联计划）
- 计划 `config`：`{ summary, acceptance, checklist[], test_cases[]（对象：用例字段或 {id,title,detail}）, configs{tables,note,raw}, docs{文件名: markdown}, linked_bugs[], source_dir, fields? }`
- 测试记录 `test_run`：`kind = script（脚本执行，默认） | manual（人工验证）`；`script_id` 可空（人工验证时为 NULL）；`bug_id`、`plan_id` 记录关联对象（关联计划删除时自动置空 `plan_id`）。老库启动/开库时自动补 `kind` 列并补齐 `test_run` 索引

完整表结构与 AI 直连 SQLite 的读写示例见 `E:\游戏\我的传奇\docs\DATA_SPEC.md`。

## 需求闭环口径

- **需求派生状态**：由关联计划状态 + 测试记录计算，不读手写 `impl_status`。
  - 无计划 → 未承接；计划全 planning → 已排期；有 in_progress → 进行中；部分 done、部分未开始 → 部分完成；
  - 计划全 done：最近一次测试失败 → 测试未通过（历史通过不算数，暴露回归）；有 passed → 已实现；有记录但无 passed → 测试未通过；无记录 → 待测试；计划全 archived → 已归档。
  - 人工归档（`archived=1`）优先于以上规则，固定显示「已归档」；归档计划不参与状态判断。
  - 台账里残留但库中已不存在的计划编号（计划被删）不计入承接计划，按「未承接」处理。
- **闭环缺口**：`no_plan`（无承接计划）、`no_test_case`（计划缺测试用例）、`no_test_record`（无测试记录）、`no_pass`（记录未通过）、`no_acceptance`（无验收编号）、`done_without_pass`（计划完成但未通过测试）；计划侧另有 `no_requirement`（未关联需求）与 `last_run_failed`（已完成但最新测试未通过）。
- **计划完成门槛**（`updatePlan` 转 `done` 时强制）：至少 1 条关联需求、`config.test_cases` 非空、至少 1 条 `test_run`（`plan_id` 指向该计划、`status=passed`，脚本或人工验证均可）。新计划创建时必须带 `requirement_ids`，且不能直接建为 `done`。
- **查询**：`GET /api/requirements?gap=...&derived=...&sort=closure`、`GET /api/plans?gap=...`；人工验证 `POST /api/plans/:id/verify`（`kind=manual`），互链 `PUT /api/plans/:id/requirements`。
- **统计与批量**：`GET /api/requirements/summary` 返回派生状态/缺口计数与 `stale_link_count`（服务端聚合，前端不再拉全量）；`POST /api/requirements/batch-archive`（`{keys, archived}`，逐条返回 `updated/failed`）；`POST /api/requirements/cleanup-links` 清理台账里指向已删计划/Bug 的编号并回写。
- **验收覆盖**：`GET /api/acceptance?coverage=covered|in_progress|failed|unlinked`，按「验收 → 需求 → 计划 → 测试记录」派生覆盖状态并返回 `coverage_counts`；验收编号支持 `A22`、`ELEM-1`、`A-CL-01` 这类带连字符写法。
- **完成后失败**：计划 `done` 且最新一次 `test_run` 为 `failed` 时，计划卡片显示「完成但最新测试未通过」、详情给提示并可一键重开为进行中（不自动改状态）。
- **验收编号缺口**：`GET /api/acceptance/gaps`（MCP `get_acceptance_gaps`）列出「需求写了验收编号、但验收清单里没有」的条目，区间写法按展开后的逐个编号判定、斜杠写法逐个判定；`python tools/acceptance_gap_report.py` 可生成 `reports/验收编号缺口.md`，同步后进资料库「测试报告」分类。
- **一致性**：删除计划时服务端会把需求台账「关联 bug/计划」列里的该计划编号一并清掉（`DELETE /api/plans/:id` 返回 `unlink.removed`）；`tools/sync_legend_library.py` 重建派生表时会保留 `archived / verified_at / ai_opinion` 这三列，不会被 Markdown 同步冲掉。
- 需求台账仍是唯一权威：计划↔需求互链写入 `docs/需求台账.md` 的「关联 bug/计划」列，再由 `tools/sync_legend_library.py` 刷新派生表；不要直接改 `.dev-board` 库。

## 查询与分页

所有列表接口（REST/MCP）统一支持：

- `project_id`：按项目过滤；省略则跨全部项目
- `q`：模糊查询（多关键词空格分隔 AND，跨列 OR，`%`/`_` 转义）
  - 计划搜索列：id / title / category / config
  - Bug 搜索列：id / title / description / actual / expected / code_location / source / steps / type / raw_md
  - 脚本搜索列：name / command / type / description（功能说明）
- `category`：计划按 `category`、Bug 按 `type` 过滤；脚本按 `type` 过滤
- 资料库筛选：文档 `category`、验收清单 `series`、需求台账 `kind`（requirement/pending/decision/anomaly）
- `status`、`priority`（计划）、`severity` / `focus`（Bug）
- `plan_id`（Bug）、`script_id` / `source_type` / `source_id`（关联）、`bug_id`（测试记录）；资料库三张表同样支持 `project_id`
- `page` / `limit`：**不传则返回全部**（避免 AI/MCP 被静默截断），传了才在 SQL 层分页；列表响应同时返回分页元数据 `page / page_size / total_pages / has_more / paginated`（保留 `data`/`list` 与 `total` 兼容旧调用方）

## AI 接入

- **REST**：`/api/projects`、`/api/plans`、`/api/bugs`、`/api/scripts`、`/api/links`、`/api/test-runs`、`/api/attachments`、`/api/files`（项目内图片只读预览）、`/api/templates/:entity`、`/api/docs`、`/api/acceptance`、`/api/requirements`、`/api/library/sync`（资料库支持 GET 查询 + POST/PUT 增改）
  - 列表返回 `{ success, data: [...], total, page, page_size, total_pages, has_more, paginated }`；单条 `GET /:id`；分类清单 `GET /plans/categories`、`GET /bugs/categories`、`GET /docs/categories`、`GET /acceptance/series`；状态计数 `GET /plans/status-counts`、`GET /bugs/status-counts`（返回 `{ total, counts }`，不含 status 过滤）
  - 校验失败返回 400 + `{ success: false, errors: [{field, message}] }`；未知字段、非法枚举一律拒绝
  - `/api` 下未匹配路由与未捕获异常均返回 JSON（不再有 HTML 500）
- **MCP Server**：`npm run mcp`（stdio），47 个工具，与 REST 共用 `core/managers.js` 校验与 `core/libraryWrite.js` 资料写入层：
  - 模板：`get_template`
  - 项目：`list_projects` / `create_project`
  - Bug：`list_bugs` / `get_bug` / `create_bug` / `update_bug`
  - 计划：`list_plans` / `get_plan` / `create_plan` / `update_plan` / `record_plan_verification`（创建计划必须带 `requirement_ids`；`list_plans` 支持 `gap=no_requirement|no_test_case|no_test_record|no_pass|last_run_failed`）
  - 脚本：`list_scripts` / `register_script` / `update_script` / `run_script`
  - 关联：`list_links` / `link_script` / `unlink_script`
  - 记录与验证：`list_test_runs`（支持 `kind / plan_id` 过滤）/ `verify_bug`（人工验证：写 `kind='manual'` 记录并推进 Bug 状态）
  - 资料库（文档/验收清单/需求台账）：`list_docs` / `get_doc` / `get_doc_categories` / `create_doc` / `update_doc`、`list_acceptance`（支持 `coverage=covered|in_progress|failed|unlinked`，返回 `coverage_counts`）/ `get_acceptance` / `get_acceptance_series` / `get_acceptance_gaps` / `create_acceptance` / `update_acceptance`、`list_requirements` / `get_requirement` / `create_requirement` / `update_requirement` / `get_requirement_summary` / `batch_archive_requirements` / `cleanup_requirement_links`、`sync_library`（`list_requirements` 支持 `gap` / `derived` / `sort=closure`）
  - 列表工具返回 `{ list, total, page, page_size, total_pages, has_more, paginated }`；`q / category / status / severity / focus / priority / page / limit` 均可选
- **执行**：`run_script` / `POST /api/test-runs/run/:scriptId` 异步 spawn（限定项目目录、禁 shell、`.cmd` 走 `cmd.exe /d /c`、超时杀进程树、输出 200KB 字节截断），结果落 `test_run`（`kind='script'`，输出首行记录实际执行命令行）并回写关联及本次指定 Bug（open→in_progress，人工验证前不自动 closed）；服务重启时自动结算遗留 running 记录（含 `queued`）
  - **硬约束（门禁互斥 + 调试排队）**：同项目脚本串行（默认并发 1），同脚本已在运行/排队时直接返回 `status=skipped` 不再起进程；同项目有别的脚本在跑则返回 `status=queued` 进 FIFO 队列（`queue_position`），前一个结束后自动开始；同脚本确需排队等待时传 `mode='wait'`。排队超时（默认 1800s）记 `skipped`。可用 `DEVBOARD_RUN_CONCURRENCY` / `DEVBOARD_RUN_QUEUE_TIMEOUT` 调整。规则原文见 `docs/项目硬约束.md`
  - **运行时传参**：请求体 / `run_script` 支持可选 `params`（与脚本静态 `params` 浅合并，值传 `null` 删除该静态参数，**不修改脚本配置本身**，如只传 `--plan: DROP-003` 即可跑某计划）、`bug_id`（省略取首个已关联 Bug，显式传 `null` 不绑定）、`plan_id`（省略取 Bug 所属计划或首个已关联计划）
- **人工验证**：`POST /api/bugs/:id/verify` 或 `POST /api/test-runs/manual`，参数 `{ result: 'passed'|'failed', note?, target_status?, plan_id?, client_request_id? }`（`project_id` 可选用于跨项目校验）。事务内写 `kind='manual'`、`status=passed/failed` 的 `test_run` 并更新 Bug 状态；`target_status` 默认 `passed→closed`、`failed→open`（验证通过也可选 `verified`），支持 `client_request_id` 幂等
- **资料库写入（源 Markdown ↔ 派生表双向一致）**：AI 录入资料按 `get_template(entity="doc"|"acceptance"|"requirement")` 填写，走 REST `POST/PUT` 或对应 MCP 工具；`core/libraryWrite.js` 先把内容回写项目内源 Markdown（`doc` 落盘为 `.md` 文件并即时入库；`acceptance` 写回 `docs/验收清单.md`、`requirement` 写回 `docs/需求台账.md` 的表格），再异步调用 `tools/sync_legend_library.py` 由唯一权威解析器重建派生表（自动维护互链与 §12 映射），按项目串行、失败自动回滚源文件。手工改过源 Markdown 后可调 `POST /api/library/sync` 或 MCP `sync_library`；`client_request_id` 幂等键跨同步保留

## 前端

- 项目：卡片网格 + 计划/Bug/脚本数量统计（来自 `GET /api/projects` 的 `planCount/bugCount/scriptCount`），并按状态细分展示 `planStatusCounts/bugStatusCounts` 彩标，点击状态彩标可切换项目并直达对应状态 tab；卡片上「切换到该项目」一键切换当前项目并跳到计划页，当前项目带「当前项目」标签
- 需求（侧边栏「需求」，路由 `/requirements`，排在计划之前）：独立需求台账入口；顶部按派生状态（未承接 / 已排期 / 进行中 / 部分完成 / 待测试 / 测试未通过 / 已实现 / 已归档）和闭环缺口统计，列表展示承接计划数、测试用例数、测试记录 passed/total、验收数；支持按类型、缺口筛选与「按缺口优先」排序；卡片可勾选后**批量归档 / 取消归档**，存在失效关联时可一键**清理失效关联**；详情展示派生状态、承接计划（含用例/测试记录）、验收条目、关联 Bug 与缺口，可直接「制定计划」跳转计划页并预选该需求，也可**归档 / 取消归档**
- 计划：卡片式 + 状态标签页（全部 / 规划中 / 进行中 / 已完成 / 已归档，标签带数量，来自 `GET /api/plans/status-counts`）+ 筛选（模糊搜索 / 分类 / 优先级）；卡片展示编号、优先级、分类、状态、概述、进度记录/测试用例/配置/原始文档/关联 Bug 数量；详情弹窗分标签页：**进度记录**、**测试用例（点击用例标签查看详情：表格列或小节正文）**、**配置（configs.md 原文渲染）**、**原始文档（plan.md / requirements.md / research.md 等 Markdown 预览）**、**关联 Bug（可点击跳转）**、动态字段
- 计划列表接口返回精简 config（只含 summary/acceptance/linked_bugs/fields + 各类计数），打开详情时再取完整数据（`GET /plans/:id`）
- 计划卡片额外展示**来源需求数**（未关联时红标「未关联需求」）与**测试记录 passed/total**（无记录时提示「无测试记录」）；筛选栏可按闭环缺口（未关联需求 / 缺测试用例 / 缺测试记录 / 测试未通过 / 完成但最新测试未通过）过滤；详情顶部「闭环状态」显示需求来源、用例数、测试记录与缺口，并提供「记录验证」「标记完成」，测试记录行可点击直达执行输出
- 计划详情保留 `checklist_raw` / `testcases_raw`（checklists.md、testcases.md 原文，上限 60000 字符）：进度记录与测试用例标签页底部可展开「完整原文」；checklists.md 支持日期行 / 普通表格 / `- [x]` 复选清单三种格式
- Bug：卡片式 + 状态标签页（全部 / 待处理 / 处理中 / 已修复 / 已验证 / 已关闭 / 转需求 / 不修 / 重复，标签带数量，来自 `GET /api/bugs/status-counts`）+ 筛选（模糊搜索 / 分类 / 严重度 / 仅看重点关注），重点关注卡片有红色强调与标签；详情展示描述/复现/实际/预期/代码位置/修复信息/关联 Bug/关联计划/附件预览与上传；详情内「验证记录」支持一键**记录人工验证**（通过关闭/已验证、未通过打回待处理/处理中 + 验证说明 + 可选截图附件上传），保存后即时刷新 Bug 状态与验证历史；**卡片列表带复现缩略图**：自动收集该 Bug 的图片附件与正文里引用的截图（`[说明](../assets/x.png)` 或 `![](x.png)`），最多显示 3 张，点击打开大图预览，非图片附件点击直接下载
- 分页：卡片视图默认每页 24 条，可选 `12 / 24 / 36 / 48 / 60 / 96`（均为 12 的倍数，适配 2~4 列网格不空行），选择结果按视图记在 localStorage；表格视图（测试记录）仍为 `10 / 20 / 40 / 60 / 80 / 100`
- 脚本：卡片式 + 筛选（模糊搜索 / 类型），卡片展示编号、类型、名称、**功能详细说明（`description`）**、命令、参数、超时；支持注册、编辑（含功能说明多行文本框）、关联（弹窗内添加/删除关联，显示目标标题与脚本名）、一键执行（点击弹出**执行确认框**：实时预览命令行、临时改参数不污染脚本配置、指定本次关联 Bug/计划、一键把计划编号填入 `--plan`）。老库 `script` 表会自动 `ALTER TABLE` 补 `description` 列
- 测试记录：脚本名（人工验证记录显示「人工验证」标签）/关联 Bug/关联计划/状态/退出码/时间/输出，支持按状态与类型（脚本执行/人工验证）筛选，运行中自动轮询；状态含 `queued`（排队中）与 `skipped`（被门禁互斥跳过，输出里写明原因）；输出弹窗支持关键字行过滤
- 资料（侧边栏「资料」，路由 `/library`）：两个标签页（需求台账已独立为「需求」页）
  - **文档库**：同步项目级文档（PRD、验收清单原文、数值表、界面交互规格、各类规范、decisions、reviews、assets_catalog、计划 README、盘点/交接文档、reports 下的 md 报告等）到项目库 `doc` 表；支持模糊搜索（标题/路径/正文）、分类筛选、分页与全文 Markdown 预览
  - **验收清单**：解析 `docs/验收清单.md` 各章节的编号表为结构化条目（必须项/禁止项/验收方式/状态），并合并 §12 测试文件映射；支持关键词、系列（A/B/I/U…）与**覆盖状态**（已覆盖 / 进行中 / 测试未通过 / 未关联需求）筛选，顶部显示覆盖计数；覆盖状态按「验收 → 需求（台账验收编号列）→ 计划 → 测试记录」派生；详情可点击关联计划/Bug 跳转。源文档存在跨章重号（如 §11.8 卡牌 A1–A12 与 §1 基础交互 A1–A21），用内部主键 `key` 区分（界面显示原 `id`）
- 需求台账解析仍在 `docs/需求台账.md` 侧完成（主表 + 待拍板 + 裁决 + 异常），只是展示入口移到「需求」页；验收编号区间展开与计划/Bug 互链不变
- 编辑弹窗保存成功后自动关闭并刷新列表；编辑时携带 `id` 正确更新

## 数据迁移与治理

```powershell
cd E:\游戏\dev-board
python tools/migrate_legend_docs.py            # 增量补齐（幂等）
python tools/migrate_legend_docs.py --rebuild  # 清空项目库重建
```

- 来源：`E:\游戏\我的传奇\docs\plans/**` 与 `docs/bugs/**/*.md`
- 目标：`E:\游戏\我的传奇\.dev-board\dev-board.db`（同时把 project 行写入 `registry.db`）
- 当前结果：计划 101（13 分类）、Bug 112（9 类型；fixed 73 / open 23 / transferred 16）、重点关注 25 条、计划关联 Bug 28 个、Bug 关联计划 67 条、脚本 16 条（旧库 7 条 + 补齐 9 条：全图连通审计、全图巡路（地图点位仿真人探针）、全量点位可达性基线、内容配置校验、静态门禁（无引擎）、UI 截图基线、计划级测试审计、一键跑某计划全部测试（params `--plan`）、挂机 soak（需 GODOT_BIN））；测试用例 1158 条（含详情 1041 条）、configs.md 配置 92 个计划 313 张表、原始文档 132 份 md（plan.md / requirements.md / research.md 等）
- 资料库同步（独立于计划/Bug 迁移，幂等重建 `doc / acceptance / requirement` 三张表）：

```bash
python tools/sync_legend_library.py
```

  - 当前结果：文档 157 篇、验收条目 423 条（其中 360 条带测试文件映射）、台账条目 155 条
- 脚本功能说明（`script.description`）统一数据源在 `tools/script_descriptions.py`（迁移时自动为空白说明补全，也可单独执行 `python tools/script_descriptions.py` 直接写库）。其中「仿真人冒烟」原命令 `--case human_smoke` 非合法参数（该工具仅支持 `list/validate/coverage/run` 子命令），已修正为 `python tools/sim/run_human_suite.py run --name human_smoke`。
- Markdown ↔ 库一致性：`python tools/legend_md_sync.py check`（只读比对，漂移退出码 1）/ `backfill --apply`（把 docs/bugs 章节原文回填 `bug.raw_md`）；本次已回填 109 条、回灌 4 个计划的 9 处文档漂移，复查零漂移。
- 治理动作：跳过已合并的重复计划目录 `PERF-010-长期性能优化`；3 条编号冲突重编号（BUG-场景-002→003、BUG-界面-018→067、BUG-界面-019→068，原编号记入 `fix_info.legacy_id`）；清理 1 条悬挂关联；`[meta]` 块拆为独立列
- 目标项目 `.gitignore` 已追加 `.dev-board/`

## 验证

```powershell
cd web && npm run build                # 前端构建（需 Node 22+；依赖位数为 x64 时请使用 64 位 Node）
cd server && npm test                  # 自动起临时端口 5199 服务 + 临时数据，依次跑：
                                       # 编码守卫单测 / REST 全链路 / 门禁互斥排队 / 执行闭环增强
                                       # 修复项回归 / 令牌鉴权冒烟 / MCP 冒烟（可选 UI 冒烟）
```

> 回归脚本已入库在 `tests/`（`tests/run_all.mjs` 为统一入口），不再依赖 `.temp/`。
> 回归默认使用临时端口与临时数据目录（`DEVBOARD_DATA_DIR`）、临时项目目录，不触碰运行中的 5180/5175 与真实项目库；
> UI 冒烟依赖 `web/node_modules` 中的 Playwright 与已构建的 `web/dist`，缺失时自动跳过并说明原因。
> 同一项目只用一个 dev-board 实例执行脚本：跨实例只做同脚本去重，不同脚本的排队是进程内的。
