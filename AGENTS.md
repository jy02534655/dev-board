# AGENTS.md — dev-board 项目约定（开工前必读）

> 适用范围：本仓库内所有人类与 AI 会话。开工前先读完本文件。
> 本文件是「每个项目一份」的规则入口之一；硬约束原文见 `docs/项目硬约束.md`，新项目登记进来时要把对应章节复制到该项目的 `AGENTS.md`。

---

## 1. 项目定位与数据边界

- 计划 / Bug / 测试脚本 / 资料的可视化管理工具，**只注册和调用**测试脚本，不负责写脚本。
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
python .temp/rest_regress.py       # REST 全链路回归（隔离临时项目，跑完即删）
node .temp/mcp_smoke.mjs           # MCP 冒烟
node .temp/lib_regress.mjs         # 资料库写入回归（隔离临时项目）
```

- 回归脚本默认连 `http://127.0.0.1:5180`；没有服务时用临时端口自建实例验证，不要打断用户的服务。
- 真实库（`E:\游戏\我的传奇\.dev-board\dev-board.db`）零写入是回归的硬要求。

---

## 6. 项目注册时自动写入约束（强制）

### 6.1 自动链路

新项目通过 dev-board 注册（`create_project` / `POST /api/projects`）时，**自动**执行：

1. 把 `docs/项目硬约束.md` 的「一、门禁互斥」「二、调试排队」「三、检查清单」「四、需求→计划→测试记录闭环」四节写入项目 `AGENTS.md`（已有则跳过，不覆盖已有内容）；
2. 创建项目 `docs/需求台账.md` 骨架（如不存在）；
3. 创建项目 `docs/验收清单.md` 骨架（如不存在）。

实现：`core/constraints.js` 的 `initProjectConstraints()`，由 `createProject()` 在注册后自动调用。

### 6.2 手动触发

已注册但 AGENTS.md 缺约束章节的项目，可手动补写：

- REST：`POST /api/projects/:id/init-constraints`
- MCP：`init_project_constraints` 工具（传 `project_id`）

### 6.3 AI 操作约定

- AI 新建项目后无需手工复制约束章节；注册接口已自动写入。
- 如项目 AGENTS.md 已有约束章节（非 dev-board 写入），跳过不覆盖。
- 资料库三表（doc/acceptance/requirement）的源 Markdown 是本体，骨架创建后仍需走 REST/MCP 接口写入内容。
