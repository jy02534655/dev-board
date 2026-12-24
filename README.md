# dev-board

计划 / Bug / 测试脚本的可视化管理工具。本工具**只注册和调用**测试脚本，不负责编写脚本。

- 前端：Vue 3 + Element Plus + Vue I18n（卡片式列表 + 模糊/分类/状态筛选）
- 后端：Express + SQLite（Node 内置 `node:sqlite`），**每个项目一个本地库**
- AI 接入：MCP Server + 同语义 REST API 双通道，共用单一校验层与 JSON Schema 约束
- 定位：本机使用（默认只监听 `127.0.0.1:5180`），项目数据只存本地、不提交 git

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
└── .temp/               # 回归脚本与临时文件（不进 git）
```

## 启动

后端（默认 `127.0.0.1:5180`，可用 `PORT` / `HOST` 覆盖）：

```powershell
cd server
npm install
npm start
```

前端（自动选可用端口，`/api` 代理到 5180）：

```powershell
cd web
npm install
npm run dev
```

## 枚举与数据模型

- 计划：`status = planning | in_progress | done | archived`；`priority = P0 | P1 | P2 | P3`；`category` 为分类（如 `01-世界地图与NPC`）
- Bug：`status = open | in_progress | fixed | verified | closed | transferred | wont_fix | duplicate`；`severity = critical | high | normal | low`；`type` 为分类（界面/地图/NPC/…）
- Bug 额外字段：`type / actual / expected / code_location / source / related_bugs / fix_info / focus / focus_reason`
- **重点关注**：反复出现的 Bug 用 `focus=1` + `focus_reason` 标记，列表可只看重点关注
- `transferred` 必须有 `plan_id`（关联计划）
- 计划 `config`：`{ summary, acceptance, checklist[], test_cases[]（对象：用例字段或 {id,title,detail}）, configs{tables,note,raw}, docs{文件名: markdown}, linked_bugs[], source_dir, fields? }`

完整表结构与 AI 直连 SQLite 的读写示例见 `E:\游戏\我的传奇\docs\DATA_SPEC.md`。

## 查询与分页

所有列表接口（REST/MCP）统一支持：

- `project_id`：按项目过滤；省略则跨全部项目
- `q`：模糊查询（多关键词空格分隔 AND，跨列 OR，`%`/`_` 转义）
  - 计划搜索列：id / title / category / config
  - Bug 搜索列：id / title / description / actual / expected / code_location / source / steps / type
  - 脚本搜索列：name / command / type
- `category`：计划按 `category`、Bug 按 `type` 过滤；脚本按 `type` 过滤
- `status`、`priority`（计划）、`severity` / `focus`（Bug）
- `plan_id`（Bug）、`script_id` / `source_type` / `source_id`（关联）、`bug_id`（测试记录）
- `page` / `limit`：**不传则返回全部**（避免 AI/MCP 被静默截断），传了才分页

## AI 接入

- **REST**：`/api/projects`、`/api/plans`、`/api/bugs`、`/api/scripts`、`/api/links`、`/api/test-runs`、`/api/attachments`、`/api/templates/:entity`
  - 列表返回 `{ success, data: [...], total }`；单条 `GET /:id`；分类清单 `GET /plans/categories`、`GET /bugs/categories`
  - 校验失败返回 400 + `{ success: false, errors: [{field, message}] }`；未知字段、非法枚举一律拒绝
  - `/api` 下未匹配路由与未捕获异常均返回 JSON（不再有 HTML 500）
- **MCP Server**：`npm run mcp`（stdio），19 个工具，与 REST 共用 `core/managers.js`：
  - 模板：`get_template`
  - 项目：`list_projects` / `create_project`
  - Bug：`list_bugs` / `get_bug` / `create_bug` / `update_bug`
  - 计划：`list_plans` / `get_plan` / `create_plan` / `update_plan`
  - 脚本：`list_scripts` / `register_script` / `update_script` / `run_script`
  - 关联：`list_links` / `link_script` / `unlink_script`
  - 记录：`list_test_runs`
  - 列表工具返回 `{ list, total }`；`q / category / status / severity / focus / priority / page / limit` 均可选
- **执行**：`run_script` / `POST /api/test-runs/run/:scriptId` 异步 spawn（限定项目目录、禁 shell、`.cmd` 走 `cmd.exe /d /c`、超时杀进程树、输出 200KB 字节截断），结果落 `test_run` 并回写全部关联 Bug（open→in_progress）；服务重启时自动结算遗留 running 记录

## 前端

- 项目：卡片网格 + 计划/Bug/脚本数量统计（来自 `GET /api/projects` 的 `planCount/bugCount/scriptCount`）；卡片上「切换到该项目」一键切换当前项目并跳到计划页，当前项目带「当前项目」标签
- 计划：卡片式 + 筛选（模糊搜索 / 分类 / 状态 / 优先级），卡片展示编号、优先级、分类、状态、概述、进度记录/测试用例/配置/原始文档/关联 Bug 数量；详情弹窗分标签页：**进度记录**、**测试用例（点击用例标签查看详情：表格列或小节正文）**、**配置（configs.md 原文渲染）**、**原始文档（plan.md / requirements.md / research.md 等 Markdown 预览）**、**关联 Bug（可点击跳转）**、动态字段
- 计划列表接口返回精简 config（只含 summary/acceptance/linked_bugs/fields + 各类计数），打开详情时再取完整数据（`GET /plans/:id`）
- 计划详情保留 `checklist_raw` / `testcases_raw`（checklists.md、testcases.md 原文，上限 60000 字符）：进度记录与测试用例标签页底部可展开「完整原文」；checklists.md 支持日期行 / 普通表格 / `- [x]` 复选清单三种格式
- Bug：卡片式 + 筛选（模糊搜索 / 分类 / 状态 / 严重度 / 仅看重点关注），重点关注卡片有红色强调与标签；详情展示描述/复现/实际/预期/代码位置/修复信息/关联 Bug/关联计划/附件预览与上传
- 分页：卡片视图默认每页 24 条，可选 `12 / 24 / 36 / 48 / 60 / 96`（均为 12 的倍数，适配 2~4 列网格不空行），选择结果按视图记在 localStorage；表格视图（测试记录）仍为 `10 / 20 / 40 / 60 / 80 / 100`
- 脚本：卡片式 + 筛选（模糊搜索 / 类型），卡片展示编号、类型、名称、命令、参数、超时；支持注册、编辑、关联（弹窗内添加/删除关联，显示目标标题与脚本名）、一键执行
- 测试记录：脚本名/关联 Bug/状态/退出码/时间/输出，运行中自动轮询
- 编辑弹窗保存成功后自动关闭并刷新列表；编辑时携带 `id` 正确更新

## 数据迁移与治理

```powershell
cd E:\游戏\dev-board
python tools/migrate_legend_docs.py            # 增量补齐（幂等）
python tools/migrate_legend_docs.py --rebuild  # 清空项目库重建
```

- 来源：`E:\游戏\我的传奇\docs\plans/**` 与 `docs/bugs/**/*.md`
- 目标：`E:\游戏\我的传奇\.dev-board\dev-board.db`（同时把 project 行写入 `registry.db`）
- 当前结果：计划 101（13 分类）、Bug 112（9 类型；fixed 73 / open 23 / transferred 16）、重点关注 25 条、计划关联 Bug 28 个、Bug 关联计划 67 条、脚本 13 条（旧库 7 条 + 补齐：全图连通审计、全图巡路（地图点位仿真人探针）、全量点位可达性基线、内容配置校验、静态门禁（无引擎）、UI 截图基线）；测试用例 1158 条（含详情 1041 条）、configs.md 配置 92 个计划 313 张表、原始文档 132 份 md（plan.md / requirements.md / research.md 等）
- 治理动作：跳过已合并的重复计划目录 `PERF-010-长期性能优化`；3 条编号冲突重编号（BUG-场景-002→003、BUG-界面-018→067、BUG-界面-019→068，原编号记入 `fix_info.legacy_id`）；清理 1 条悬挂关联；`[meta]` 块拆为独立列
- 目标项目 `.gitignore` 已追加 `.dev-board/`

## 验证

```powershell
cd server && npm start                 # 先启动服务
cd web && npm run build                # 前端构建
python .temp/rest_regress.py           # REST 全链路回归（临时项目，跑完即删）
node .temp/mcp_smoke.mjs               # MCP 冒烟
```

> `.temp/` 下的脚本不进 git，可按需保留作回归用例。
