# dev-board

人话版
AI在开发的时候会自动把需求、计划、测试用例入库，修bug时会自动记录bug。

人可以启动服务在面板里面看，免得忘了自己说了啥，让AI改了啥。

**需求 → 计划 → Bug → 测试脚本 → 测试记录 → 资料：一个跑在本机的闭环开发台账。**

`Vue 3` · `Element Plus` · `Express` · `SQLite` · `MCP Server（62 个工具）` · `纯本地，数据不出机`

本工具**只注册和调用**测试脚本，不负责编写脚本；人用界面，AI 用 MCP / REST——读写同一套数据和同一份校验。

它和普通看板不一样的地方在于：**状态是算出来的，不是手填的**。需求状态由「关联计划 + 最新一次测试记录」派生；计划要标完成，必须至少关联 1 条需求、有非空测试用例，并且有 1 条通过的测试记录。缺什么、卡在哪，「闭环缺口」直接列给你。

- **前端**：Vue 3 + Element Plus + Vue I18n（卡片式列表 + 模糊/分类/状态筛选）
- **后端**：Express + SQLite（Node 内置 `node:sqlite`），**每个项目一个本地库**
- **AI 接入**：MCP Server + 同语义 REST API 双通道，共用单一校验层与 JSON Schema 约束
- **定位**：本机使用（默认只监听 `127.0.0.1:5180`），项目数据只存本地、不提交 git

## 界面截图

| 需求：派生状态 + 闭环缺口 | 计划：来源需求 + 测试记录 |
|:---:|:---:|
| ![需求台账](https://github.com/jy02534655/dev-board/raw/main/docs/imges/需求.png) | ![计划管理](https://github.com/jy02534655/dev-board/raw/main/docs/imges/计划.png) |
| **Bug：状态 / 严重度 / 复现缩略图** | **测试脚本：功能说明 + 一键执行** |
| ![Bug 管理](https://github.com/jy02534655/dev-board/raw/main/docs/imges/bug.png) | ![测试脚本](https://github.com/jy02534655/dev-board/raw/main/docs/imges/测试脚本.png) |
| **测试记录：脚本执行 + 人工验证** | **资料：文档库 + 验收清单** |
| ![测试记录](https://github.com/jy02534655/dev-board/raw/main/docs/imges/测试记录.png) | ![资料库](https://github.com/jy02534655/dev-board/raw/main/docs/imges/资料.png) |
| **项目：卡片网格 + 状态统计** | **分类：分类管理** |
| ![项目](https://github.com/jy02534655/dev-board/raw/main/docs/imges/项目.png) | ![分类](https://github.com/jy02534655/dev-board/raw/main/docs/imges/分类.png) |
| **同步：进度弹窗 + 冲突解决** | **约束：硬约束管理** |
| ![同步](https://github.com/jy02534655/dev-board/raw/main/docs/imges/同步.png) | ![约束](https://github.com/jy02534655/dev-board/raw/main/docs/imges/约束.png) |
| **菜单：菜单管理** | **执行计划：执行确认** |
| ![菜单](https://github.com/jy02534655/dev-board/raw/main/docs/imges/菜单.png) | ![执行计划](https://github.com/jy02534655/dev-board/raw/main/docs/imges/执行计划.png) |
| **执行测试：测试执行** | |
| ![执行测试](https://github.com/jy02534655/dev-board/raw/main/docs/imges/执行测试.png) | |

## 核心特性

- **闭环驱动**：需求派生状态（未承接 / 已排期 / 进行中 / 部分完成 / 待测试 / 测试未通过 / 已实现 / 已归档）由关联计划与测试记录算出；`gap=` 直接筛出缺计划、缺用例、缺记录、未通过的条目。
- **人和 AI 同一套规则**：MCP Server（62 个工具）与 REST API 同语义，共用 `core/validation.js` + `core/schemas.js` 单一校验层，未知字段、非法枚举一律拒绝；列表不传分页参数就返回全部，避免 AI 被静默截断。
- **门禁互斥内置**：同项目脚本串行执行（默认并发 1）；同脚本重复触发返回 `skipped`，同项目其它脚本在跑则 `queued` 排队，超时记 `skipped`，不让多个会话同时把机器干卡。
- **源 Markdown 是权威**：文档、验收清单、需求台账先回写项目内源文件，再由唯一解析器重建派生表，失败自动回滚。
- **本地优先**：`<项目>/.dev-board/dev-board.db` 一项目一库，数据不进 git；Windows 双击 `start.bat`，一个窗口起前后端。
- **代理管理**：菜单「代理管理」维护 HTTP / SOCKS5 代理（别名、主机、端口、可选认证），支持增删改查与设为默认；列表密码掩码显示。

## 运行时依赖与边界

- **Python 3 是「资料库写入」的运行时依赖**（只影响需求 / 验收清单 / 文档这三类写入）：`core/libraryWrite.js` 先回写项目内源 Markdown，再 `spawn` 调 `tools/sync_legend_library.py` 由唯一解析器重建 `requirement / acceptance / doc` 三张派生表。没装 Python 或 `python` 不在 PATH 时，这三类写入会直接返回字段级错误（其余功能——计划 / Bug / 测试脚本 / 测试记录 / 同步 / 备份——不受影响，AI 侧照常可用）。解释器不在 PATH 时用环境变量 `PYTHON_BIN` 指定（如 `py` 或绝对路径）。
- **派生表不进云端同步**：`requirement / acceptance / doc` 的权威源是项目里的 `docs/需求台账.md`、`docs/验收清单.md` 与文档 `.md`（随 git 走），`SYNC_TABLES` 只覆盖 `plan / bug / script / link / test_run / attachment`。云端旧快照里残留的派生行在合并 / 恢复时被忽略，不再出现「同步拉回旧行 → 下次 `sync_library` 被重建冲掉」的假冲突；老版本遗留的派生表待合并冲突行在下次同步时自动清理。
- **运行队列与定时调度在服务进程内**：同项目脚本串行（FIFO 队列）、`runs.lock` 心跳、定时调度（`script.schedule`）都活在启动的 Node 服务进程里。只挂 MCP（`npx` stdio）不启动 Web 服务时，定时脚本不会触发；同一项目库同时开多个服务实例时，串行只在单进程内生效（跨进程只靠 `test_run` 状态与 `runs.lock` 保护启动结算）。

## 环境变量（可选）

| 变量 | 默认 | 作用 |
|---|---|---|
| `PORT` / `HOST` | `5180` / `127.0.0.1` | 后端监听地址；非本机地址必须同时设 `DEVBOARD_TOKEN` |
| `DEVBOARD_TOKEN` | 空 | 访问令牌（`Authorization: Bearer` / `?token=` / Cookie） |
| `DEVBOARD_BACKUP_INTERVAL_MS` | `1800000` | 自动快照间隔（`0` 关闭自动快照） |
| `DEVBOARD_BACKUP_KEEP` | `5` | 每个项目保留的备份快照份数（超出按时间轮转删除） |
| `DEVBOARD_RUN_CONCURRENCY` | `1` | 同项目同时执行的脚本数（不建议 > 1） |
| `DEVBOARD_RUN_QUEUE_TIMEOUT` | `1800` | 队列等待超时（秒） |
| `DEVBOARD_TESTRUN_KEEP` / `DEVBOARD_TESTRUN_KEEP_DAYS` | `50` / `90` | 每个脚本保留的测试记录条数 / 天数（定时清理） |
| `DEVBOARD_TESTRUN_PRUNE_INTERVAL_MS` | `21600000` | 测试记录清理间隔（`0` 关闭） |
| `DEVBOARD_SYNC_TICK_MS` | `60000` | 定时同步轮询间隔（`0` 关闭） |
| `DEVBOARD_SCHED_TICK_MS` | `20000` | 脚本定时调度轮询间隔 |
| `DEVBOARD_MCP_ALLOW_RUN` | 空 | MCP `run_script` 总开关（`1` 才允许 MCP 触发执行） |
| `DEVBOARD_NOTIFY_ALLOW_HOSTS` | 空 | 出站 Webhook 主机白名单（逗号分隔，支持 `*.example.com` 通配）；默认拒绝内网 / 回环 / 保留地址（SSRF 防护），命中白名单才放行 |
| `DEVBOARD_NOTIFY_ALLOW_PRIVATE` | 空 | 设 `1` 放行全部内网 / 回环 Webhook 目标（仅建议本机或纯内网部署） |
| `DEVBOARD_ENV_PROBE_TTL_MS` | `300000` | 执行环境指纹里 npm / python 版本探测结果的缓存时长（毫秒，`0` 关闭缓存） |
| `DEVBOARD_ENV_GIT_TTL_MS` | `5000` | 环境指纹里 git 状态（`git_head` / `git_dirty`）的缓存时长（毫秒，`0` 关闭缓存） |
| `PYTHON_BIN` | `python` | 资料库同步脚本使用的 Python 解释器 |
| `DEVBOARD_DATA_DIR` | `server/data` | 注册库（项目登记表）所在目录，测试隔离用 |

## 快速开始

**环境要求**：Node.js ≥ 22.5（数据层 `node:sqlite` 需要）与 Python 3（资料库写入与迁移工具，详见下方「运行时依赖与边界」）。

**Windows 一键启动**：双击根目录 `start.bat`——自动检查 `node` / `npm` / `python`、按需安装依赖，一个窗口内后台起后端、前台跑前端（三个端口若被旧进程占用会先结束旧进程再重启，保证加载最新代码）。启动后访问前端（默认 `http://localhost:5175`，后端 API `http://127.0.0.1:5180`）；关闭该窗口即同时停止前后端。

**仅 MCP 接入（免 clone）**：已发布到 npm，AI 侧只需注册 MCP，无需启动 Web 服务——
```json
{
  "mcpServers": {
    "dev-board": {
      "command": "npx",
      "args": ["-y", "@jy02534655/dev-board-mcp"]
    }
  }
}
```
在 TeleAgent「工具设置」粘贴即可，AI 对话中直接调用 62 个工具管理项目台账。

手动启动、MCP 接入配置、第一次使用的完整步骤见 [`docs/快速上手.md`](https://github.com/jy02534655/dev-board/blob/main/docs/快速上手.md)。

> **暴露面与令牌**：默认只监听本机、无需令牌。若把 `HOST` 设为非本机地址（如 `0.0.0.0`），必须同时设置 `DEVBOARD_TOKEN`，否则拒绝启动；启用令牌后除 `GET /api/health` 公开外，所有读写接口（含 GET）均需携带令牌（`Authorization: Bearer <token>` / `?token=` / Cookie）。

## 文档导航

| 文档 | 内容 |
|---|---|
| [`docs/系统架构设计.md`](https://github.com/jy02534655/dev-board/blob/main/docs/系统架构设计.md) | 架构权威稿：定位与边界、运行形态、分层、数据与权威源、核心模块、写链路、接口契约、前端、安全、工程与门禁、演进与风险 |
| [`docs/快速上手.md`](https://github.com/jy02534655/dev-board/blob/main/docs/快速上手.md) | 环境要求、启动、MCP/REST 接入、第一次使用 |
| [`docs/数据模型.md`](https://github.com/jy02534655/dev-board/blob/main/docs/数据模型.md) | 表结构、枚举全集、REST 端点、MCP 62 工具清单、闭环口径、迁移工具 |
| [`docs/项目硬约束.md`](https://github.com/jy02534655/dev-board/blob/main/docs/项目硬约束.md) | 门禁互斥 / 调试排队 / 需求闭环 / Bug 台账 / 提交纪律 |
| [`docs/需求台账.md`](https://github.com/jy02534655/dev-board/blob/main/docs/需求台账.md) · [`docs/验收清单.md`](https://github.com/jy02534655/dev-board/blob/main/docs/验收清单.md) | 需求与验收权威源（计划↔需求互链写回此处） |

## 硬约束（每个项目一份）

本机多会话并发是卡死电脑的主要来源。所有项目遵守同一条硬约束：原文见 [`docs/项目硬约束.md`](https://github.com/jy02534655/dev-board/blob/main/docs/项目硬约束.md)，各项目落在自己根目录的 `AGENTS.md`。

1. **门禁互斥**：跑门禁前先查是否已有门禁在跑，有就等待或跳过。经 dev-board 触发时服务端已内置——同一脚本返回 `skipped`，同项目其它脚本在跑返回 `queued` 排队；直接跑命令要先查锁/进程。
2. **调试排队**：同一时间同一项目只允许一个会话启动程序类操作；已在运行就复用，被占用就排队或跳过，需要独占时用 `.dev-board/locks/<用途>.lock`（用完即删）。
3. **禁止**：并发跑门禁；运行期间清理日志/产物目录；多会话同时起引擎或两个 dev server；无提示 kill 别人的进程。被跳过或被排队的检查必须写明原因，**不得写成通过**。
4. **需求→计划→测试记录闭环**：新计划必须关联需求；计划完成前必须有测试用例与至少 1 条通过的测试记录（详见硬约束第四节）。
5. **代码提交**：完成计划、修复 Bug 并验证通过后，无特殊情况直接 `git commit`（message 带计划 / Bug 编号），无需逐次请示（详见硬约束第八节）。

新项目登记进 dev-board 时，把 `docs/项目硬约束.md` 的各节自动写入该项目 `AGENTS.md` 的托管块（`constraints.js` 的 `initProjectConstraints`，块外自定义内容保留）。

## 需求闭环口径（摘要）

- **需求派生状态**由关联计划状态 + 测试记录计算，不读手写 `impl_status`：无计划 → 未承接；计划全 planning → 已排期；有 in_progress → 进行中；部分 done → 部分完成；计划全 done 时最近一次测试失败 → 测试未通过（历史通过不算）、有 passed → 已实现、无记录 → 待测试；人工归档固定「已归档」。
- **闭环缺口**：需求侧 `no_plan | no_test_case | no_test_group | no_test_record | no_pass | no_acceptance | done_without_pass`（`no_test_case` 按关联计划的 `plan_test_case` 验收用例判定，`no_test_group` 表示未绑定用例库用例组）；计划侧另有 `no_requirement` 与 `last_run_failed`。
- **计划完成门槛**：至少 1 条关联需求 + `config.test_cases` 非空 + 至少 1 条 `status=passed` 的测试记录（脚本或人工验证均可）。完整口径与查询接口见 [`docs/数据模型.md`](https://github.com/jy02534655/dev-board/blob/main/docs/数据模型.md) §4。

## 目录结构

```
dev-board/
├── docs/                # 快速上手 / 数据模型 / 硬约束 / 需求台账 / 验收清单
├── server/             # 后端（Express + SQLite）
│   ├── src/
│   │   ├── core/       # db.js / validation.js / schemas.js / managers.js
│   │   ├── routes/     # REST 路由
│   │   └── mcp/        # MCP Server（stdio）
│   └── data/           # registry.db（仅项目登记表）
├── tools/              # 迁移与资料库同步工具
├── web/                # 前端（Vue 3 + Element Plus）
└── tests/              # 回归脚本（run_all.mjs 统一入口；临时测试数据在 tests/.tmp-test-data/）
```

## 数据迁移（示例）

`tools/migrate_legend_docs.py` 把目标项目 `docs/plans/**` 与 `docs/bugs/**/*.md` 迁入该项目 `.dev-board/dev-board.db`（幂等，`--rebuild` 清空重建）；`tools/sync_legend_library.py` 幂等重建资料库三张派生表。工具本身通用，换项目时替换输入路径即可。详见 [`docs/数据模型.md`](https://github.com/jy02534655/dev-board/blob/main/docs/数据模型.md) §6。

**换机迁移（数据包）**：项目卡片上的「导出数据包」会打包一个 zip（`manifest.json` + `data.json` 全表 + `uploads/` 附件）；在新机器上新建项目后点「导入数据包」即可全量恢复（附件路径自动重写到新项目目录）。对应接口：`GET /api/export/zip?project_id=` 与 `POST /api/import/zip?project_id=&confirm=true`（body 为 zip 二进制）。

## 验证

```powershell
cd web && npm run build     # 前端构建
cd server && npm test       # 自动起临时端口与临时数据，依次跑：编码守卫 / REST 全链路 / 门禁互斥 / 执行闭环 / 修复回归 / 令牌鉴权 / MCP 冒烟（可选 UI 冒烟）
```

回归脚本入库在 `tests/`（`tests/run_all.mjs` 统一入口），默认用临时端口与临时数据目录，不触碰运行中的实例与真实项目库；UI 冒烟依赖 Playwright 与已构建的 `web/dist`，缺失时自动跳过。

## License

[MIT](LICENSE)
