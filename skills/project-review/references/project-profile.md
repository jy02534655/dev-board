# dev-board 项目事实档案与只读扫描清单

> 用于让评审落在真实代码上，而不是套通用模板。目录/行数为一次快照，评审时必须以当前工作树为准复核。

## 1. 技术栈与边界

- 后端：Express + Node 内置 `node:sqlite`，默认只监听 `127.0.0.1:5180`；每个项目一个本地库 `<项目路径>/.dev-board/dev-board.db`，附件在 `.dev-board/uploads/`；`server/data/registry.db` 只存项目登记表。
- 前端：Vue 3 + Element Plus + Pinia + vue-i18n + Vite，默认 `5175`；纯 JavaScript（无 TypeScript）。
- MCP：`server/src/mcp/server.js`（stdio）暴露工具，与 REST 共用校验层。
- 运行时依赖：资料库三类写入（doc/acceptance/requirement）需 `spawn(PYTHON_BIN || 'python', ...)` 调 `tools/sync_legend_library.py` 重建派生表；其余不依赖 Python。
- 进程内状态：脚本运行队列（同项目串行 FIFO）与定时调度在 Web 服务进程内；仅挂 MCP 时定时任务不触发；同一项目库不要同时开多个服务实例。

## 2. 真实目录速查

| 路径 | 内容（快照） | 评审关注点 |
|---|---|---|
| `server/src/index.js` | 服务入口、鉴权、静态托管、端口绑定 | 监听地址、令牌/Cookie、错误处理、请求体上限 |
| `server/src/core/` | 24 个核心模块：`db.js`、`schemas.js`、`validation.js`、`managers.js`、`closure.js`、`constraints.js`、`libraryWrite.js`、`sync.js`、`backup.js`、`netGuard.js`、`housekeeping.js` 等 | `validation.js` 是否为所有写操作唯一入口；`managers.js`（约 3438 行）的巨石与职责边界；`db.js` 的 ALTER 平滑迁移 |
| `server/src/routes/` | 21 个 REST 路由文件，薄封装转调 managers | 统一 `{success, data, errors}` 响应；分页语义；输入日志/审计缺口 |
| `server/src/mcp/server.js` | MCP Server（单文件约 1046 行，历史报告称 62 工具） | 与 REST 语义一致性、工具注册可维护性、参数校验 |
| `web/src/main.js` | 全量注册 ElementPlus 与全部 `@element-plus/icons-vue`；已注册 `app.config.errorHandler` 全局错误兜底 overlay | 首屏包体积；全局错误处理是否真正覆盖异步错误 |
| `web/src/views/` | 15 个业务目录，多为 index/edit/detail 三件套 | 列表页筛选/搜索/tab 重复；单文件规模；弹窗与表单一致性 |
| `web/src/api/` | 19 个按实体拆分的请求封装 | 统一 `web/src/utils/request.js`；`Back` 系列与非 `Back`（失败返回 undefined）误用 |
| `web/src/composition/` | `table/Data.js`、`table/querySync.js`、`table/pageRefresh.js`、`dialog/*`、`form/*`、`view/Form.js`、`navStore.js`、`projectStore.js` | 单例 reactive 跨页共享状态；`ajax()` 静默失败后 undefined 流入模板 |
| `web/src/components/` | `CopyActions`、`CopyId`、`ListSort`、`SavedViews`、`TestCaseDialog` 及 `execution/`、`file/`、`sync/`、`brand/` | 设计 token 一致性、组件职责、空态/错误态 |
| `web/src/router/index.js`、`styles/common.css`、`locales/`、`i18n.js` | 路由懒加载、4 主题 + 暗色 CSS 变量、中英文案 | 404 兜底、i18n 中英同步、字面花括号插值风险 |
| `tests/` | 30+ 脚本，`tests/run_all.mjs` 统一入口 | 回归覆盖缺口、真实项目库零写入、UI 冒烟依赖 Playwright |
| `tools/` | Python 同步/迁移脚本 | 参数注入、编码、幂等性 |

## 3. dev-board 约定核查点（违反即按 P1/P2 定级）

1. **写操作校验**：REST 与 MCP 共用 `core/validation.js`，未知字段与非法枚举一律拒绝；新枚举同步 `schemas.js`、`db.js`、前端 i18n（zh + en）。
2. **列表接口**：不传 `page`/`limit` 返回全部，传了才分页。
3. **弹窗表单**：统一 `compositionDialogForm` + `submitDialogForm`，保存后关窗并刷新，编辑必带 `id`。
4. **数据库迁移**：走 `db.js` 平滑 `ALTER`，老库启动自动补齐；不得手改 `.dev-board/dev-board.db` 结构。
5. **需求闭环**：新计划必关联至少 1 条需求，创建时即登记 `config.test_cases`；`status=done` 前须有非空测试用例、通过测试记录、已入库并关联的测试脚本。
6. **转需求标识**：`bug.status='transferred'` 必填 `plan_id`；Bug 侧显示「转需求」徽标与关联计划状态；计划侧显示「由 Bug 转需求」及数量；只增不改。
7. **Bug 台账**：评审/回归发现的可验证问题需录入 `create_bug`/`update_bug`（open→fixed），写清 `source`/`fix_info`，不得绕过服务直接改库（服务未启动除外）。
8. **i18n**：中文主文案、en 同步；文案里不要写会被 vue-i18n 当插值的字面花括号。
9. **安全边界**：Host 白名单、令牌鉴权（`timingSafeEqual`）+ HttpOnly Cookie、Markdown `sanitizeHtml`、Webhook SSRF 防护 `netGuard.js`。
10. **门禁互斥与验证命令**：`cd web && npm run build`、`cd server && npm test`（临时端口 5199 + 临时数据）；运行前先查锁/进程/端口。

## 4. 只读扫描命令（Git Bash，不产生写入）

```bash
# 文件规模 Top 30
find server/src web/src tests -type f \( -name "*.js" -o -name "*.vue" -o -name "*.mjs" \) -exec wc -l {} + | sort -nr | head -30

# 危险/可疑模式（结果仅作线索，须回源码确认）
grep -rnE "v-html|innerHTML|outerHTML|dangerously" web/src
grep -rnE "eval\(|new Function\(|child_process|spawn\(|exec\(|execSync\(" server tools tests
grep -rnE "JSON\.parse\(|JSON\.stringify\(" server/src | head -40
grep -rnE "\$\{.*\}|SELECT .*\+|INSERT .*\+|UPDATE .*\+|DELETE .*\+" server/src/core | head -40
grep -rnE "TODO|FIXME|HACK|XXX|临时|待完善" server/src web/src | head -40
grep -rnE "localhost|127\.0\.0\.1|0\.0\.0\.0|token|secret|password" server/src/config server/src/core | head -40

# 模块依赖与循环依赖线索
grep -rnE "^import .* from ['\"]" server/src web/src/api web/src/composition | head -60

# i18n 引用与定义键核对（可用 node 只读脚本）
grep -rhoE "\bt\(['\"][A-Za-z0-9_.]+['\"]" web/src | sort -u | wc -l
```

> 注意：不要用 `grep`/`rg` 绕过专用检索工具去做搜索任务；在技能文档中列出命令是为了说明可验证的证据来源，实际执行时优先用文件检索工具，命令仅用于统计与复核。

## 5. 历史热点复核清单（来自 `docs/项目通篇检测报告-2027-01-01.md`）

以下是**历史观察项**，不是当前结论。每次评审先核对是否已修复，禁止直接复制进报告：

- `server/src/core/managers.js` 约 3438 行巨石；六个列表页筛选逻辑高度重复。
- 首屏产物过大（无 `manualChunks`，Element Plus + 全量图标 + `marked`/`highlight.js`/`lodash`）。
- 前端零单元测试；移动端筛选栏溢出；无 404 兜底页。
- `SyncDialog` 偏大且有未用变量；ESLint 历史上有百余条 warning。
- **已变化项示例**：`web/src/main.js` 当前已注册 `app.config.errorHandler` 全局错误兜底 overlay，历史报告中「无全局错误边界」的描述已过时——务必以当前源码为准。
