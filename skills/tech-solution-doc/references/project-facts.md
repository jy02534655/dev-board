# dev-board 技术方案事实与约束基线

> 写方案前核对；快照日期 2027-01-01，**以仓库实际为准**；发现漂移顺手更新本文件。
> 仓库根：`E:/游戏/dev-board`。硬约束权威：`AGENTS.md` 托管块 + `docs/项目硬约束.md`；数据权威：`docs/数据模型.md`。

## 1. 系统一句话与边界

- 本机开发台账：需求 → 计划 → Bug → 测试脚本 → 测试记录 → 资料；人用 Web，AI 用 MCP / REST，同一套数据与校验。
- 只注册并调用测试脚本，不写脚本、不替代目标项目构建/运行、不改目标项目业务代码；项目数据落 `<项目>/.dev-board/`。

## 2. 运行与仓库结构

- 后端：Express 4 ESM + `node:sqlite`，入口 `server/src/index.js`，默认 `127.0.0.1:5180`；`core/`（24 文件）、`routes/`（21 文件）、`mcp/server.js`（stdio）。
- 前端：Vue 3 + Element Plus + Pinia + vue-i18n + Vite 6，`web/src/{views(15 目录),components,composition,api,router,locales,styles,utils}`，默认 `5175`，纯 JS。
- 启动：`start.bat` / `start-all.mjs` 托管后端 5180（每次强制重启）、前端 5175、桌面驱动 8000（可选）。
- 运行数据：`server/data/registry.db`（项目登记/导航/代理）；`<项目>/.dev-board/dev-board.db`、`uploads/`、`backups/`、`logs/`、`locks/`；本项目自身数据在 `.dev-board/`（项目「计划与Bug管理」`proj_my1nrg3rblm3bt`）。
- 关键环境变量：`PORT`、`HOST`、`DEVBOARD_TOKEN`、`DEVBOARD_DATA_DIR`、`DEVBOARD_BACKUP_INTERVAL_MS`、`DEVBOARD_BACKUP_KEEP`、`DEVBOARD_SYNC_TICK_MS`、`DEVBOARD_TESTRUN_PRUNE_INTERVAL_MS`、`DEVBOARD_TESTRUN_KEEP`、`DEVBOARD_TESTRUN_KEEP_DAYS`、`DEVBOARD_RUN_CONCURRENCY`、`DEVBOARD_RUN_QUEUE_TIMEOUT`、`PYTHON_BIN`（以代码/README 为准）。

## 3. 数据与权威源（方案涉及数据必查）

- 权威源：`docs/需求台账.md`、`docs/验收清单.md`、项目内文档 `.md`；派生表 `doc/acceptance/requirement` 由 `tools/sync_legend_library.py` 重建，不直改、不同步。
- 写链路：`core/libraryWrite.js` 先回写源 Markdown → `spawn(PYTHON_BIN || 'python', ['-B', 'tools/sync_legend_library.py', ...])` 重建派生表 → 失败回滚源文件；运行期依赖 Python 3，缺 Python 时三类写入返回字段级错误。
- 同步表 `SYNC_TABLES`：`plan / bug / script / link / test_run / attachment`；不同步：派生表、`change_log`、`approval`、`trigger_token`、`script_schedule_state`、`sync_*`。
- 计划验收用例权威存 `plan_test_case`（`core/planCases.js`），接口层保留 `config.test_cases` 兼容，同步线格式仍是 `config.test_cases`；用例库是 `test_group` + `test_case`，两者不能混。
- 迁移：`core/db.js` 启动时幂等建表/`ALTER` 补列/迁移数据；禁手改库结构。
- 备份：`core/backup.js` 默认 30 分钟快照到 `<项目>/.dev-board/backups/`，保留份数 `DEVBOARD_BACKUP_KEEP`（默认 5）。

## 4. 校验、契约与安全（方案不得放宽）

- 校验：`core/validation.js` + `core/schemas.js` 为 REST/MCP 唯一入口；未知字段/非法枚举拒绝；400 返回 `{ success:false, errors:[{field,message}] }`。
- 新枚举/字段同步点：`schemas.js`、`db.js`（列/迁移）、前端 i18n `zh-Hans.json` + `en.json`、列表/详情/编辑 UI、MCP 工具 schema（如涉及）。
- 响应与分页：`{ success, data }`；列表不传 `page`/`limit` 返回全部，传了才分页并返回 `total/page/page_size/total_pages/has_more/paginated`；`q` 多关键词 AND；`sort_by/sort_order`。
- 幂等：`client_request_id`（跨同步保留）；人工验证/批量接口逐条返回成败。
- 鉴权：`DEVBOARD_TOKEN` 配置后 `/api` 除 `/api/health` 全保护；`Authorization: Bearer`、`?token=` 仅 GET、HttpOnly Cookie `SameSite=Strict`；`timingSafeEqual`；非回环 HOST 无令牌拒启；回环 Host 白名单。
- 其他安全：请求体上限 10MB；`/api` 404/异常统一 JSON，500 不回显原始错误；`netGuard.js` SSRF 防护；Markdown 消毒（`escapeHtml`/`sanitizeHtml`）；脚本执行限定项目目录、禁 shell、超时杀进程树、输出截断；zip 解压上限。

## 5. 闭环与台账接口（方案里怎么落关联）

| 动作 | REST / MCP |
|---|---|
| 查 Bug / 需求 / 计划 | `GET /api/bugs`、`GET /api/requirements`、`GET /api/plans`（支持 `gap`、`q`、筛选；不传分页返回全部）；MCP `list_bugs` / `list_requirements` / `list_plans` |
| 建/改 Bug | `POST/PUT /api/bugs`；MCP `create_bug` / `update_bug` / `batch_save_bugs`；服务未启动时允许按硬约束直接补录本项目库 |
| 录需求 | `POST/PUT /api/requirements` 或 `core/libraryWrite.js` 回写 `docs/需求台账.md`；MCP `create_requirement` / `update_requirement`；先查重 |
| 建计划 | `POST /api/plans`（必须带 `requirement_ids`，创建时带 `config.test_cases`，不能直接 `done`）；MCP `create_plan` |
| 注册/关联脚本 | `POST /api/scripts`、`POST /api/links`；MCP `register_script` / `link_script`（`source_type=plan|bug`） |
| 触发执行 | `POST /api/test-runs/run/:scriptId`；MCP `run_script`（同项目串行、同脚本 `skipped`、他脚本 `queued`） |
| 人工验证 | `POST /api/plans/:id/verify`、`POST /api/bugs/:id/verify`、`POST /api/test-runs/manual`；MCP `record_plan_verification` / `verify_bug` |
| 计划完成门槛 | `status=done` 需：≥1 关联需求 + `config.test_cases` 非空 + ≥1 条 `test_run` 且 `status=passed`（`plan_id` 指向） |
| 提交 | 验证通过后 `git add <指定文件>` + `git commit`（message 带 `plan_*` / `bug_*` 编号与摘要）；不 push |

- 本项目需求编号既有历史格式（`R*`/`A*`/`F*`）也有 `REQ-*` 格式；计划 `plan_*`、Bug `bug_*`、脚本 `script_*`、测试记录 `run_*`、验收 `A*`（含 `A-CL-01` 等）。不要编造编号。

## 6. 测试体系与隔离

- 总入口：`cd server && npm test` → `tests/run_all.mjs`：选空闲端口（默认 5199 起）+ 临时 `DEVBOARD_DATA_DIR`（系统临时目录）+ `tests/.tmp-test-data`；依次跑编码守卫、URL 消毒、REST 全链路（Python）、门禁互斥/排队（Python）、执行闭环、修复回归、排序回归、资料删除回归、需求用例组（独立端口 5238）、备份单元/冒烟、同步单元、计划验收用例单元、测试记录清理、进度报告导出、冲突合并、项目数据包、批量保存、关系图、筛选视图、SSRF 单测、代理单元/冒烟、令牌鉴权冒烟（独立端口）、约束托管块、MCP 冒烟；`RUN_UI=0` 或未构建/无浏览器时 UI 冒烟跳过。
- 前端构建：`cd web && npm run build`（Vite）；`web` 另有 `npm run lint`（eslint）。
- 隔离硬要求：真实登记项目库零写入；测试/脚本不得以默认真实数据目录运行；需要起服务时用临时端口 + 独立 `DEVBOARD_DATA_DIR`（必要时 `DEVBOARD_BACKUP_INTERVAL_MS=0`、`DEVBOARD_SYNC_TICK_MS=0`）。
- 门禁互斥：跑前查 `test_run` 的 `running`/`queued`、`.dev-board/locks/`、进程与 5180/5175 端口；经 dev-board 触发由服务排队；不并发、不绕过、不抢端口。

## 7. 项目约定（方案设计必须遵守）

1. 任何功能改动 = 需求，先录需求再写代码；没有「改动太小」例外。
2. 写操作统一过校验层；新枚举/字段同步 `schemas.js`、`db.js`、i18n（中文主文案 + en）。
3. 列表接口默认返回全部，不传分页不截断。
4. 弹窗表单统一 `compositionDialogForm` + `submitDialogForm`，保存后关窗刷新，编辑带 `id`。
5. 数据库改动走 `db.js` 平滑迁移，老库启动自动补齐。
6. 评论/文档/i18n 中文主文案，en 同步；i18n 文案不要写会被 vue-i18n 当插值的字面花括号。
7. 产物归口：文档 `docs/`、测试 `tests/`、临时 `temp/`、日志 `log/`、备份 `backup/`；不落根目录。
8. 评审/反馈发现的可验证问题录入 Bug 台账；修复验证后更新 `fixed` 并写 `fix_info`（日期、文件、验证命令与真实结果、commit）。
9. 并行会话注意事项：改代码前 `git status --short` 确认文件是否他人的在途改动；提交只 add 本次文件；不重启/不 kill 他人的服务进程。

## 8. 已定死的决策（不要默认推翻）

- 一项目一库，删除项目保留 `.dev-board/`。
- 资料库权威源是源 Markdown，派生表可重建；派生表不进同步。
- 需求派生状态由计划状态 + 最新测试记录计算；`impl_status` 仅人工备注。
- 计划验收用例存 `plan_test_case`，但同步线格式保留 `config.test_cases`。
- REST 与 MCP 共用 `core/validation.js` + `managers.js` 业务入口。
- 进程内执行队列/定时调度（单 Web 实例生效）；仅挂 MCP 不触发定时任务。
- 资料库写入依赖 Python 3（可缺省时字段级报错）。
- 运行/定时任务默认只绑本机，非回环强制令牌；`?token=` 仅供 GET。
- 需求「Skill 管理」功能已移除并归档，不要再把 Skill 管理加回 dev-board 产品面。
