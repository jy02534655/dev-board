#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""生成「验收编号缺口」报告：需求台账写了编号，但验收清单里没有对应条目。

用法：
    python tools/acceptance_gap_report.py
    python tools/acceptance_gap_report.py --project-name 我的传奇
    python tools/acceptance_gap_report.py --db "E:\\游戏\\我的传奇\\.dev-board\\dev-board.db" --out "E:\\游戏\\我的传奇\\reports\\验收编号缺口.md"

产物写到项目 reports/ 下，属于资料库「测试报告」分类，跑一次 dev-board「同步资料」即可在资料页看到。
判定口径与 REST GET /api/acceptance/gaps、MCP get_acceptance_gaps 一致：
  - 区间写法 T1–T12 按展开后的逐个编号判定，缺一个就算缺；
  - 斜杠写法 I29/I29.1 逐个判定，已登记的不计入；
  - 完全没有写验收编号的需求单独统计（empty），不算未登记编号。
"""
from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sync_legend_library import expand_ids  # noqa: E402  与同步器共用同一套编号解析

DEFAULT_PROJECT_NAME = "我的传奇"
REGISTRY = Path(__file__).resolve().parents[1] / "server" / "data" / "registry.db"


def resolve_project(name: str):
    conn = sqlite3.connect(str(REGISTRY))
    try:
        row = conn.execute("SELECT id, name, path FROM project WHERE name = ?", (name,)).fetchone()
    finally:
        conn.close()
    return row


def collect(db_path: Path):
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    try:
        acc_rows = conn.execute("SELECT COUNT(*) FROM acceptance").fetchone()[0]
        acc_ids = {r["id"] for r in conn.execute("SELECT id FROM acceptance")}
        rows = conn.execute(
            "SELECT id, title, acceptance_raw, acceptance_ids FROM requirement "
            "WHERE kind = 'requirement' ORDER BY rowid"
        ).fetchall()
    finally:
        conn.close()

    items = []
    by_series: Counter[str] = Counter()
    unresolved = 0
    empty = 0
    for r in rows:
        raw = (r["acceptance_raw"] or "").strip()
        linked = json.loads(r["acceptance_ids"] or "[]")
        if not raw and not linked:
            empty += 1
            items.append({"id": r["id"], "title": r["title"], "raw": "", "missing": [], "reason": "empty"})
            continue
        missing = [t for t in expand_ids(raw) if t not in acc_ids]
        if not missing:
            continue
        unresolved += len(missing)
        for t in missing:
            by_series["".join(ch for ch in t if ch.isalpha() and ch.isascii())] += 1
        items.append({"id": r["id"], "title": r["title"], "raw": raw, "missing": missing, "reason": "unregistered"})

    return {
        "acceptance_rows": acc_rows,
        "acceptance_total": len(acc_ids),
        "items": items,
        "unregistered": sum(1 for x in items if x["reason"] == "unregistered"),
        "empty": empty,
        "unresolved": unresolved,
        "by_series": dict(by_series.most_common()),
    }


def render(project_name: str, data: dict) -> str:
    lines = [
        f"# {project_name}：验收编号缺口",
        "",
        "> 由 `tools/acceptance_gap_report.py` 生成；判定口径与 `GET /api/acceptance/gaps`、MCP `get_acceptance_gaps` 一致。",
        "> 用途：找出「需求台账写了验收编号、但验收清单里没有对应条目」的需求，补齐验收条目或删掉「提案，未登记」的引用。",
        "",
        "## 概览",
        "",
        f"- 验收清单条目：{data['acceptance_rows']} 行（去重编号 {data['acceptance_total']} 个）",
        f"- 缺口需求：{data['unregistered']} 条（写了编号但对不上）",
        f"- 未写验收编号的需求：{data['empty']} 条",
        f"- 未登记编号总数：{data['unresolved']} 个",
        "",
    ]
    if data["by_series"]:
        lines += ["## 按系列", "", "| 系列 | 未登记数 |", "| --- | --- |"]
        lines += [f"| {s or '（其他）'} | {n} |" for s, n in data["by_series"].items()]
        lines.append("")
    lines += ["## 明细", "", "| 需求 | 台账「验收编号」原文 | 未登记编号 |", "| --- | --- | --- |"]
    for it in data["items"]:
        raw = (it["raw"] or "（空）").replace("|", "\\|")
        miss = ", ".join(it["missing"]) if it["missing"] else "（空）"
        lines.append(f"| {it['id']} | {raw} | {miss} |")
    lines.append("")
    return "\n".join(lines)


def main() -> int:
    ap = argparse.ArgumentParser(description="生成验收编号缺口报告")
    ap.add_argument("--project-name", default=DEFAULT_PROJECT_NAME, help="项目名（默认 我的传奇）")
    ap.add_argument("--db", default="", help="直接指定项目库路径（优先于 --project-name）")
    ap.add_argument("--out", default="", help="报告输出路径（默认 <项目>/reports/验收编号缺口.md）")
    args = ap.parse_args()

    if args.db:
        db_path = Path(args.db)
        root = db_path.parent.parent
        name = args.project_name
    else:
        row = resolve_project(args.project_name)
        if not row:
            print(f"未在注册表找到项目：{args.project_name}", file=sys.stderr)
            return 1
        _, name, path = row
        root = Path(path)
        db_path = root / ".dev-board" / "dev-board.db"
    if not db_path.exists():
        print(f"项目库不存在：{db_path}", file=sys.stderr)
        return 1

    data = collect(db_path)
    out = Path(args.out) if args.out else root / "reports" / "验收编号缺口.md"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(render(name, data), encoding="utf-8")
    print(f"报告：{out}")
    print(f"缺口需求 {data['unregistered']} 条 / 未登记编号 {data['unresolved']} 个 / 未写编号 {data['empty']} 条")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
