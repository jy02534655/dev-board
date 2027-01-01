# dev-board 项目评审技能（整合版）

本目录是安装在**项目根目录**下的评审技能集合，当前包含一个整合技能：

| 技能 | 路径 | 用途 |
|---|---|---|
| `project-review` | `skills/project-review/SKILL.md` | dev-board 全栈评审：项目结构 / 代码细节 / 安全 / UI 交互，统一按 **P0~P3** 分级输出 |

## 整合来源

`project-review` 由以下 4 个 SkillHub/ClawHub 技能的规则与模板去重、改写并按 dev-board 实际技术栈定制而成，原始包未直接保留以减少重复与冲突：

- `fec-code-review`（Frontend Code Review，bovinphang）— 前端 10 维评审、证据与去重规则、分级报告模板
- `advanced-code-review`（code-review-v2）— 多语言代码审查清单、模块边界/循环依赖、架构评审模板（内聚/耦合/扩展性）
- `phy-ux-reviewer` + `phy-ui-reviewer`（Canlah AI）— Nielsen 10 条可用性启发式、UI 代码视觉/组件/响应式检查
- `securityreview`（kylehuan）— 源码安全审计清单（硬编码密钥、访问控制、注入、不安全数据处理）

另参考 `architecture-review` 的架构维度（功能性/性能/可用性/扩展性/安全性/可维护性/成本），并按「本机单机工具」场景裁剪。

## 如何使用

1. 在对话中说「评审当前项目」「做一次 P0~P3 代码/架构/UI 评审」等触发词，并告知评审范围（全量或指定目录/模块）。
2. 若需要 WorkBuddy 自动发现该技能，可把 `skills/project-review` 复制或链接到项目级技能目录 `.workbuddy-ai/skills/project-review`（`.workbuddy-ai/` 已在 `.gitignore` 中，不入库）。
3. 评审默认**只读**，报告在对话中输出；用户要求落盘时写入 `docs/review/review-YYYY-MM-DD-HHmm.md`。

## 分级口径

| 级别 | 含义 |
|---|---|
| P0 | 阻塞：数据损坏/丢失、安全漏洞、崩溃白屏、闭环失效 |
| P1 | 高风险：功能缺陷、明显性能瓶颈、竞态、核心路径缺测试 |
| P2 | 可维护性：重复代码、巨石模块、命名/复杂度、UI 状态缺失 |
| P3 | 建议：风格、注释、微优化 |

源技能级别的映射见 `skills/project-review/SKILL.md` 第 4 节。
