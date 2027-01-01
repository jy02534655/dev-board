# 系统架构设计文档章节骨架（dev-board）

> 默认产物：`docs/系统架构设计.md`。首次创建按本骨架落稿；后续只改受影响章节，不重排既有编号。
> 每章要点是「必须回答什么」，不是固定句式；没有证据的内容放「待核实」而不是编。

## 文首元信息

- 文档名、版本（vX.Y）、状态（草稿 / 已评审 / 生效中）、适用范围、基线 commit、最后更新日期。
- 修订记录表：`版本 | 日期 | 变更摘要与关联编号（REQ-*/plan_*/bug_*，未落库写「待录」）`。
- 权威顺序说明：本稿只写架构级事实；表结构/字段以 `docs/数据模型.md` 为准，硬约束以 `AGENTS.md` + `docs/项目硬约束.md` 为准。

## 0. 一页结论（可选但推荐）

- 3–5 条：这是什么工具、核心架构特征（一项目一库 / 源 Markdown 权威 / 单一校验层 / 进程内执行队列）、当前边界、最需要评审拍板的问题。

## 1. 定位与边界

- 解决什么问题、给谁用（人用 Web / AI 用 MCP+REST）、一句话定位。
- 明确不做的事：不写测试脚本、不替代目标项目运行时/引擎、不改目标项目业务代码、不存业务数据本体、不直改派生表。
- 与其他项目（被管理项目）的关系：项目登记、约束托管块写入、目标项目 `.dev-board/` 数据归属。

## 2. 运行形态与部署

- 进程/端口：后端 5180（127.0.0.1）、前端 5175（Vite dev）、桌面驱动 8000（可选）；`start-all.mjs` / `start.bat` 的托管与退出策略。
- 单机部署与数据不出机边界；反代/非回环监听的强制令牌条件。
- 关键环境变量表（只列与架构相关的：PORT/HOST/DEVBOARD_TOKEN/DEVBOARD_DATA_DIR/BACKUP/SYNC/TESTRUN/PYTHON_BIN 等）。
- 进程内状态与多实例限制：脚本串行 FIFO 队列、`runs.lock` 心跳、定时调度、自动备份/同步、测试记录清理；只挂 MCP 时不触发定时任务；同一项目库不要多实例。
- 运行时依赖：Python 3 仅用于资料库三类写入（`spawn(PYTHON_BIN || 'python')` → `tools/sync_legend_library.py`）；缺失时的降级行为。

## 3. 总体架构

- 分层图（ASCII 或 Mermaid）：Web UI（Vue 3）/ MCP 客户端 → REST `/api/*` 或 MCP stdio → routes / mcp server → core（managers / validation / schemas / closure / libraryWrite / sync / backup / constraints …）→ 数据层（项目库 SQLite、registry.db、源 Markdown、uploads、backups、云端同步）。
- 写明依赖方向与单向边界；REST 与 MCP 共用同一业务/校验入口，不得各自复制逻辑。
- 一张「入口 → 能力」映射表：页面入口（15 个视图）与 MCP 工具组（项目/计划/Bug/脚本/关联/测试记录/资料库/变更留痕/进度报告等）的对应关系（工具数量以 `server/src/mcp/server.js` 为准）。

## 4. 数据架构与权威源

- 三类存储：登记库 `server/data/registry.db`、项目库 `<项目>/.dev-board/dev-board.db`、项目内源 Markdown / 附件 / 备份。
- 一项目一库、`project_id` 仅库内标识；删除项目保留 `.dev-board/`。
- 表分组概览（不逐列复述字段，指向 `docs/数据模型.md`）：计划与验收用例（`plan`、`plan_test_case`、`stage`）、Bug（`bug`）、脚本与执行（`script`、`link`、`test_run`）、资料库（`doc`、`acceptance`、`requirement`、`test_group`、`test_case`）、留痕与治理（`change_log`、`approval`、`saved_view`、`trigger_token`、`script_schedule_state`）、同步（`sync_*`）。
- 权威源 vs 派生表：源 Markdown 是权威；派生表由唯一解析器重建；同步重建时保留 `archived / verified_at / ai_opinion` 三列（写清约束）。
- 云端同步范围（`SYNC_TABLES`）与不同步项；冲突/LWW 口径；同步对派生表的忽略与清理。
- 迁移策略：`db.js` 启动时平滑 `ALTER` / 建表迁移；老库自动补齐；禁止手改库结构。

## 5. 核心模块与职责

- `server/src/core/` 模块职责表（按域分组，标出文件与职责边界）：数据与迁移、校验与契约、管理与闭环、资料写入、约束、执行与队列、测试记录统计/清理、同步/备份、安全防护、其它工具（zip/graph/nav/proxy/savedViews/progress）。
- `managers.js` 的现状职责与已知巨石风险（历史线索，需现场核对行数/内容）；`closure.js` / `requirementStats.js` / `planCases.js` 等从巨石抽出的边界。
- routes 的薄封装约定与响应/错误结构；MCP server 的单文件注册现状。
- 扩展点：新增实体/枚举/接口/MCP 工具需要改哪些文件（按当前代码给清单），哪些是单点注册。

## 6. 核心写链路与闭环

每条链路写「谁能写、写哪里、校验在哪、怎么回滚/留痕」：

1. **普通 CRUD 写链路**：REST/MCP → `validation.js` + `schemas.js` → `managers.js` → 项目库；`client_request_id` 幂等键。
2. **资料库写链路**：请求 → `libraryWrite.js` → 回写源 Markdown（doc 落盘 `.md`；acceptance 回写验收清单；requirement 回写需求台账）→ `sync_legend_library.py` 重建派生表 → 失败回滚源文件；手工改源文件后 `POST /api/library/sync`。
3. **需求 → 计划 → 测试记录闭环**：需求登记 → 计划关联 `requirement_ids` + 用例 → 脚本执行或人工验证写 `test_run` → 完成门槛校验 → 派生状态计算；列出关键字段/状态机与门槛（不要只写概念）。
4. **脚本执行与门禁互斥**：触发入口（`POST /api/test-runs/run/:scriptId` / MCP `run_script`）→ 队列判定（`skipped` / `queued` / 运行）→ 子进程隔离与超时 → 结果回写与状态联动（关联 Bug open→in_progress 等）→ 启动时结算遗留运行。
5. **约束托管块链路**：项目注册自动写 `AGENTS.md` 托管块 + 骨架文件；约束同步按版本写回已登记项目，保留块外内容与自定义块。
6. **同步与备份链路**：云端同步表范围、冲突处理、定时触发条件；自动备份快照目录与保留策略；恢复入口。
7. **转需求 Bug 链路**：`transferred` 必填 `plan_id`；Bug/计划两侧标识与数量；状态随计划变化。

## 7. 接口与契约

- 通用响应结构：`{ success, data, errors }`；列表元数据；分页语义（默认全量、传参分页）；校验错误 400 格式；404/500 JSON 统一处理。
- REST 路由分组速查表（前缀 → 能力，以 `server/src/index.js` 挂载为准）。
- MCP 工具分组与语义对齐说明（与 REST 共用校验/业务层；stdio 传输；工具清单以实际注册为准）。
- 幂等与执行语义：`client_request_id`、脚本排队/去重/超时/重试策略、人工验证入口。
- 鉴权契约：见第 9 章。

## 8. 前端信息架构

- 路由与页面地图（Hash 路由，15 个业务视图 + 兜底重定向；懒加载）；对应 API 模块与主要组件。
- 复用层：`composition/table`（数据源/分页/查询同步/刷新）、`composition/dialog` 与 `form`（`compositionDialogForm` + `submitDialogForm`）、`navStore` / `projectStore` 单例状态、`utils/request.js` 统一请求与字段级错误提示。
- 主题与 i18n：CSS 变量主题、`zh-Hans.json` + `en.json` 同步约定、无字面花括号插值。
- 错误与空态：全局 `app.config.errorHandler` 兜底现状（以 `web/src/main.js` 为准）、列表空态/加载态/错误提示现状。
- 后端返回的权限/只读边界在前端如何体现（如有）。

## 9. 安全边界

- 网络暴露：默认回环、Host 白名单、非回环强制令牌、请求体上限、超时。
- 鉴权：Bearer / `?token=`（仅 GET）/ HttpOnly Cookie（SameSite=Strict）、`timingSafeEqual`、`/api/health` 公开范围。
- 出站安全：Webhook SSRF 防护（`netGuard.js`）、重定向策略、主机白名单。
- 输入与渲染安全：校验层拒绝未知字段、Markdown 消毒、HTML 转义、zip 解压上限、路径约束（附件/文件预览）、500 不回显原始错误。
- 脚本执行安全：限定项目目录、禁 shell、`.cmd` 处理、超时杀进程树、输出截断、环境变量注入边界。

## 10. 工程结构与质量门禁

- 仓库目录树（server / web / tests / tools / docs / skills）；模块规模快照（带日期与口径）。
- 测试体系：`tests/run_all.mjs` 编排步骤表（各套件覆盖什么、用临时端口/临时数据目录）、独立冒烟（令牌、MCP、UI 冒烟触发条件 RUN_UI/依赖 Playwright）、真实项目库零写入硬要求。
- 验证命令：`cd web && npm run build`、`cd server && npm test`、单套件运行方式；门禁互斥与运行前检查（`AGENTS.md` 第一节）。
- 测试脚本作为数据：注册表 `script` 表 + 关联 `link` + 执行记录 `test_run`。
- 提交与闭环纪律：需求先行、计划门槛、Bug 台账、提交 message 规则（引用 `AGENTS.md`，不复述全文）。

## 11. 演进路线、风险与决策要点

- 已定死的决策（勿反复推翻）：一项目一库；源 Markdown 权威、派生表可重建；派生状态由计划+测试记录算；`plan_test_case` 拆表但同步线仍用 `config.test_cases`；REST/MCP 单一校验层；资料库写入依赖 Python；`?token=` 仅 GET。
- 现状风险（须现场复核，按「现象 → 证据 → 影响 → 建议方向」写）：巨石模块、前端重复逻辑与包体积、进程内队列的多实例限制、Python 运行时依赖、前端测试空白等。
- 规划中的演进（标「规划中」，不得写成现状）：拆分计划、接口演进、观测与可运维性等。
- Open Questions / 待核实：列明问题、需要的证据、建议的下一步。

## 附录

- 关键文件索引（路径 + 职责）。
- 表清单与 `docs/数据模型.md` 对照。
- 环境变量清单（来源：`server/src/index.js`、`README.md`）。
