#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""同步项目资料库到 dev-board 项目库（本地 SQLite）：

1. doc 表：扫描项目级文档（docs 根目录、根目录 md、规范/指南/auto-test/design/设计专项/参考/
   评审报告 reviews/、测试报告 reports/、plans README、bugs 非条目文档）共约 159 篇。
   research/ 与 reports/ 下的运行产物不再作为文档源收录。
2. acceptance 表：docs/验收清单.md 的编号表逐条结构化，并合并 §12 测试文件映射；
   提取关联计划 / Bug 编号（只保留库内已存在的）。
3. requirement 表：docs/需求台账.md 主表（需求）+ 待拍板清单 + 产品裁决 + 异常条目，
   展开验收编号（含区间 A22–A24 → A22/A23/A24）并与计划 / Bug 互链。

幂等：全量重建这三张表（仅本项目 project_id）。不依赖 dev-board 服务运行。

用法：
    python tools/sync_legend_library.py
    python tools/sync_legend_library.py --project-root "D:\\other\\proj" --db "path\\to\\dev-board.db"
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sqlite3
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from migrate_legend_docs import PROJECT_SCHEMA  # noqa: E402

DEFAULT_PROJECT_ROOT = Path(r"E:\游戏\我的传奇")

# (正则, 分类)，按顺序匹配，命中的第一个规则生效
DOC_RULES = [
    # 权威核心（根目录）
    (r"^docs/(PRD|数值表|验收清单|实现规格)\.md$", "需求规格"),
    # 规范/指南 子目录
    (r"^docs/规范/", "规范"),
    (r"^docs/指南/", "规范"),
    (r"^docs/auto-test/", "规范"),
    (r"^AGENTS\.md$", "规范"),
    # 设计专项 子目录
    (r"^docs/设计专项/", "设计"),
    (r"^docs/design/", "设计"),
    # 参考 子目录
    (r"^docs/参考/", "参考"),
    # 其他子目录
    (r"^docs/decisions/", "决策"),
    (r"^docs/reviews/|^(架构缺口复核|需求完善度评审|wuxing-legend-未完成盘点|交接-半成品计划|UI-023-).*\.md$", "评审报告"),
    (r"^docs/assets_catalog/", "资产目录"),
    (r"^docs/plans/(_archive/)?README\.md$|^docs/plans/[^/]+/README\.md$", "计划索引"),
    (r"^docs/bugs/README\.md$|^docs/bugs/00-|^docs/bugs/[^/]+/待补全.*\.md$", "Bug 记录"),
    (r"^docs/reports/", "测试报告"),
    # 根目录其他 md（兜底归入需求规格）
    (r"^docs/[^/]+\.md$", "需求规格"),
]
DOC_CATEGORY_ORDER = ["需求规格", "规范", "决策", "设计", "资产目录", "计划索引", "评审报告", "测试报告", "Bug 记录", "参考"]

EXCLUDE_DIRS = {".git", ".dev-board", ".godot", "node_modules", "__pycache__"}

MAX_DOC_CHARS = 800000


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def specific_doc_category(rel: str) -> str:
    for pat, cat in DOC_RULES:
        if re.search(pat, rel):
            return cat
    return ""


def doc_category(rel: str) -> str:
    cat = specific_doc_category(rel)
    if cat:
        return cat
    # 兜底：docs 根目录下新增的 .md（含 API 录入的文档）默认归入「需求规格」，避免静默漏收
    if re.match(r"^docs/[^/]+\.md$", rel):
        return "需求规格"
    return ""


def title_of(text: str, path: Path, category: str) -> str:
    m = re.search(r"^#\s+(.+)$", text, re.M)
    if m:
        return m.group(1).strip()[:160]
    if path.name.lower() == "readme.md":
        return f"{path.parent.name} · {category}索引"
    return path.stem


def collect_doc_files(root: Path, extra_rels: list[str] | None = None) -> list[tuple[str, Path]]:
    out = []
    candidates: list[Path] = []
    candidates += list((root / "docs").glob("*.md")) + list((root / "docs").glob("*.html"))
    candidates += [p for p in root.glob("*.md") if p.name != "README.md" or True]
    for sub in ["docs/auto-test", "docs/规范", "docs/指南", "docs/设计专项", "docs/参考",
                "docs/decisions", "docs/design", "docs/reviews", "docs/reports",
                "docs/assets_catalog", "docs/AI成本治理", "docs/plans", "docs/bugs"]:
        d = root / sub
        if d.exists():
            candidates += list(d.rglob("*.md"))
    candidates += [root / "AGENTS.md", root / "docs" / "plans" / "_archive" / "README.md"]
    # 已入库（含 API 录入时指定了自定义子路径）的文档，只要源文件还在磁盘上就继续收录，防止同步时丢失
    # 只保留 docs/ 下的源文件；reports/latest 等运行产物即使曾入库也不继续保留
    for rel in (extra_rels or []):
        if rel and rel.startswith("docs/") and not rel.endswith(".html"):
            candidates.append(root / rel)

    seen = set()
    for p in candidates:
        if not p.is_file():
            continue
        rel = p.relative_to(root).as_posix()
        if rel in seen:
            continue
        if any(part in EXCLUDE_DIRS or part.startswith(".art") for part in Path(rel).parts):
            continue
        if not doc_category(rel) and rel not in (extra_rels or []):
            continue
        seen.add(rel)
        out.append((rel, p))
    return out


def parse_tables(text: str):
    """返回 [{headers, rows, section}]，section 为最近一级 Markdown 标题（去掉 #）。"""
    lines = text.split("\n")
    tables = []
    cur = None
    section = ""

    def is_sep(s: str) -> bool:
        t = s.strip().strip("|").replace(" ", "")
        return bool(t) and all(set(c) <= set("-:") and "-" in c for c in t.split("|"))

    for i, line in enumerate(lines):
        s = line.strip()
        if s.startswith("#"):
            section = re.sub(r"^#+\s*", "", s).strip()
            cur = None
            continue
        if s.startswith("|") and i + 1 < len(lines) and is_sep(lines[i + 1]):
            cur = {"headers": [c.strip() for c in s.strip("|").split("|")], "rows": [], "section": section}
            tables.append(cur)
            continue
        if cur is not None:
            if s.startswith("|"):
                if is_sep(s):
                    continue
                cells = [c.strip() for c in s.strip("|").split("|")]
                if len(cells) < len(cur["headers"]):
                    cells += [""] * (len(cur["headers"]) - len(cells))
                cur["rows"].append(cells)
            else:
                cur = None
    return tables


def cell_of(headers, row, *names) -> str:
    for name in names:
        if name in headers:
            idx = headers.index(name)
            return row[idx] if idx < len(row) else ""
    return ""


RANGE_RE = re.compile(r"^([A-Za-z]+)(\d+)(?:\.\d+)?[–\-~—](?:([A-Za-z]+))?(\d+)(?:\.\d+)?$")
# 兼容带连字符后缀的编号：BAL2-1（数字后缀）、PATH2-a（字母后缀）；范围仍按 A1–A3 解析
TOKEN_RE = re.compile(r"[A-Za-z]+\d+(?:\.\d+)?(?:[–\-~—](?:[A-Za-z]*\d+(?:\.\d+)?|[A-Za-z]+))?(?:\.\d+)?")


def expand_ids(text: str, limit: int = 120) -> list[str]:
    out: list[str] = []
    for m in TOKEN_RE.finditer(text or ""):
        tok = m.group(0)
        rm = RANGE_RE.match(tok)
        if rm:
            p1, n1s, p2, n2s = rm.groups()
            n1, n2 = int(n1s), int(n2s)
            # 省略右侧前缀的区间（BAL1-5）沿用左侧前缀；显式不同前缀（A1-B3）才视为歧义
            prefix = p1 if (p2 is None or p1 == p2) else ""
            if p2 and p1 != p2:
                continue
            if 0 < n2 - n1 <= 60 and prefix:
                out.extend(f"{prefix}{n}" for n in range(n1, n2 + 1))
            else:
                # 非法/歧义范围（如 BAL2-1 被读成 2→1）→ 整段当作字面编号保留
                out.append(tok)
        else:
            out.append(tok)
        if len(out) >= limit:
            break
    return list(dict.fromkeys(out))


def resolve_acceptance_ids(raw: str, acc_key_by_id: dict, limit: int = 120) -> list[str]:
    """把需求台账「验收编号」列解析成 acceptance 表 key。

    先按已知编号做整词匹配（支持 A22、ELEM-1、A-CL-01 这类带连字符的编号），
    再用 expand_ids 兜住 A22–A24 这种区间写法；只保留库中真实存在的编号。
    """
    text = raw or ""
    out: list[str] = []
    for aid in sorted(acc_key_by_id, key=len, reverse=True):
        if re.search(rf"(?<![A-Za-z0-9-]){re.escape(aid)}(?![A-Za-z0-9-])", text):
            key = acc_key_by_id[aid]
            if key not in out:
                out.append(key)
    for aid in expand_ids(text):
        if aid in acc_key_by_id and acc_key_by_id[aid] not in out:
            out.append(acc_key_by_id[aid])
    return out[:limit]


def find_known_ids(text: str, known: list[str]) -> list[str]:
    found = set()
    for cid in known:
        if re.search(r"(?<![A-Za-z0-9])" + re.escape(cid) + r"(?![A-Za-z0-9])", text or ""):
            found.add(cid)
    return sorted(found)


def series_of(acc_id: str) -> str:
    m = re.match(r"^([A-Za-z]+)", acc_id)
    return m.group(1).upper() if m else ""


def extract_test_files(text: str) -> str:
    files = re.findall(r"`([^`]+\.(?:gd|py|cmd|sh))`", text or "")
    if files:
        return "、".join(dict.fromkeys(files))
    return text[:300]


def build_acceptance(text: str, known_plans: list[str], known_bugs: list[str], plan_titles: dict):
    tables = parse_tables(text)
    items: dict[str, dict] = {}
    mappings = []
    for t in tables:
        h, sec = t["headers"], t["section"]
        if "编号" not in h and "验收编号" not in h:
            continue
        for r in t["rows"]:
            if "测试文件" in h:
                aid_cell = cell_of(h, r, "验收编号", "编号")
                mappings.append((aid_cell, cell_of(h, r, "测试文件"), cell_of(h, r, "类型"), cell_of(h, r, "状态")))
                continue
            aid = (cell_of(h, r, "编号") or "").strip()
            if not aid or not re.match(r"^[A-Za-z0-9.-]+$", aid):
                continue
            must = cell_of(h, r, "必须项", "验收项", "必须项/禁止项")
            forbid = cell_of(h, r, "禁止项", "禁止项/边界")
            method = cell_of(h, r, "验收方式")
            status = cell_of(h, r, "状态")
            joined = f"{must}\n{forbid}\n{method}\n{status}"
            # 源文档存在跨章重号（如 §11.8 卡牌 A1–A12 与 §1 基础交互 A1–A21），用内部 key 区分
            ukey = aid
            if ukey in items:
                n = 2
                while f"{aid}__{n}" in items:
                    n += 1
                ukey = f"{aid}__{n}"
            items[ukey] = {
                "key": ukey,
                "id": aid,
                "series": series_of(aid),
                "section": sec,
                "must": must,
                "forbid": forbid,
                "method": method,
                "status": status,
                "test_file": "",
                "test_type": "",
                "test_status": "",
                "plan_ids": find_known_ids(joined, known_plans),
                "bug_ids": find_known_ids(joined, known_bugs),
            }
    # §12 测试文件映射：把测试文件/状态回填到已有验收编号上（映射到首次出现的编号行）
    by_id = {}
    for it in items.values():
        by_id.setdefault(it["id"], []).append(it)
    for aid_cell, tfile, ttype, tstatus in mappings:
        pids = find_known_ids(aid_cell, known_plans)
        hints = " ".join(f"{p} {plan_titles.get(p, '')}" for p in pids)
        # 跨章节重号（如基础交互 A1–A18 与 CARD-002 A1–A12 同 id 不同 section）：
        # 把本行自身的类型/状态文本也并入 hint，让 section 匹配能区分同 id 的不同条目
        row_text = f"{ttype or ''} {tstatus or ''}"
        hint_chars = {ch for ch in (hints + " " + row_text) if '\u4e00' <= ch <= '\u9fff'}
        for eid in expand_ids(aid_cell):
            cands = by_id.get(eid, [])
            if not cands:
                continue
            def score(row):
                shared = sum(1 for ch in row["section"] if ch in hint_chars) if hint_chars else 0
                return (0 if row["test_file"] else 2) + (3 if shared >= 2 else 0)
            it = max(cands, key=score)
            if not it["test_file"]:
                it["test_file"] = extract_test_files(tfile)
                it["test_type"] = ttype
                it["test_status"] = tstatus[:2000]
            for p in pids:
                if score(it) >= 0 and p not in it["plan_ids"] and it is max(cands, key=score):
                    it["plan_ids"].append(p)
    return list(items.values())


def build_requirements(text: str, known_plans: list[str], known_bugs: list[str], acc_key_by_id: dict):
    tables = parse_tables(text)
    rows = []
    seen_keys = set()
    for t in tables:
        h, sec = t["headers"], t["section"]
        kind = None
        if "编号" in h and "标题" in h and "验收编号" in h:
            kind = "requirement"
        elif "编号" in h and "待拍板事项" in h:
            kind = "pending"
        elif "编号" in h and "决策" in h:
            kind = "decision"
        elif "编号" in h and "类型" in h and "涉及条目" in h:
            kind = "anomaly"
        if not kind:
            continue
        for r in t["rows"]:
            rid = cell_of(h, r, "编号").strip()
            if not rid:
                continue
            acc_raw = cell_of(h, r, "验收编号")
            acc_ids = resolve_acceptance_ids(acc_raw, acc_key_by_id) if acc_raw else []
            related = cell_of(h, r, "关联 bug/计划", "影响条目", "影响面")
            basis = cell_of(h, r, "依据文档", "冲突/缺口", "事实")
            if kind == "requirement":
                title = cell_of(h, r, "标题")
                status = cell_of(h, r, "状态")
                impl = cell_of(h, r, "实现状态")
                extra = {}
            elif kind == "pending":
                title = cell_of(h, r, "待拍板事项")
                status = "待拍板"
                impl = cell_of(h, r, "建议（仅供参考）")
                extra = {"建议": impl}
            elif kind == "decision":
                title = cell_of(h, r, "决策")
                status = "已裁决"
                impl = ""
                extra = {}
            else:
                typ = cell_of(h, r, "类型")
                title = f"{typ} · {cell_of(h, r, '涉及条目')}" if typ else cell_of(h, r, "涉及条目")
                status = typ
                impl = cell_of(h, r, "处理")
                extra = {}
            joined = "\n".join([title, basis, impl, related, acc_raw])
            ukey = rid
            if ukey in seen_keys:
                n = 2
                while f"{rid}__{n}" in seen_keys:
                    n += 1
                ukey = f"{rid}__{n}"
            seen_keys.add(ukey)
            rows.append({
                "key": ukey,
                "id": rid,
                "kind": kind,
                "category": sec,
                "title": title,
                "status": status,
                "basis": basis,
                "impl_status": impl,
                "acceptance_raw": acc_raw,
                "acceptance_ids": acc_ids,
                "related": related,
                "plan_ids": find_known_ids(joined, known_plans),
                "bug_ids": find_known_ids(joined, known_bugs),
                "extra": extra,
            })
    return rows


SCHEMA_STATEMENTS = [s.strip() for s in PROJECT_SCHEMA.split(";") if s.strip()]

# 行内容指纹（排除时间列/幂等键）：内容未变则沿用上次的 updated_at，只有新增或内容变更的行才刷新为源文件 mtime
_FP_IGNORED_COLS = {"created_at", "updated_at", "client_request_id"}


def _load_rows(conn, tbl: str, pk: str) -> dict:
    cur = conn.execute(f"SELECT * FROM {tbl}")
    cols = [d[0] for d in cur.description]
    out = {}
    for row in cur.fetchall():
        d = dict(zip(cols, row))
        out[d.get(pk)] = d
    return out


def _kept_updated_at(prev: dict, new_row: dict, mtime: str) -> str:
    if not prev:
        return mtime
    for col, val in new_row.items():
        if col in _FP_IGNORED_COLS:
            continue
        if str(prev.get(col)) != str(val):
            return mtime
    return prev.get("updated_at") or mtime


def _latest_iso(*values: str | None) -> str:
    """取多个 ISO 时间中最新者，并统一成同一种格式（+00:00 微秒），避免混格式字符串排序错乱。"""
    best_dt = None
    for v in values:
        if not v:
            continue
        try:
            dt = datetime.fromisoformat(str(v).replace("Z", "+00:00"))
        except ValueError:
            continue
        if best_dt is None or dt > best_dt:
            best_dt = dt
    return best_dt.isoformat() if best_dt else ""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--project-root", default=str(DEFAULT_PROJECT_ROOT))
    ap.add_argument("--db", default="", help="项目库路径，默认 <project>/.dev-board/dev-board.db")
    ap.add_argument("--project-id", default="", help="项目 id（服务端调用时显式传入）")
    args = ap.parse_args()

    root = Path(args.project_root)
    db_path = Path(args.db) if args.db else root / ".dev-board" / "dev-board.db"
    if not db_path.exists():
        raise SystemExit(f"项目库不存在：{db_path}")

    conn = sqlite3.connect(str(db_path), timeout=20)
    conn.execute("PRAGMA busy_timeout = 15000")
    conn.execute("PRAGMA journal_mode = WAL")

    prev_docs: dict[str, str] = {}
    prev_doc_ids: dict[str, str] = {}
    prev_crids: dict[str, dict] = {"doc": {}, "acceptance": {}, "requirement": {}}
    prev_created: dict[str, dict] = {"doc": {}, "acceptance": {}, "requirement": {}}
    prev_rows: dict[str, dict] = {"acceptance": {}, "requirement": {}}
    # 变更留痕里记录过的最新变更时间：老库同步时用它作为行级 updated_at 的兜底/回填，
    # 让「按更新时间倒序」对历史数据也有意义（不依赖被整文件 mtime 覆盖）
    prev_change_at: dict[str, dict] = {"acceptance": {}, "requirement": {}}
    try:
        for ent, ek, ts in conn.execute(
            "SELECT entity, entity_key, MAX(created_at) FROM change_log "
            "WHERE entity IN ('requirement', 'acceptance') GROUP BY entity, entity_key"
        ).fetchall():
            prev_change_at.setdefault(ent, {})[ek] = ts
    except sqlite3.OperationalError:
        pass
    # 这些列只存在库里、不来自 Markdown（人工归档 / 核验 / AI 意见 / 用例组绑定），重建表时要原样带回来
    prev_req_state: dict[str, dict] = {}
    for tbl, pk in (("doc", "id"), ("acceptance", "key"), ("requirement", "key")):
        tcols = [r[1] for r in conn.execute(f"PRAGMA table_info({tbl})").fetchall()]
        if tcols:
            prev_crids[tbl] = {r[0]: r[1] for r in conn.execute(f"SELECT {pk}, client_request_id FROM {tbl}").fetchall()} if "client_request_id" in tcols else {}
            prev_created[tbl] = {r[0]: r[1] for r in conn.execute(f"SELECT {pk}, created_at FROM {tbl}").fetchall()}
            if tbl in prev_rows:
                prev_rows[tbl] = _load_rows(conn, tbl, pk)
            if tbl == "doc":
                prev_docs = {r[0]: (r[1] or "") for r in conn.execute("SELECT path, category FROM doc").fetchall()}
                # 重建 doc 表时按 path 沿用旧行 id，保证自定义 id 及改 path 后 id 稳定
                prev_doc_ids = {r[0]: r[1] for r in conn.execute("SELECT path, id FROM doc").fetchall()}
            if tbl == "requirement" and all(c in tcols for c in ("archived", "verified_at", "ai_opinion")):
                has_tg = "test_group_ids" in tcols
                req_state_sql = "SELECT key, archived, verified_at, ai_opinion" + (", test_group_ids" if has_tg else "") + " FROM requirement"
                prev_req_state = {
                    r[0]: {
                        "archived": r[1], "verified_at": r[2], "ai_opinion": r[3],
                        "test_group_ids": (r[4] if has_tg and r[4] else "[]"),
                    }
                    for r in conn.execute(req_state_sql).fetchall()
                }

    # 确保非资料表存在后，在一个事务里原子重建三张派生表（读方在 WAL 下不会看到半重建状态）
    conn.executescript(PROJECT_SCHEMA)
    conn.execute("BEGIN IMMEDIATE")
    try:
        for tbl in ("doc", "acceptance", "requirement"):
            conn.execute(f"DROP TABLE IF EXISTS {tbl}")
        for stmt in SCHEMA_STATEMENTS:
            conn.execute(stmt)
        project_id = _populate(conn, root, args.project_id, now_iso(), prev_docs, prev_crids, prev_created, prev_req_state, prev_doc_ids, prev_rows, prev_change_at)
        conn.commit()
    except Exception:
        conn.rollback()
        conn.close()
        raise

    print(f"项目库: {db_path} (project_id={project_id})")
    conn.close()


def _populate(conn, root: Path, arg_project_id: str, now: str, prev_docs: dict[str, str], prev_crids: dict, prev_created: dict, prev_req_state=None, prev_doc_ids: dict[str, str] | None = None, prev_rows: dict | None = None, prev_change_at: dict | None = None):
    prev_req_state = prev_req_state or {}
    prev_doc_ids = prev_doc_ids or {}
    prev_rows = prev_rows or {"acceptance": {}, "requirement": {}}
    prev_change_at = prev_change_at or {"acceptance": {}, "requirement": {}}
    project_id = arg_project_id
    if not project_id:
        row = conn.execute("SELECT project_id FROM plan LIMIT 1").fetchone()
        if row:
            project_id = row[0]
    if not project_id:
        reg = sqlite3.connect(str(Path(__file__).resolve().parents[1] / "server" / "data" / "registry.db"))
        found = reg.execute("SELECT id FROM project WHERE path = ?", (str(root),)).fetchone()
        reg.close()
        if not found:
            raise RuntimeError(f"无法确定 project_id：{root}")
        project_id = found[0]

    # 1. doc
    doc_files = collect_doc_files(root, list(prev_docs.keys()))
    cat_of = {
        rel: (specific_doc_category(rel) or prev_docs.get(rel) or doc_category(rel))
        for rel, _ in doc_files
    }
    cat_rank = {c: i for i, c in enumerate(DOC_CATEGORY_ORDER)}
    doc_files.sort(key=lambda pair: (cat_rank.get(cat_of[pair[0]], 99), pair[0]))
    for rel, p in doc_files:
        content = p.read_text(encoding="utf-8-sig", errors="replace")[:MAX_DOC_CHARS]
        st = p.stat()
        did = prev_doc_ids.get(rel) or ("doc_" + hashlib.md5(rel.encode("utf-8")).hexdigest()[:12])
        mtime = datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).isoformat()
        cat = cat_of[rel]
        conn.execute(
            "INSERT OR REPLACE INTO doc (id, project_id, category, title, path, content, size, mtime, created_at, updated_at, client_request_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (did, project_id, cat, title_of(content, p, cat), rel,
             content, st.st_size, mtime, prev_created["doc"].get(did) or now, mtime, prev_crids["doc"].get(did)))

    known_plans = [r[0] for r in conn.execute("SELECT id FROM plan WHERE project_id = ?", (project_id,)).fetchall()]
    known_bugs = [r[0] for r in conn.execute("SELECT id FROM bug WHERE project_id = ?", (project_id,)).fetchall()]

    # 2. acceptance
    acc_file = root / "docs" / "验收清单.md"
    acc_items = []
    if acc_file.exists():
        plan_titles = dict(conn.execute("SELECT id, title FROM plan WHERE project_id = ?", (project_id,)).fetchall())
        acc_items = build_acceptance(acc_file.read_text(encoding="utf-8-sig", errors="replace"), known_plans, known_bugs, plan_titles)
    acc_mtime = now
    if acc_file.exists():
        acc_mtime = datetime.fromtimestamp(acc_file.stat().st_mtime, tz=timezone.utc).isoformat()
    for it in acc_items:
        acc_new = {
            "key": it["key"], "id": it["id"], "project_id": project_id, "series": it["series"],
            "section": it["section"], "must": it["must"], "forbid": it["forbid"], "method": it["method"],
            "status": it["status"], "test_file": it["test_file"], "test_type": it["test_type"],
            "test_status": it["test_status"],
            "plan_ids": json.dumps(it["plan_ids"], ensure_ascii=False),
            "bug_ids": json.dumps(it["bug_ids"], ensure_ascii=False),
        }
        acc_updated = _latest_iso(
            _kept_updated_at(prev_rows["acceptance"].get(it["key"]) or {}, acc_new, acc_mtime),
            prev_change_at.get("acceptance", {}).get(it["key"]),
        )
        conn.execute(
            "INSERT OR REPLACE INTO acceptance (key, id, project_id, series, section, must, forbid, method, status, test_file, test_type, test_status, plan_ids, bug_ids, created_at, updated_at, client_request_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (it["key"], it["id"], project_id, it["series"], it["section"], it["must"], it["forbid"], it["method"], it["status"],
             it["test_file"], it["test_type"], it["test_status"],
             acc_new["plan_ids"], acc_new["bug_ids"],
             prev_created["acceptance"].get(it["key"]) or now, acc_updated,
             prev_crids["acceptance"].get(it["key"])))
    acc_key_by_id = {}
    for it in acc_items:
        acc_key_by_id.setdefault(it["id"], it["key"])

    # 3. requirement
    req_file = root / "docs" / "需求台账.md"
    req_rows = []
    if req_file.exists():
        req_rows = build_requirements(req_file.read_text(encoding="utf-8-sig", errors="replace"), known_plans, known_bugs, acc_key_by_id)
    req_mtime = now
    if req_file.exists():
        req_mtime = datetime.fromtimestamp(req_file.stat().st_mtime, tz=timezone.utc).isoformat()
    for r in req_rows:
        kept = prev_req_state.get(r["key"]) or {}
        # 新建行的 created_at 初始取同步写入时间，但不得晚于 updated_at（源文件 mtime）
        req_created = prev_created["requirement"].get(r["key"]) or now
        if req_created > req_mtime:
            req_created = req_mtime
        req_new = {
            "key": r["key"], "id": r["id"], "project_id": project_id, "kind": r["kind"],
            "category": r["category"], "title": r["title"], "status": r["status"], "basis": r["basis"],
            "impl_status": r["impl_status"], "acceptance_raw": r["acceptance_raw"],
            "acceptance_ids": json.dumps(r["acceptance_ids"], ensure_ascii=False), "related": r["related"],
            "plan_ids": json.dumps(r["plan_ids"], ensure_ascii=False),
            "bug_ids": json.dumps(r["bug_ids"], ensure_ascii=False),
            "extra": json.dumps(r["extra"], ensure_ascii=False),
            "archived": kept.get("archived", 0), "verified_at": kept.get("verified_at"),
            "ai_opinion": kept.get("ai_opinion", ""),
            "test_group_ids": kept.get("test_group_ids") or "[]",
        }
        req_updated = _latest_iso(
            _kept_updated_at(prev_rows["requirement"].get(r["key"]) or {}, req_new, req_mtime),
            prev_change_at.get("requirement", {}).get(r["key"]),
        )
        conn.execute(
            "INSERT OR REPLACE INTO requirement (key, id, project_id, kind, category, title, status, basis, impl_status, acceptance_raw, acceptance_ids, related, plan_ids, bug_ids, extra, archived, verified_at, ai_opinion, test_group_ids, created_at, updated_at, client_request_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (r["key"], r["id"], project_id, r["kind"], r["category"], r["title"], r["status"], r["basis"], r["impl_status"],
             r["acceptance_raw"], req_new["acceptance_ids"], r["related"],
             req_new["plan_ids"], req_new["bug_ids"],
             req_new["extra"],
             kept.get("archived", 0), kept.get("verified_at"), kept.get("ai_opinion", ""),
             req_new["test_group_ids"],
             req_created, req_updated,
             prev_crids["requirement"].get(r["key"])))

    by_cat = {}
    for rel, _ in doc_files:
        c = cat_of[rel]
        by_cat[c] = by_cat.get(c, 0) + 1
    print(f"文档 doc: {len(doc_files)} 篇，分类 {len(by_cat)} 个")
    for c in DOC_CATEGORY_ORDER:
        if by_cat.get(c):
            print(f"  - {c}: {by_cat[c]}")
    series_cnt = {}
    for it in acc_items:
        series_cnt[it["series"]] = series_cnt.get(it["series"], 0) + 1
    linked_acc_test = sum(1 for it in acc_items if it["test_file"])
    print(f"验收清单 acceptance: {len(acc_items)} 条（系列 {len(series_cnt)} 个：{series_cnt}），关联测试映射 {linked_acc_test} 条")
    kinds = {}
    for r in req_rows:
        kinds[r["kind"]] = kinds.get(r["kind"], 0) + 1
    print(f"需求台账 requirement: {len(req_rows)} 条（{kinds}）")
    return project_id


if __name__ == "__main__":
    main()
