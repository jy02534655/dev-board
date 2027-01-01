# 项目文档 Skills（根目录）

本目录存放面向「dev-board」的两个文档写作 skill，按项目实际治理约束重写；原 `project-review` 评审 skill 及其 references 已删除，不保留上游原始副本。

## 目录结构

```
skills/
├── architecture-design-doc/          # 编写/修订系统架构设计文档
│   ├── SKILL.md                      # 工作流、写作红线、风格约束
│   ├── references/
│   │   ├── project-facts.md          # 项目事实基线（技术栈/目录/权威源/术语/文档地图/已知热点）
│   │   ├── outline.md                # 架构稿章节骨架与每章写作要点
│   │   └── checklist.md              # 成稿自检清单
│   └── assets/template.md            # 可复制骨架（含元信息与修订记录表）
└── tech-solution-doc/                # 编写技术方案文档
    ├── SKILL.md                      # 工作流、方案红线、闭环动作
    ├── references/
    │   ├── project-facts.md          # 事实与约束（数据边界/校验/迁移/测试隔离/台账接口）
    │   ├── outline.md                # 方案章节骨架与写作要点
    │   └── checklist.md              # 方案自检清单
    └── assets/template.md            # 可复制方案模板
```

## 使用方式

| 场景 | Skill | 触发语示例 | 默认产物 |
|---|---|---|---|
| 系统架构设计文档 | `architecture-design-doc` | 写系统架构设计、更新架构文档、补总体架构、模块划分 | `docs/系统架构设计.md`（新建/增量修订）或 `docs/架构设计-<主题>-YYYY-MM-DD.md` |
| 技术方案文档 | `tech-solution-doc` | 写技术方案、方案对比/选型、改造方案、迁移方案、优化方案 | `docs/技术方案-<主题>-YYYY-MM-DD.md` |

两者默认**只写文档**：不改业务代码、不跑门禁、不重启 5180/5175、不写项目库；涉及功能改动时按 `AGENTS.md` 第七节先录需求/建计划/建 Bug，未落库的在文档元信息标「待录（原因）」。

自动发现：两个 skill 已镜像到项目级技能目录 `.workbuddy-ai/skills/`（`.workbuddy-ai/` 已在 `.gitignore` 中，不入库）；更新 `skills/` 后请同步镜像。

## 整合说明

- 由原 `project-review`（整合版评审 skill）重构而来：保留并项目化了事实基线、证据优先（`path:line`）、硬约束清单与自检清单，转为面向「架构文档 / 技术方案」的写作规则与模板；评审类 skill、6 份评审 references 及根目录学习缓存 `.loomy-skill-learned-*` 已删除。
- 事实基线随开发过期时，以仓库实际（`server/src/index.js`、`server/src/core/db.js`、`web/package.json`、`AGENTS.md` 托管块、`docs/数据模型.md`、`docs/项目硬约束.md`）为准，并回写对应 `references/project-facts.md`。
- 两个 skill 相互独立、各自带完整 `references/project-facts.md`，但不要在两份文件里放会漂移又互不一致的硬编码计数；数字带日期口径或写「以代码为准」。
