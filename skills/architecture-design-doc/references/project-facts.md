# dev-board 项目事实基线

> 写架构稿 / 技术方案前先核对本文件；括号内为 2027-01-01 快照，**以当前仓库实际为准**，发现漂移请顺手更新本文件。
> 仓库根：`E:/游戏/dev-board`；dev-board 自身在登记库里的项目名「计划与Bug管理」（`proj_my1nrg3rblm3bt`），数据在仓库内 `.dev-board/`（不入 git）。

## 1. 定位与边界

- 本机开发台账：**需求 → 计划 → Bug → 测试脚本 → 测试记录 → 资料** 的闭环可视化管理工具；人用 Web 面板，AI 用 MCP / REST，读写同一套数据与校验。
- 只注册和调用测试脚本，不负责写脚本；不替代目标项目的引擎、构建或运行环境；不承载目标项目的业务数据本体。
- 数据不出机：默认只监听 `127.0.0.1:5180`；项目数据落 `<项目>/.dev-board/dev-board.db`，附件落 `<项目>/.dev-board/uploads/`。

## 2. 技术栈与运行形态

| 层 | 技术（`package.json` 快照） | 说明 |
|---|---|---|
| 后端 | Node ESM + Express `^4.21.2` + Node 内置 `node:sqlite`（`DatabaseSync`）+ multer + ws + zod + `@modelcontextprotocol/sdk` | 入口 `server/src/index.js`，默认 `127.0.0.1:5180` |
| 前端 | Vue `^3.5.13` + Element Plus `^2.9.1` + Pinia `^2.3.0` + vue-i18n `^11.0.1` + Vue Router `^4.5.0` + Vite `^6.0.5` | 纯 JavaScript（无 TypeScript），默认 `5175`；`web/vite.config.js` 配 `@` 别名与 `/api` 代理 |
| AI 接入 | `server/src/mcp/server.js`（stdio，`npm run mcp`）+ REST `/api/*` | 共用 `core/validation.js` + `core/schemas.js` 单一校验层 |
| 测试 | `tests/run_all.mjs`（`cd server && npm test`） | 临时空闲端口（默认 5199 起）+ 临时 `DEVBOARD_DATA_DIR` + `tests/.tmp-test-data` |
| 运维脚本 | `tools/*.py`（资料库同步、迁移、说明）、`tools/*.mjs`（链接检查、测试恢复） | 资料库写入依赖 Python 3 |

启动：`start.bat` / `start-all.mjs` 托管三个子进程——后端 5180（每次强制重启）、前端 5175（Vite dev）、桌面驱动 8000（`windows-mcp`，可选）；关闭窗口/Ctrl+C 全部停止。

环境变量（以 `server/src/index.js` 与 README 为准）：`PORT`（5180）、`HOST`（127.0.0.1；非回环必须设 `DEVBOARD_TOKEN` 否则拒启）、`DEVBOARD_TOKEN`、`DEVBOARD_BACKUP_INTERVAL_MS`（默认 1800000，0 关闭）、`DEVBOARD_BACKUP_KEEP`、`DEVBOARD_SYNC_TICK_MS`（0 关闭）、`DEVBOARD_TESTRUN_PRUNE_INTERVAL_MS`（0 关闭）、`DEVBOARD_TESTRUN_KEEP`、`DEVBOARD_TESTRUN_KEEP_DAYS`、`DEVBOARD_RUN_CONCURRENCY`、`DEVBOARD_RUN_QUEUE_TIMEOUT`、`DEVBOARD_DATA_DIR`（测试/隔离数据目录）、`PYTHON_BIN`。历史文档还出现过 `DEVBOARD_TEST_PORT`、`DEVBOARD_AUTH_TEST_PORT`、`RUN_UI` 等测试变量——以 `tests/` 实际读取为准。

## 3. 目录地图

| 路径 | 职责（2027-01-01 快照） |
|---|---|
| `server/src/index.js` | Express 入口：Host 白名单、令牌鉴权、路由挂载、统一 JSON 404/错误处理、启动结算/定时任务 |
| `server/src/core/`（24 个文件） | 领域与基础设施：`db.js`（建表+平滑 ALTER 迁移）、`schemas.js`、`validation.js`、`managers.js`（CRUD/闭环/执行/校验转调，约 3400+ 行）、`closure.js`、`requirementStats.js`、`planCases.js`、`libraryWrite.js`、`constraints.js`、`sync.js`、`backup.js`、`netGuard.js`、`housekeeping.js`、`projectZip.js`、`zip.js`、`batch.js`、`graph.js`、`navConfig.js`、`proxies.js`、`savedViews.js`、`progressReport.js`、`testRunStats.js`、`shared.js`、`desktopAgent.js` |
| `server/src/routes/`（21 个文件） | REST 路由薄封装，转调 `core/managers.js` / 对应 core 模块 |
| `server/src/mcp/server.js` | MCP Server（stdio）；工具数与清单以实际注册为准（历史文档称 62 个） |
| `web/src/views/`（15 个目录） | 页面：project / requirement / plan / bug / script / testrun / library / category / test-group / sync / progress / graph / constraints / menumgr / proxy，多为 index/edit/detail |
| `web/src/components/`、`web/src/composition/` | 复用组件与组合式逻辑：`composition/dialog/*`、`composition/form/*`、`composition/table/{Data,pageRefresh,querySync}.js`、`navStore.js`、`projectStore.js`；约定弹窗统一 `compositionDialogForm` + `submitDialogForm` |
| `web/src/api/`（19 个文件） | 按实体拆分的请求封装，统一走 `web/src/utils/request.js` |
| `web/src/router/index.js` | Hash 路由，15 条业务路由 + 兜底重定向 `/projects`；页面懒加载 |
| `web/src/locales/` | `zh-Hans.json` + `en.json`，中文主文案、en 同步；禁止字面花括号插值写法 |
| `web/src/styles/`、`utils/` | CSS 变量主题、`request.js`、`escapeHtml.js`、`conflictMerge.js` 等纯逻辑 |
| `tests/`（30 个顶层文件 + `longterm/`） | 回归脚本；`run_all.mjs` 统一入口（单测 / REST 全链路 / 门禁互斥 / 执行闭环 / 修复回归 / 令牌 / MCP / 可选 UI 冒烟） |
| `tools/` | `sync_legend_library.py`（资料库派生表重建，唯一解析器）、`legend_md_sync.py`、`migrate_legend_docs.py`、`acceptance_gap_report.py`、`record_test_run.py`、`script_descriptions.py`、`check_docs_links.mjs`、`test_restore.mjs` |
| `docs/` | 权威文档：`系统架构设计.md`、`数据模型.md`、`项目硬约束.md`、`需求台账.md`、`验收清单.md`、`快速上手.md`、`规范/`、`imges/`（过程文档 `项目通篇检测报告-2027-01-01.md`、`交接-用例组写入点-2026-12-30.md`、`dev-board-更新版.md` 已于 2027-01-01 删除，见 git 历史） |
| `skills/` | 本项目文档技能（本目录）；历史评审技能已删除，不保留上游副本 |
| `.dev-board/` | 本仓库作为被管理项目时的库/附件/日志/备份/锁（不入 git） |
| `server/data/` | `registry.db`（登记库）、`skill-install.log` 等运行数据（不入 git） |

## 4. 数据与权威源

- **登记库** `server/data/registry.db`：`project`（项目登记）、`nav_config`、`proxy` 等；只存登记与全局配置，不存项目业务数据。
- **项目库** `<项目>/.dev-board/dev-board.db`：一项目一库；表见 `docs/数据模型.md` 与 `server/src/core/db.js`（`plan`、`plan_test_case`、`stage`、`bug`、`script`、`link`、`test_run`、`attachment`、`doc`、`acceptance`、`requirement`、`test_group`、`test_case`、`change_log`、`saved_view`、`approval`、`script_schedule_state`、`trigger_token`、`sync_state`、`sync_conflicts`、`sync_merge_conflict`、`sync_log` 等；以代码为准）。
- **资料库权威源**：`docs/需求台账.md`、`docs/验收清单.md` 与项目内文档 `.md` 是权威源；`doc/acceptance/requirement` 三张表是派生表，由 `tools/sync_legend_library.py` 重建，不参与云端同步。
- **云端同步范围**：`SYNC_TABLES` = `plan / bug / script / link / test_run / attachment`；派生表、`change_log`、`approval`、`trigger_token`、`script_schedule_state`、`sync_*` 不同步。
- **写路径**：资料库三写入先回写源 Markdown（`core/libraryWrite.js`），再 `spawn(PYTHON_BIN || 'python', ['-B', 'tools/sync_legend_library.py', ...])` 重建派生表，失败回滚源文件；需要 Python 3。
- **备份**：`core/backup.js` 定时快照（默认 30 分钟，仅对自上次快照后有写入的项目库生成），快照落 `<项目>/.dev-board/backups/`，保留份数可配（`DEVBOARD_BACKUP_KEEP`，默认 5）。
- **附件**：`attachment` 索引 + `<项目>/.dev-board/uploads/` 文件。

## 5. 核心机制基线

| 机制 | 位置 | 口径 |
|---|---|---|
| 校验单一入口 | `core/validation.js` + `core/schemas.js` | REST 与 MCP 共用；未知字段、非法枚举拒绝；400 返回 `{ success:false, errors:[{field,message}] }`；新枚举同步 `schemas.js`、`db.js`、前端 i18n（zh+en） |
| 列表与分页 | 各 route / `managers.js` | 不传 `page`/`limit` 返回全部；传了才分页；响应含 `total/page/page_size/total_pages/has_more/paginated`；支持 `q` 多关键词 AND、`sort_by/sort_order` |
| 计划验收用例 | `plan_test_case` 表 / `core/planCases.js` | 一把权威存 `plan_test_case`；接口层保留 `config.test_cases` 读写兼容；同步线格式仍是 `config.test_cases` |
| 用例库 | `test_group` / `test_case` | 可复用用例，需求可绑 `test_group_ids`；与计划验收用例不是一回事 |
| 需求派生状态 | `core/closure.js` / `requirementStats.js` | 由关联计划状态 + 最新测试记录派生；`impl_status` 仅人工备注；归档优先 |
| 计划完成门槛 | `updatePlan` 转 `done` | 至少 1 条关联需求、`config.test_cases` 非空、至少 1 条 `test_run`（`plan_id` 指向、`status=passed`，脚本或人工验证均可）；新计划必须带 `requirement_ids` 且不能直接建 `done` |
| 转需求 Bug | `bug.status='transferred'` | 必须填 `plan_id`；Bug/计划两侧展示转需求标识与数量；只增不改 |
| 脚本执行/门禁互斥 | `core/managers.js` + route `testrun` | 进程内同项目串行 FIFO（默认并发 1）；同脚本在跑/排队 → `skipped`；同项目别的在跑 → `queued`（有 `queue_position`）；超时 `skipped`；spawn 限定项目目录、禁 shell、超时杀进程树、输出截断；启动时结算遗留 `running/queued` |
| 约束托管块 | `core/constraints.js` | 项目注册自动写 `AGENTS.md` 托管块（通用约束）+ 需求台账/验收清单骨架；`sync-constraints` 同步已登记项目；自定义块独立 |
| 资料库写入 | `core/libraryWrite.js` | 源 Markdown ↔ 派生表双向一致；失败回滚；手工改源文件后调 `POST /api/library/sync` |
| 云端同步/备份/清理 | `core/sync.js`、`core/backup.js`、`core/housekeeping.js` | 同步按表 LWW/冲突合并；`pruneTestRuns` 按保留策略清理（`running/queued/retrying` 不删，每计划保留最近 1 条 `passed`） |
| 外部出站防护 | `core/netGuard.js` | Webhook 等出站地址 SSRF 防护（内网/回环/保留地址拒绝、DNS 校验、不跟重定向、主机白名单） |
| 数据包 | `core/zip.js` / `core/projectZip.js` | 项目数据 zip 导出/导入（含解压上限与原子性约束） |

## 6. 安全基线（写架构稿必列）

- 默认只绑 `127.0.0.1`；`HOST` 非回环且无 `DEVBOARD_TOKEN` 拒绝启动；非回环 Host 头且无令牌 → 403。
- 配置令牌后：`/api` 下除 `/api/health` 外全部鉴权；支持 `Authorization: Bearer`、`?token=`（**仅 GET**，供 EventSource/图片/日志）与 HttpOnly Cookie（`SameSite=Strict`）；比较使用 `crypto.timingSafeEqual`。
- 请求体上限 `express.json({ limit: '10mb' })`；`/api` 未匹配路由与未捕获异常统一 JSON；500 不回显原始错误消息。
- Markdown 渲染使用 `escapeHtml` / 白名单消毒；前端不使用 `v-html` 直接注入未净化内容。
- 脚本执行限定项目目录、禁 shell、Windows `.cmd` 走 `cmd.exe /d /c`、进程树超时强杀。

## 7. 项目约定与硬约束速查（详见 `AGENTS.md` §2 + 托管块 + `docs/项目硬约束.md`）

1. **需求先行**：任何功能改动（含 UI 修复、按钮/loading、错误提示、菜单、枚举补全）先登记需求（`docs/需求台账.md` 或 REST/MCP）；新计划必须关联至少 1 条需求，创建时即登记 `config.test_cases`。
2. **完成闭环**：计划 `done` 前需有通过测试记录；新测试脚本必须注册进脚本表并关联计划/Bug；脚本文件与注册信息随改动提交。
3. **Bug 台账**：可验证问题必须录 Bug（`open` → 修复验证后 `fixed`），写清 `description/source/fix_info`；服务运行期不绕过接口改库，服务未启动时允许直接改 `.dev-board/dev-board.db` 补录/更新。
4. **代码提交**：完成计划或修复 Bug 并验证后直接提交，message 带计划/Bug 编号；不 push 远端。
5. **改动规范**：写操作过 `validation.js`；列表分页语义；弹窗 `compositionDialogForm` + `submitDialogForm`（编辑带 `id`）；结构变更走 `db.js` 平滑 `ALTER`；注释/文档/i18n 中文主文案（en 同步）。
6. **门禁互斥**：跑门禁/启动程序前查 `test_run` 的 `running/queued`、`.dev-board/locks/`、进程与端口（5180/5175）；不并发、不抢跑、不把跳过写成通过。
7. **产物归口**：文档 `docs/`；测试脚本 `tests/`（并登记注册表）；临时 `temp/`/`.temp/`；日志 `log/`；备份 `backup/`；不要散落根目录。
8. **验证命令**：`cd web && npm run build`；`cd server && npm test`（临时端口/临时数据，真实项目库零写入）；令牌冒烟 `node tests/auth_smoke.mjs`。

## 8. 文档地图

| 文档 | 作用 | 引用方式 |
|---|---|---|
| `AGENTS.md` | 项目约定 + 通用硬约束托管块（版本 hash） | 约束入口，引用托管块版本 |
| `docs/系统架构设计.md` | 系统架构权威稿（定位/运行形态/分层/数据/模块/链路/接口/前端/安全/门禁/风险） | 架构级事实以它为准 |
| `docs/项目硬约束.md` | 通用硬约束唯一权威源 | 引用章节，不复制全文 |
| `docs/数据模型.md` | 存储布局、表结构、同步范围、闭环口径、AI 接入 | 字段与表结构的权威，引用不复制 |
| `docs/需求台账.md` | 需求条目（编号/状态/依据/验收/关联） | 需求编号与状态 |
| `docs/验收清单.md` | 验收条目与验收方式 | 验收编号（A*） |
| `docs/快速上手.md`、`README.md` | 启动、使用、环境变量、特性 | 运行形态与使用说明 |
| `docs/规范/数据治理规范模板.md` | 数据治理模板 | 治理类方案引用 |
| `.dev-board/dev-board.db` | 本项目自身的计划/Bug/脚本/测试记录/资料库派生数据 | 只读查询/经 REST/MCP |

## 9. 术语表

| 术语 | 含义 |
|---|---|
| 需求派生状态 | 由关联计划状态 + 最新测试记录算出的实现状态，不读手写 `impl_status` |
| 闭环缺口（gap） | 需求/计划缺计划、缺用例、缺测试记录、未通过、缺验收等缺口的筛选枚举 |
| 计划验收用例 | 计划 `config.test_cases`（权威存 `plan_test_case`），决定完成门槛与 `no_test_case` 缺口 |
| 用例库 / 用例组 | `test_group` + `test_case` 表，可复用、按组关联需求；与计划验收用例相互独立 |
| 转需求 Bug | `bug.status='transferred'` 且 `plan_id` 指向承接计划的 Bug |
| 门禁互斥 | 同项目脚本串行、同脚本去重、排队/跳过的内置执行约束 |
| 派生表 | `doc/acceptance/requirement`（由源 Markdown 重建、不进同步） |
| 权威源 | 项目内 Markdown（需求台账/验收清单/文档）与各表职责边界 |
| 托管块 | `AGENTS.md` 中由 dev-board 维护的 `<!-- dev-board:constraints:start/end -->` 区块 |
| 计划验收用例 vs 测试记录 | 前者是验收口径，后者是执行结果；`test_run.kind=script|manual` |

## 10. 已知热点（历史线索，写「演进与风险」前须现场复核）

来源：原 `docs/项目通篇检测报告-2027-01-01.md`（2027-01-01 快照；该报告已作为过程文档于 2027-01-01 删除，历史版本见 git）：

- 首屏产物偏大（历史实测主 chunk 约 1.4MB / gzip 457KB；当前 `web/vite.config.js` 已配置 `manualChunks` 拆分 vendor/element-plus/markdown/lodash，实际体积须重新构建统计）；Element Plus 图标引入范围以 `web/src/main.js` 当前实现为准。
- `web/src/main.js` 已补 `app.config.errorHandler` 全局兜底（报告「无全局错误边界」为旧描述，以当前源码为准）。
- `server/src/core/managers.js` 约 3400+ 行巨石；六个列表页筛选/搜索逻辑重复。
- 前端零单元测试；移动端适配弱（筛选栏固定宽度溢出）；ESLint warning 多。
- 前端历史「首屏/重复/移动端」类问题是否仍成立，必须重跑构建统计与源码核对后再写入结论；禁止把报告原句直接当现状。

## 11. 维护约定

- 事实变化（新增表/路由/环境变量/端口/目录/能力）时同步更新本文件；数字一律带日期口径或改为「以代码为准」。
- 本文件是 skill 的参考基线，不替代 `docs/数据模型.md` 与 `docs/项目硬约束.md`；出现冲突以仓库权威文档与源码为准。
