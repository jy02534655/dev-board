# tests/longterm — dev-board 长期自动回归

面向 dev-board 自身的长期回归入口：**模块功能 + 交互/布局一致性 + 提交驱动用例更新**。
所有写入只落在隔离临时项目与隔离数据目录，运行结束删除测试数据；云端同步模块按需求排除。

## 快速开始

```bash
# 在仓库根目录
node tests/longterm/run.mjs --build      # 首次或前端改动后构建 dist
node tests/longterm/run.mjs              # 复用已构建的 dist
cd server && npm run test:longterm       # 等价入口
```

退出码：`0=通过`、`1=有失败`、`2=未完成`（UI 跳过 / 被锁 / 环境不足）。
报告：`tests/longterm/reports/latest.md`、`latest.json`，历史 JSON 在 `reports/history/`。

## 覆盖范围

| 模块 | 功能用例 | 布局/交互 |
| --- | --- | --- |
| 项目 / 需求 / 计划 / Bug / 测试脚本 / 测试记录 / 资料 / 分类管理 / AI 设置 / 约束管理 | ✅ API 全链路 + 数据清理 | ✅ |
| 菜单管理 | UI-only（导航排序） | ✅ |
| 云端同步 | ❌ 按需求排除（不触发任何同步请求） | 仅导航入口可见性 |

`cases/catalog.json` 是唯一用例目录：
- 模块级用例 id、名称、`enabled`、模块路由/列表接口/卡片选择器；
- `shared` 是跨模块交互与布局用例；`hygiene` 是清理校验；`auto` 是提交驱动用例的元检查。

新增/调整用例：
1. 在 `cases/catalog.json` 增加或修改用例条目；
2. 在 `impl/<模块>.mjs` 导出同名 `cases['LT-XXX']` 函数；
3. 运行器会预检“目录用例 ↔ 实现”一一对应，**缺实现直接失败**，不会静默跳过。

## 交互与布局一致性

Playwright 使用 `vite preview` + 隔离后端，检查：
- 左侧导航顺序/激活态、各模块页面标题；
- 页面留白、标题字号/字重/字体、纵向间距；
- 列表卡片头部两端对齐、编号字体、标题两行截断、操作行右对齐/虚线分隔、复制按钮组；
- 新增/编辑弹窗底部按钮顺序与内边距；
- 筛选/搜索、状态 tab、缺口 chip、复制下拉、资料 tab、测试记录抽屉、分类搜索、AI 卡片、约束表、菜单排序；
- 1280 / 1440 宽度无横向溢出。

已知例外（报告会写入“环境与限制”）：
- 需求卡片头部含批量选择复选框，容器高度比其它列表多 12px（`card_header_height_tolerance: 12`）；
- 菜单管理是独立设置页，留白/标题采用自定义布局，不参与列表页统一性对比（`layout_note`）。

## 提交驱动的用例自动更新

每次运行（可用 `--no-auto-update` 关闭）读取 git 提交记录：
- 解析 `type(scope): subject`，结合改动文件映射到模块；支持 `feat/fix/ui/perf/refactor/test/revert`；
- 每个提交 + 每个模块只生成一条 `auto-<模块>-<short>` smoke 用例，追加到 `.state/auto_cases.json`；
- `sync` 相关提交只记录到 `.state/auto_changelog.md`，**不生成同步用例**；
- 自动用例只增不改：人工禁用后不会被重新启用；累计超过 400 条淘汰最旧；
- 首次运行默认从 `HEAD~12` 开始，之后以 `.state/state.json` 的 `last_commit` 为基线；rebase 导致基线失效时自动回退并在报告中标注。

常用参数：
```bash
node tests/longterm/run.mjs --since=<sha>       # 指定起始提交
node tests/longterm/run.mjs --baseline=<sha>    # 基线失效时的回退提交
node tests/longterm/run.mjs --update-only       # 只更新自动用例，不跑测试
```

自动用例执行时：API 列表接口必须 200；UI 页面必须渲染成功；UI-only 模块只校验页面渲染。

## 隔离与清理

- 临时项目：`tests/longterm/.tmp/run-<时间>-<pid>/project`
- 隔离注册库：同目录 `data/`（`DEVBOARD_DATA_DIR`）
- 隔离 AI 配置：同目录 `config/`（`DEVBOARD_CONFIG_DIR`，不会写 `server/config/ai-config.json`）
- 运行结束：按 脚本→Bug→计划→需求→项目 顺序删除；再删除临时项目目录、隔离数据目录、运行目录；
- 校验：`plans/bugs/scripts/requirements/links` 列表残留必须为 0，项目登记移除，目录不存在；
- 文档/验收条目没有删除接口，测试记录含人工验证，它们只存在于临时项目库，随项目目录与隔离数据目录一并删除（报告会写明）；
- 真实库文件变化只告警（可能有其他会话写入），本套件不写真实项目库。

## 调试锁与门禁

- 运行前获取 `.dev-board/locks/longterm-test.lock`（会话标识 + PID + 时间）；已有运行中实例时直接退出 `2`，不绕过、不并发。
- 通过 dev-board `run_script` 触发时，服务端门禁互斥/同项目 FIFO 已生效；脚本自身只启动隔离端口，不碰 5180/5175。
- 前端构建建议独立执行或 `--build`；`web/dist` 早于源码时报告标注“可能过期”，可用 `--build` 重建。

## 目录结构

```
tests/longterm/
  run.mjs                  # 入口：锁 → 自动用例 → 预检 → 隔离服务 → 功能 → UI → 自动 smoke → 清理 → 报告
  cases/catalog.json       # 人工维护的模块/用例目录
  impl/<模块>.mjs          # 按用例 id 注册的功能检查
  lib/
    server.mjs             # 隔离服务、预览、构建、调试锁
    seed.mjs               # 种子数据 + 清理 + 清理校验
    functional.mjs         # 用例调度与预检
    ui.mjs                 # Playwright 布局/交互检查
    autocases.mjs          # git 提交 → 自动用例
    git.mjs                # git 读取与模块映射
    report.mjs             # Markdown/JSON 报告
  .state/                  # 运行状态、自动用例、变更记录（gitignore）
  reports/                 # 报告（gitignore）
  .tmp/                    # 隔离临时项目/数据/配置（gitignore）
```

## 与 dev-board 集成

脚本已注册到本项目「测试脚本」模块：
- 名称：长期自动回归（模块功能+布局一致性+提交驱动用例）
- 命令：`node tests/longterm/run.mjs`
- 类型：`e2e`，超时 900s

可在计划详情里关联并一键执行；执行记录会带 `plan_id`，满足计划完成门槛的“通过测试记录”要求。
