#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""docs/plans、docs/bugs 的 Markdown 与项目库的一致性检查 / Bug 原文回填。

背景：计划与 Bug 目前由 migrate_legend_docs.py 从 Markdown 一次性迁入项目库，
之后库与磁盘会各自漂移。本工具用来在"文档下线前"确认库内内容完整。

用法：
  python tools/legend_md_sync.py check      [--docs-root DIR] [--project-id ID] [--json]
  python tools/legend_md_sync.py backfill   [--docs-root DIR] [--project-id ID] [--apply] [--force]

退出码：check 发现漂移 = 1，否则 0；backfill 未加 --apply 时只报告。
"""
import argparse
import json
import os
import re
import sqlite3
import sys
from pathlib import Path

DEFAULT_DOCS = Path(r"E:\游戏\我的传奇\docs")
BUG_HEAD_RE = re.compile(r"^#{2,3}\s+(BUG-[^\s—–]+)\s*[—–-]\s*(.+)$", re.M)
PLAN_RAWS = (("checklists.md", "checklist_raw"), ("testcases.md", "testcases_raw"))


def norm(text):
    return re.sub(r"\r\n?", "\n", str(text or "")).strip()


def project_db(docs_root):
    return docs_root.parent / ".dev-board" / "dev-board.db"


def pick_project(conn, project_id):
    if project_id:
        return project_id
    rows = [r[0] for r in conn.execute("SELECT DISTINCT project_id FROM plan")]
    if len(rows) != 1:
        sys.exit(f"无法自动判定项目（库内项目：{rows}），请用 --project-id 指定")
    return rows[0]


def bug_sections(docs_root):
    """返回 {bug_id: (相对路径, 章节原文)}；同一编号多份时取最长的一份。"""
    out = {}
    bugs_root = docs_root / "bugs"
    if not bugs_root.is_dir():
        return out
    for path in sorted(bugs_root.rglob("*.md")):
        text = norm(path.read_text(encoding="utf-8-sig"))
        parts = BUG_HEAD_RE.split(text)
        # split 结果：[前言, 编号, 标题, 正文, 编号, 标题, 正文, ...]
        for i in range(1, len(parts), 3):
            bid, body = parts[i], parts[i + 2]
            rel = path.relative_to(docs_root.parent).as_posix()
            if bid not in out or len(body) > len(out[bid][1]):
                out[bid] = (rel, body)
    return out


def check_plans(conn, project_id, docs_root):
    root = docs_root.parent
    drift, missing_files = [], []
    for pid, raw in conn.execute("SELECT id, config FROM plan WHERE project_id = ?", (project_id,)):
        cfg = json.loads(raw or "{}")
        src = (cfg.get("source_dir") or "").replace("\\", "/").strip("/")
        if not src:
            continue
        base = root / src
        if not base.is_dir():
            continue  # 源目录已下线（正文已入库），不再参与比对
        pairs = [(f"docs:{k}", v, base / k) for k, v in (cfg.get("docs") or {}).items()]
        pairs += [(field, cfg.get(field), base / name) for name, field in PLAN_RAWS]
        pairs += [("configs.raw", (cfg.get("configs") or {}).get("raw"), base / "configs.md")]
        for field, value, path in pairs:
            if not value or not path.is_file():
                if value and not path.is_file():
                    missing_files.append({"kind": "plan", "id": pid, "field": field, "file": str(path)})
                continue
            disk = norm(path.read_text(encoding="utf-8-sig"))
            if disk != norm(value):
                drift.append({"kind": "plan", "id": pid, "field": field,
                              "file": path.relative_to(root).as_posix(),
                              "md_len": len(disk), "db_len": len(norm(value))})
    return drift, missing_files


def check_bugs(conn, project_id, docs_root):
    cols = [c[1] for c in conn.execute("PRAGMA table_info(bug)")]
    drift, missing_md, empty_raw = [], [], []
    sections = bug_sections(docs_root)
    if not sections:
        return [], [], []  # docs/bugs 已下线，正文以 raw_md 为准
    for bid, raw_md in conn.execute("SELECT id, %s FROM bug WHERE project_id = ?" % ("raw_md" if "raw_md" in cols else "''"), (project_id,)):
        if bid not in sections:
            missing_md.append(bid)
            continue
        rel, body = sections[bid]
        db_raw = norm(raw_md)
        if not db_raw:
            empty_raw.append(bid)
        elif db_raw != norm(body):
            drift.append({"kind": "bug", "id": bid, "field": "raw_md", "file": rel,
                          "md_len": len(norm(body)), "db_len": len(db_raw)})
    return drift, missing_md, empty_raw


def ensure_column(conn):
    cols = [c[1] for c in conn.execute("PRAGMA table_info(bug)")]
    if "raw_md" not in cols:
        conn.execute("ALTER TABLE bug ADD COLUMN raw_md TEXT NOT NULL DEFAULT ''")
        conn.commit()
        return True
    return False


def cmd_check(args):
    db = project_db(args.docs_root)
    if not db.is_file():
        sys.exit(f"项目库不存在：{db}")
    conn = sqlite3.connect(str(db))
    pid = pick_project(conn, args.project_id)
    pdrift, pmiss = check_plans(conn, pid, args.docs_root)
    bdrift, bmiss, bempty = check_bugs(conn, pid, args.docs_root)
    report = {"project_id": pid, "plan_drift": pdrift, "plan_missing_file": pmiss,
              "bug_drift": bdrift, "bug_missing_md": bmiss, "bug_empty_raw_md": bempty}
    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(f"项目 {pid}")
        print(f"计划：漂移 {len(pdrift)} 处，库内文档在磁盘缺失 {len(pmiss)} 处")
        for d in pdrift:
            print(f"  DRIFT {d['id']:14s} {d['field']:18s} md {d['md_len']:6d} / db {d['db_len']:6d}  {d['file']}")
        for d in pmiss:
            print(f"  MISSING-FILE {d['id']} {d['field']} -> {d['file']}")
        print(f"Bug：原文漂移 {len(bdrift)} 条，Markdown 无对应章节 {len(bmiss)} 条，raw_md 为空 {len(bempty)} 条")
        for d in bdrift:
            print(f"  DRIFT {d['id']} md {d['md_len']} / db {d['db_len']}")
        if bmiss:
            print("  MD-NONE:", ", ".join(bmiss))
        if bempty:
            print("  EMPTY-RAW:", ", ".join(bempty))
    return 1 if (pdrift or pmiss or bdrift or bempty) else 0


def cmd_backfill(args):
    db = project_db(args.docs_root)
    if not db.is_file():
        sys.exit(f"项目库不存在：{db}")
    conn = sqlite3.connect(str(db))
    pid = pick_project(conn, args.project_id)
    added = ensure_column(conn)
    if added:
        print("已为 bug 表补 raw_md 列")
    sections = bug_sections(args.docs_root)
    if not sections:
        print('docs/bugs 不存在或为空，跳过回填')
        return 0
    cols = [c[1] for c in conn.execute("PRAGMA table_info(bug)")]
    rows = conn.execute("SELECT id, raw_md FROM bug WHERE project_id = ?", (pid,)).fetchall()
    todo, skipped, no_md = [], 0, []
    for bid, raw_md in rows:
        if bid not in sections:
            no_md.append(bid)
            continue
        if norm(raw_md) and not args.force:
            skipped += 1
            continue
        todo.append((norm(sections[bid][1]), bid))
    print(f"待回填 {len(todo)} 条（已有原文跳过 {skipped} 条，Markdown 无章节 {len(no_md)} 条）")
    if no_md:
        print("  MD-NONE:", ", ".join(no_md))
    if args.apply and todo:
        conn.executemany("UPDATE bug SET raw_md = ? WHERE id = ?", todo)
        conn.commit()
        print(f"已写入 {len(todo)} 条 raw_md")
    elif todo:
        print("未加 --apply，仅报告；加 --apply 执行写入")
    return 0


def main():
    ap = argparse.ArgumentParser(description="Markdown ↔ 项目库一致性检查 / Bug 原文回填")
    ap.add_argument("command", choices=["check", "backfill"])
    ap.add_argument("--docs-root", default=str(DEFAULT_DOCS))
    ap.add_argument("--project-id", default=None)
    ap.add_argument("--json", action="store_true", help="check 输出 JSON")
    ap.add_argument("--apply", action="store_true", help="backfill 真正写库")
    ap.add_argument("--force", action="store_true", help="backfill 覆盖已有 raw_md")
    args = ap.parse_args()
    args.docs_root = Path(args.docs_root)
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    sys.exit(cmd_check(args) if args.command == "check" else cmd_backfill(args))


if __name__ == "__main__":
    main()
