---
name: architecture-design-doc
description: "为 dev-board（本机「需求 → 计划 → Bug → 测试脚本 → 测试记录 → 资料」闭环管理工具，Vue 3 + Express + node:sqlite）编写或修订系统架构设计文档时使用。产出与维护 docs/系统架构设计.md 权威稿或局部架构设计稿，覆盖定位边界、运行形态、总体架构、数据存储与权威源、核心模块与写链路、REST/MCP 契约、前端信息架构、安全边界、工程结构与测试门禁、演进与风险；内置事实核查、跨文档一致性、修订留痕与需求/计划/Bug 联动规则。触发词：系统架构设计、架构设计文档、架构文档、系统架构、总体架构、模块划分、更新系统架构设计、写架构文档、architecture design。"
---

# 系统架构设计文档（dev-board）

面向 `E:/游戏/dev-board` 的系统架构设计文档写作技能：写之前先取证，写之后能自洽、能追溯、能和现有权威文档对上。

## 产物与边界

| 场景 | 产物路径 |
|---|---|
| 维护系统级架构权威稿（默认） | `docs/系统架构设计.md`（新建或增量修订，不重写整篇） |
| 新模块/新子系统的局部架构设计稿 | `docs/架构设计-<主题>-YYYY-MM-DD.md`（用户指定路径时以用户为准） |
| 调研/评审/验证型报告 | 不属于本 skill；按 `AGENTS.md` 产物归口放 `docs/` 或 `temp/`，不混进架构正文 |

- 本 skill **只产出文档**：默认不改业务代码、不跑门禁、不重启 5180/5175、不调用 dev-board 写接口。
- 用户明确要求「按方案实施」时，先走 `AGENTS.md` 第七节（先录需求/建计划），再改代码；方案稿本身先落文档。
- 临时取证脚本写 `temp/`，不要污染项目根目录或 `docs/`；不要动 `.dev-board/dev-board.db`。

## 写作红线（先读）

1. **事实优先、可追溯**：每条架构结论都要能落到仓库证据（目录、文件、表名、配置、命令输出）；能定位就给 `path:line`，不能定位就写明依据。没有证据的内容放「待核实 / Open Questions」，不写成确定结论。
2. **单一权威、只引用不复制**：架构稿只写架构级事实。表结构与字段级释义 → `docs/数据模型.md`；闭环规则、门禁、提交与录入纪律 → `AGENTS.md` 托管块 + `docs/项目硬约束.md`；需求/验收/计划/Bug/测试记录现状 → dev-board 台账与 `docs/需求台账.md`、`docs/验收清单.md`；怎么用 → `README.md`、`docs/快速上手.md`。别处已有权威表述时用链接指向，不在架构稿里抄第二份；`docs/数据模型.md` 已列出的字段不再逐列复述。
3. **区分现状与规划**：每节或每条明确标注「已实现 / 规划中 / 已废弃 / 仅过渡期保留」。规划不得写成现状，历史决策不得写成待讨论项。仓库里已删除/归档的能力（如 Skill 管理）只能作为历史决策记录出现。
4. **不凌驾硬约束**：写路径、校验层、门禁互斥、产物落盘、台账闭环一律以 `AGENTS.md` 托管块与 `docs/项目硬约束.md` 为准。文档与约束冲突时，先在正文标出冲突并给处理建议，不得用文档改写约束。
5. **受控文档留痕**：每次实质修订必须升版本（vX.Y 或 vX.Y.Z）+ 文首修订记录表补一行（版本 | 日期 | 变更摘要与关联编号）。纯错别字/格式修正可不升版本。
6. **变更联动**：架构修订若引入功能改动、新接口、新枚举、变更验收口径，按 `AGENTS.md` 第二/五节先查重录需求、建计划（含 `config.test_cases`）、必要时录 Bug，再落文档；文档元信息里写清关联需求/计划/Bug 编号，编号未落库时标「待录（原因）」，不得编造编号。
7. **数字带口径与日期**：文件数、行数、表数量、工具数、包体积、耗时等必须注明统计口径与日期，或写成「以某文件/某命令为准」；不复制会漂移的硬编码计数（例如「62 个 MCP 工具」要写「截至 2027-01-01 约 62 个，以 `server/src/mcp/server.js` 注册为准」）。
8. **中文术语统一**：沿用项目口径（见 `references/project-facts.md` 的术语表）；中文主标签 + 英文/代码标识作为注记（如「派生状态（derived）」「门禁互斥（gate）」「转需求 Bug」）；不臆造表名、字段名、环境变量或接口路径。

## 开工三步（不跳过）

1. **定任务模式**：
   - A 新建权威稿（`docs/系统架构设计.md not exists` 时，或用户要求重写）
   - B 增量修订现有 `docs/系统架构设计.md`（常见：新增模块、改数据模型、改链路、补章节）
   - C 局部架构设计稿（新子系统/专项，独立文档）
2. **读约束与基线**：
   - `AGENTS.md`（托管块版本以文件实际为准）
   - `references/project-facts.md`（技术栈、目录、权威源、术语表）
   - `references/outline.md`（章节骨架与每章写作要点）
   - 现有 `docs/系统架构设计.md` 的目录与修订记录、`docs/数据模型.md`、`docs/项目硬约束.md`、`README.md`、`docs/快速上手.md`
   - `docs/需求台账.md`、`docs/验收清单.md` 中与本次主题相关的条目
3. **定改动范围**：本次新增/修改哪些章节、哪些只引用不改；列出需要取证的事实清单。

## 工作流程

### Step 1 · 证据采集（只读）

按待写章节取证，优先一手来源：

| 要写的内容 | 取证位置 |
|---|---|
| 后端入口、端口、鉴权、中间件、静态托管 | `server/src/index.js`、`server/package.json` |
| 路由与接口约定 | `server/src/routes/*.js`（21 个文件，核对入参/错误码/分页/幂等） |
| 核心模块与写链路 | `server/src/core/*.js`（24 个文件：`db.js`、`schemas.js`、`validation.js`、`managers.js`、`closure.js`、`constraints.js`、`libraryWrite.js`、`sync.js`、`backup.js`、`netGuard.js`、`housekeeping.js` 等） |
| MCP 接入与工具清单 | `server/src/mcp/server.js`（stdio；工具数以实际注册为准） |
| 数据模型/表结构 | `docs/数据模型.md` + `server/src/core/db.js` 的 `CREATE TABLE`（以实际代码为准，不凭记忆） |
| 前端栈与信息架构 | `web/package.json`、`web/vite.config.js`、`web/src/main.js`、`web/src/router/index.js`、`web/src/views/`、`web/src/components/`、`web/src/composition/`、`web/src/api/` |
| 运行方式与环境变量 | `start-all.mjs`、`start.bat`、`README.md` 环境变量表、`docs/快速上手.md` |
| 测试门禁与工程结构 | `tests/run_all.mjs`、`tests/`、`server/package.json` 的 `scripts`、`web/package.json` 的 `scripts` |
| 工具脚本与 Python 依赖 | `tools/`、`docs/数据模型.md` 的数据迁移与治理节 |
| 需求/验收/台账现状 | `docs/需求台账.md`、`docs/验收清单.md`、`.dev-board/`（只读）、`AGENTS.md` |
| 近期改动与在途工作 | `git log --oneline -15`、`git status --short`（不提交、不切分支） |

取证命令示例（在项目根执行，只读）：

```bash
ls server/src/core server/src/routes web/src/views
grep -n "CREATE TABLE" server/src/core/db.js
grep -n "app.use\|/api/" server/src/index.js | head -40
find server/src web/src tests -type f \( -name "*.js" -o -name "*.vue" -o -name "*.mjs" \) -exec wc -l {} + | sort -nr | head -20
python tools/acceptance_gap_report.py --help 2>/dev/null || true
git log --oneline -15
```

盘点项目最新事实后，若与本 skill 的 `references/project-facts.md` 不一致，**以仓库实际为准**并顺手更新该参考文件。

### Step 2 · 对齐架构骨架

以 `references/outline.md` 为准，先确定本次要动的章节，再动笔。新增章节遵循现有编号与层级（`## N.` / `### N.M`），不重排既有编号；章节顺序按「定位 → 运行形态 → 总体架构 → 数据 → 模块 → 写链路与闭环 → 接口 → 前端 → 安全 → 工程与门禁 → 演进与风险」组织。

### Step 3 · 写正文

- **先结论后展开**：每章开头用 1–3 句或一张表给出结论，再写细节；全篇开头可加「一页结论」。
- **表格优先**：职责/边界/映射/契约/风险一律用表格；对比关系（REST vs MCP、源 Markdown vs 派生表、单机 vs 云端同步范围）必须成对呈现。
- **图用 ASCII 或 Mermaid**：总体架构图要能看出「AI（MCP）/ 人（Web UI）→ REST/MCP → core → 项目库/SQLite + 源 Markdown + 外部同步」的数据流向与读写方向；写路径必须画出校验 → 落库/回写 → 同步/备份/回滚节点。
- **写路径必须写清五件事**：谁能写、写哪个文件/表、校验在哪一层、怎么备份/原子替换、失败怎么回滚与留痕。
- **数据必须分权威源与派生**：项目内 Markdown（`docs/需求台账.md`、`docs/验收清单.md`、文档 `.md`）是资料库权威源；SQLite 派生表 `doc/acceptance/requirement` 由 `tools/sync_legend_library.py` 重建；`plan/bug/script/link/test_run/attachment` 以项目库为准并进云端同步；`registry.db` 只存项目登记/导航/代理。不要把派生表写成权威源。
- **进程内状态单列**：脚本运行 FIFO 队列、`runs.lock` 心跳、定时调度、自动备份/同步、测试记录清理都在 Web 服务进程内——要写明「仅挂 MCP 不触发」「同一项目库不要多实例」的边界。
- **决策记录**：已被否定或已定死的方案（如一项目一库、源 Markdown 权威、派生状态由计划+测试记录计算、`plan_test_case` 拆表但同步线格式仍保留 `config.test_cases`、REST 与 MCP 共用 `core/validation.js`、`?token=` 仅限 GET）写在「风险与决策要点」，防止反复推翻。
- **边界与不做的事**单列：明确 dev-board 只注册和调用测试脚本、不负责写脚本；不代替目标项目的引擎/构建/运行；不改目标项目业务代码；不直改派生表；不存储目标项目的业务数据本体。

### Step 4 · 交叉核对与自检

按 `references/checklist.md` 逐项过；重点核对：

- 与 `docs/数据模型.md` 的表/字段/同步范围/闭环口径是否一致（有冲突先标出，不要悄悄改口径）
- 与 `AGENTS.md` 托管块、`docs/项目硬约束.md`（门禁互斥、需求闭环、Bug 台账、产物归口、提交规则）是否冲突
- 与 `README.md`、`docs/快速上手.md` 的端口、启动方式、环境变量、功能描述是否一致
- 与 `docs/需求台账.md`、`docs/验收清单.md` 的既有编号与口径是否对得上
- 文中每个数字、路径、表名、接口、环境变量是否能在仓库找到
- 版本号、修订记录、关联编号是否补齐；未验证项是否写明

### Step 5 · 落盘与回执

改动写入目标文档（默认 `docs/系统架构设计.md`）。回执（对话末尾）必须包含：

1. 改了哪个文件、版本号变化
2. 新增/修改的章节清单（一句话一条）
3. 关联的需求/计划/Bug 编号；若属功能改动但尚未落库，明确写「待录需求/计划」
4. 未验证项与 Open Questions（如「未在活服务上实测某接口行为」）
5. 是否改动代码（默认未改）

## 风格约束

- 中文技术文档，全角标点；代码块、路径、命令保持 ASCII。
- 标题层级不超过三级；每节不超过 40 行时优先用表格压缩。
- 不写营销化措辞（「极大提升」「彻底解决」），用可验证表述（「2027-01-01 快照：core 24 个文件、routes 21 个文件，以目录为准」）。
- 引用其他文档用相对路径（如 `docs/数据模型.md`），不写失效锚点；引用 commit 用短哈希并注明日期。
- 术语表见 `references/project-facts.md`；新术语首次出现给中文 + 英文/代码标识。

## 参考文件

- `references/project-facts.md` — 项目事实基线（技术栈、目录、权威源、术语、文档地图、已知热点）
- `references/outline.md` — 架构文档章节骨架与每章写作要点
- `references/checklist.md` — 成稿自检清单
- `assets/template.md` — 可复制的 Markdown 骨架（含文首元信息与修订记录表）
