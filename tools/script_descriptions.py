#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
script_descriptions.py — 测试脚本功能详细说明（统一数据源）

说明内容基于「我的传奇」仓库内脚本源码实际逻辑整理，覆盖：
  测什么功能 / 环境与前置依赖 / 产物报告位置 / 注意事项（参数写法、已知问题修复）。

用法：
  python tools/script_descriptions.py            # 直接写入目标项目库（幂等）
  python tools/script_descriptions.py --db PATH  # 指定项目库路径
  也可被 migrate_legend_docs.py 导入（BY_ID / BY_NAME）。
"""
import argparse
import sqlite3
from pathlib import Path

# 按脚本名称匹配（16 条已注册脚本，覆盖旧随机 id 与固定 id）
BY_NAME = {
    "GUT 全量单测": (
        "测什么：通过 check_all.py --gut 用 Godot headless 执行 tests/unit/ 下自动发现的全部 GUT 单元测试，"
        "覆盖战斗、寻路、掉落、背包、任务、技能等游戏逻辑与规则断言。\n"
        "环境/前置：需要 Godot（由 tools/gate/gate_common.py 的 find_godot() 查找，或设置 GODOT_BIN 环境变量）。\n"
        "产物/注意：测试日志与汇总报告输出到 reports/latest/ 下。想只跑单个测试文件可在命令后追加 --test=<测试文件路径>。"
    ),
    "commit 门禁": (
        "测什么：提交前统一自动测试门禁（--stage=commit），相当于核心层测试套件 check_all --mode=core，"
        "外加测试目录 Merkle 哈希指纹/可见性比对（防止悄悄改动或删除测试目录，指纹变化记 WARN 提示但不阻塞）。"
        "测试清单自动扫描 tests/unit/test_*.gd 生成，不维护硬编码名单；缺素材导致的 SKIP 统一以 tests/auto/known_failures.json 登记为准。\n"
        "环境/前置：需要 Godot（find_godot 查找或 GODOT_BIN）。\n"
        "产物/注意：每次运行的所有阶段日志集中放在同一目录，状态记录在 .temp_assets/auto_test_gate_state.json。"
        "退出码 0=通过 / 1=失败 / 2=环境缺失 / 3=被阻断。params 可改 --stage=nightly（完整全量+探针+棘轮）或 weekly（周级）。"
    ),
    "合同检查": (
        "测什么：资源与配置契约静态校验（纯 Python，不需要 Godot）。检查 project.godot、.tscn、.tres、"
        "resources/**/*.json 与碰撞层登记，校验物品、怪物、技能、任务、成就、NPC、副本、商店、图鉴、掉落表等数据类的"
        "身份字段（item_id、monster_id、skill_id 等）与资源引用接线是否断裂；只查已确认身份字段，不会把 drop_table_id 等引用字段误判成身份。\n"
        "环境/前置：无 Godot 依赖，开箱即跑。\n"
        "产物/注意：退出码 0=无 ERROR / 1=存在 ERROR / 2=运行失败。内容数值语义（掉落/强化/任务等）由「内容配置校验」负责，本项不重复。"
        "默认只打印结果，如需 JSON 报告可在 params 写 {\"--json\": \"reports/latest/contracts.json\"}（展开为 --json=路径）。"
    ),
    "覆盖率棘轮": (
        "测什么：地图覆盖率棘轮，只防退化。把当前探针结果 probe_<地图>.json 与基线 tests/auto/baselines/coverage_ratchet.json 对比："
        "覆盖率 coverage_ratio 相对下降超过容忍度（默认 20%）判 FAIL；p95_nearest 相对上升超容忍度判 FAIL（怪离玩家变远）；"
        "可走格总数 total_walkable 变化超过 10% 记 WARN 提醒人工确认地图/掩码变更。标记 enforce=false 的地图只报告不阻断。\n"
        "环境/前置：纯 Python 不需要 Godot，但需要有跑过探针产生的 probe_<地图>.json 数据，否则该图显示 SKIP。\n"
        "产物/注意：退出码 0=PASS（含缺基线/无 probe 数据的 SKIP）/ 1=FAIL / 2=缺数据。适合接在全量地图探针跑完之后做回归卡口。"
    ),
    "E2E 冒烟": (
        "测什么：单跑一条端到端自动流程冒烟。直接以 headless 模式调 Godot 执行 --auto-e2e（不经过 check_all.py 的完整编排和门禁汇总），"
        "快速验证游戏核心流程（建角、进图、基础链路）能否跑通。\n"
        "环境/前置：需要 Godot，且 e2e_one.cmd 内写死了绝对路径 E:\\Tools\\Godot472\\Godot_v4.7.2-stable_win64_console.exe（已确认本机存在）；换机器需改该 .cmd 文件。\n"
        "产物/注意：全部运行输出重定向到 reports/latest/e2e.log，失败时打开这个日志文件看具体卡点。因直连 Godot 不经过 check_all，退出码/汇总口径比 check_all 简化。"
    ),
    "仿真人冒烟": (
        "测什么：仿真人基础冒烟。通过 SIM 真实输入通道（Input.parse_input_event 发送真实鼠标点击/按键事件）运行 "
        "resources/data/sim/human_smoke.json 场景，验证基础操作链路在模拟真人输入下能走通。运行时使用独立隔离的 user:// 存档目录，不污染真实玩家存档。\n"
        "环境/前置：需要 Godot（默认 headless 运行；在 params 加 {\"--windowed\": true} 注意 argparse 布尔写法问题，建议直接在命令后加 --windowed 开窗口留图）。\n"
        "产物/注意：汇总报告在 reports/latest/human_suite/<run_id>/summary.{json,md}，单场景明细 report.json 与 stdout.log 在同目录子文件夹。"
        "它只替代功能逻辑类人工验收，手感、美术、音效、帧率观感仍需真人判断。原注册命令 --case human_smoke 参数有误（工具只支持 list/validate/coverage/run 子命令），已修正为 run --name human_smoke。"
    ),
    "资产检查": (
        "测什么：素材预检（L0 层），纯 Python 不需要 Godot。专门扫描 assets、tests/render/baseline、resources/audio/original 里的 "
        "Git LFS 指针文件（约 130B 的占位文本而非真实贴图/音频），统计未下载比例，对照 tests/auto/asset_requirements.json 检查必需素材是否缺失、"
        "渲染/UI 基线 PNG 是否可用，从而在启动引擎前区分「仓库素材没拉全的环境问题（ENV_MISSING）」和「真实配置/仓库错误」。\n"
        "环境/前置：纯 Python 即可；缺素材是否阻断由参数和 tests/auto/known_failures.json 白名单共同决定。\n"
        "产物/注意：默认报告写到 reports/latest/assets_precheck.json。已登记或未被要求的素材缺口返回 0；未登记的必需素材缺失返回 1；"
        "若加 --require-assets（直接加在命令后），素材不完整时返回 3 阻断引擎测试。"
    ),
    "全图连通审计（地图全格可达）": (
        "测什么：地图网格连通与跨图连通审计。验证每张地图内部可走格之间的可达性、出生点覆盖情况以及跨地图（物理出口/传送点）是否连得通。"
        "底层通过 check_all --gut 调用 GUT 测试 tests/unit/test_map_connectivity_audit.gd 在引擎内真实计算。\n"
        "环境/前置：需要 Godot（headless 跑 GUT）。\n"
        "产物/注意：报告写到 reports/latest/map_connectivity_full.json（含 probe_points 采样点，是「全图巡路」探针的输入，跑全图巡路前必须先跑这条）。"
        "当前 --all 不带 --strict 时按「夜间全量口径」只出报告不判红（个别孤岛地图不会让退出码变 1，退出码仍为 0）；要当严格门禁请直接在命令末尾加 --strict（退出码 1=有不可达，2=环境/参数错误）。"
    ),
    "全图巡路（地图点位仿真人探针）": (
        "测什么：把「全图连通审计」报告里的采样点变成真实鼠标点击！读取 map_connectivity_full.json 里的 probe_points 自动生成 SIM 场景，"
        "在 Godot 内用 Input.parse_input_event 模拟点击地图格子、触发游戏内真实寻路，并用 near_grid 断言玩家真的走到了那一格。"
        "专门抓「网格数据看着连通，但玩家鼠标点过去卡住不动 / 寻路算不通」的问题。\n"
        "环境/前置：① 必须先执行过「全图连通审计」生成 reports/latest/map_connectivity_full.json，否则直接报错退出（退出码 2）；② 需要 Godot。\n"
        "产物/注意：--all 覆盖报告内所有带 probe_points 的地图，默认每张图抽 4 个点（可用 params {\"--points\": 8} 加密采样）。"
        "场景与报告输出在 reports/latest/map_probe/ 下；退出码 0=全部到达 / 1=有点位未达 / 2=报告缺失或参数错误。耗时较长（超时 40 分钟），适合针对性或夜间跑。"
    ),
    "全量点位可达性基线": (
        "测什么：全量地图点位可达性基线（对应 BUG-地图-010 可复跑口径）。headless 模式下按步长采样每张地图的点位（默认 step=6，"
        "可用 params {\"--step\": 4} 做更密采样）逐一检查可达性，同时统计 POI 兴趣点可达情况。\n"
        "环境/前置：① 需要 bash 环境（Git Bash）；② 必须设置 GODOT_BIN 环境变量指向 Godot 4.7.2 可执行文件（或在 PATH 中能找到 godot/godot4/Godot），"
        "都找不到会直接退出码 2 报「未找到 Godot」。首次运行若缺 .godot/global_script_class_cache.cfg 会先自动执行一次 Godot 资源导入并还原 .import 改动。\n"
        "产物/注意：输出目录 reports/reachability/baseline/：reachability_baseline.json（机器可读全量报告含 commit 信息）、"
        "reachability_baseline.md（人读快照）、maps_summary.csv（逐图统计）、points.csv（逐采样点明细）、anomalies.csv（异常点清单）、pois.csv。"
    ),
    "内容配置校验": (
        "测什么：游戏内容与数值配置的语义校验（TOOL-001）。纯只读检查战斗、掉落、物品、任务、套装、技能、NPC 与地图之间的静态引用关系，"
        "例如掉落表引用不存在的物品 ID、任务目标怪不存在、技能/套装悬空引用、NPC 朝向/服务锚点/最小间距 6 格等落位规则。不修改任何资源，也不建立第二套数值权威。\n"
        "环境/前置：纯 Python 即可，不需要 Godot。\n"
        "产物/注意：报告输出到 reports/latest/content_validation.json。退出码 0=通过 / 1=存在 ERROR（破坏运行时契约）/ 2=运行失败；"
        "WARN（已知内容缺口或未接入效果）默认只提示不阻断，如需严格可在 params 或命令中加 --fail-on-warning。"
    ),
    "静态门禁（无引擎）": (
        "测什么：一键 L0 静态门禁（包装 tools/gate/check_static.py），本机没有 Godot 也能一次跑完 6 项静态检查："
        "gdscript（脚本静态规范）、contracts（资源契约）、docs（文档一致性）、content（内容配置引用）、assets（LFS 素材指针）、forbidden（禁用写法检查）。"
        "有 Godot 时会顺带按默认引擎策略做编译/测试，没装 Godot 则对应引擎项记 SKIP 不误判失败。\n"
        "环境/前置：基础静态层无 Godot 依赖；Windows 下通过 cmd.exe 执行 check_static.cmd。\n"
        "产物/注意：日志和报告写到 reports/ 下日志/报告目录。退出码 0=通过（允许引擎降级 SKIP）/ 1=真实失败 / 2=环境或参数错误 / 3=被阻断。"
        "想严格只跑纯静态层可改命令为 check_static.cmd --engine=off。"
    ),
    "UI 截图基线": (
        "测什么：U 系列 UI 截图基线的「账本完整性校验」（注意：本脚本不重新截图，也不做像素对比）。检查 tests/render/baseline/ui_baseline_manifest.json "
        "清单结构是否合法、四个必需用例（hud、inventory、character、minimap）是否齐全，以及对应分辨率的基线 PNG 文件是否存在且不是未下载的 Git LFS 指针。\n"
        "环境/前置：纯 Python 账本校验不需要 Godot。真正的基线截图捕获由 tests/render/test_ui_baseline.gd 在非 headless（带渲染窗口）Godot 中完成。\n"
        "产物/注意：当前命令带 --require-baseline（缺基线也算失败）：退出码 0=账本完整 / 1=manifest 结构错误 / 2=读取错误 / 3=缺基线 PNG（返回 3）。"
        "如果本机 LFS 大文件没拉全，基线 PNG 还是指针会因此报错，先跑「资产检查」确认素材是否齐。"
    ),
    "计划级测试审计": (
        "测什么：给每个需求计划做测试覆盖体检（建议 3 新增）。读取 docs/plans/** 下的 plan.md、testcases.md、checklists.md 提取测试引用，"
        "校验其中写的 test_*.gd / test_*.py 文件、测试方法名、E2E 步骤（对照 scripts/core/g_auto_e2e.gd 的 STEP_DEFS）、SIM 仿真人场景"
        "（resources/data/sim/*.json）在仓库里是否真实存在；再合并人工映射 tests/auto/plan_test_map.json，按 单元测试 / E2E / SIM 分层标出每个计划的覆盖与硬缺口。\n"
        "环境/前置：纯 Python 静态扫描文档和测试源码，不需要启动 Godot。\n"
        "产物/注意：报告写到 reports/latest/plan_test_audit.json 和 .md。默认审计完成即返回 0（允许存在缺口只展示）；"
        "想作为硬门禁可在命令后加 --strict（有硬缺口返回 1）。它的映射结果也是下一条「一键跑某计划全部测试」的底层依据。"
    ),
    "一键跑某计划全部测试（改 params 的 --plan）": (
        "测什么：按计划 ID 把该计划关联的三层测试自动找齐并依次执行：① 单元层（testcases/checklists 引用的 tests/unit/*.gd 走 check_all.py --gut --test=...，"
        "tests/python/*.py 走 unittest）；② E2E 层（plan_test_map.json / testcases 登记的 E2E 步骤走 check_all.py --e2e --e2e-focus=...）；"
        "③ SIM 仿真人层（关联场景走 tools/sim/run_sim.py）。没有对应测试的层级记 SKIP 不冒充通过。\n"
        "怎么换计划：当前 params 写的是 {\"--plan\": \"DROP-003\"}（默认跑 DROP-003 掉落计划）。换计划点卡片「编辑」修改 params 里 --plan 的值（如 \"UI-024\"）保存即可，后端会展开为 --plan=值。\n"
        "环境/产物：需要 Godot。汇总报告输出在 reports/latest/plan_tests/ 下；退出码 0=全部通过（含全 SKIP）/ 1=有真实失败 / 2=计划 ID 或参数错误。params 布尔值会展开成 --key=True 而非 flag 本体，开关类参数建议直接写在 command 末尾。"
    ),
    "挂机 soak（60 分钟，需 GODOT_BIN）": (
        "测什么：无人值守挂机长跑稳定性测试（AUTO-009 S8/P0-07）。用 Godot headless 运行 --auto-hunt --hunt-soak 连续自动挂机 60 分钟，"
        "检验长时间挂机是否会卡死、看门狗异常重启、资金耗尽补药破产或零击杀空转。严格判定口径：必须跑满设定分钟数、击杀数 > 0（可用环境变量 SOAK_MIN_KILLS=N 提高下限）、"
        "看门狗卡死/零进展重启次数为 0（真实死亡复活最多允许 5 次重启）；自带连续两次位置卡死自动回城脱困（--hunt-stuck-rescue）。内存/节点数增长默认只记录趋势不判失败。\n"
        "环境/前置：① 必须设置 GODOT_BIN 环境变量指向 Godot 4.7.2 可执行文件，否则直接退出码 2 报错；② 需要 bash（Git Bash）。"
        "默认不带 D 组自动出售/修理（等同正常新档），如需全自动可改命令追加 --hunt-auto-manage；资金少可追加 --hunt-gold=50000。\n"
        "产物/注意：原始报告 reports/latest/hunt/hunt_report.json，归档报告 reports/hunt/soak_60m_<时间戳>.json。超时 4200 秒（70 分钟）已留足余量；改时长直接改 command 里的数字 60。"
    ),
}

# 已知的错误命令修正（按名称匹配，仅在 command 与旧错误值一致时替换，避免覆盖用户手动修改）
COMMAND_FIXES_BY_NAME = {
    "仿真人冒烟": {
        "python tools/sim/run_human_suite.py --case human_smoke": "python tools/sim/run_human_suite.py run --name human_smoke",
    },
}

BY_ID = {
    "script_map_connectivity": BY_NAME["全图连通审计（地图全格可达）"],
    "script_map_probe": BY_NAME["全图巡路（地图点位仿真人探针）"],
    "script_reachability_baseline": BY_NAME["全量点位可达性基线"],
    "script_content_validate": BY_NAME["内容配置校验"],
    "script_static_gate": BY_NAME["静态门禁（无引擎）"],
    "script_ui_baseline": BY_NAME["UI 截图基线"],
    "script_plan_test_audit": BY_NAME["计划级测试审计"],
    "script_run_plan_tests": BY_NAME["一键跑某计划全部测试（改 params 的 --plan）"],
    "script_soak_autohunt": BY_NAME["挂机 soak（60 分钟，需 GODOT_BIN）"],
}


def ensure_description_column(conn: sqlite3.Connection):
    cols = [r[1] for r in conn.execute("PRAGMA table_info(script)").fetchall()]
    if "description" not in cols:
        conn.execute("ALTER TABLE script ADD COLUMN description TEXT NOT NULL DEFAULT ''")


def apply_descriptions(conn: sqlite3.Connection, force: bool = True, fix_commands: bool = True) -> int:
    ensure_description_column(conn)
    updated = 0
    for name, desc in BY_NAME.items():
        rows = conn.execute("SELECT id, command, description FROM script WHERE name = ?", (name,)).fetchall()
        for rid, cmd, old_desc in rows:
            sets = []
            params = []
            if force or not (old_desc or "").strip():
                sets.append("description = ?")
                params.append(desc)
            if fix_commands and cmd in COMMAND_FIXES_BY_NAME.get(name, {}):
                sets.append("command = ?")
                params.append(COMMAND_FIXES_BY_NAME[name][cmd])
            if sets:
                params.append(rid)
                conn.execute(f"UPDATE script SET {', '.join(sets)} WHERE id = ?", params)
                updated += 1
    # 默认固定 id 兜底（防止改名后匹配不到）
    for sid, desc in BY_ID.items():
        conn.execute("UPDATE script SET description = ? WHERE id = ? AND (description IS NULL OR description = '')", (desc, sid))
    conn.commit()
    return updated


def main():
    ap = argparse.ArgumentParser(description="写入测试脚本功能详细说明")
    ap.add_argument("--project-root", default=r"E:\游戏\我的传奇")
    ap.add_argument("--db", default="", help="项目库 dev-board.db 路径（默认 <project-root>/.dev-board/dev-board.db）")
    ap.add_argument("--no-force", action="store_true", help="只填空白的说明，不覆盖已有内容")
    args = ap.parse_args()
    db = Path(args.db) if args.db else Path(args.project_root) / ".dev-board" / "dev-board.db"
    conn = sqlite3.connect(str(db))
    n = apply_descriptions(conn, force=not args.no_force)
    total = conn.execute("SELECT COUNT(*) FROM script WHERE description <> ''").fetchone()[0]
    print(f"已更新 {n} 条脚本说明/命令，库内带功能说明脚本 {total} 条，库: {db}")
    conn.close()


if __name__ == "__main__":
    main()
