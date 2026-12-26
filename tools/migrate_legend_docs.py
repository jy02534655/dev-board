#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
migrate_legend_docs.py — 把「我的传奇」docs/plans 与 docs/bugs 的 Markdown 迁移到
dev-board 的「每项目本地库」：

    <项目目录>/.dev-board/dev-board.db      （本地数据，不进 git）
    <dev-board>/server/data/registry.db     （仅项目登记）

特点：
  - 解析全部字段：计划（分类/优先级/状态/摘要/验收标准/checklist/test_cases 含用例详情/configs 配置表/原始文档 docs/关联Bug）
                  Bug（类型/严重度/状态/描述/复现/实际/预期/代码定位/来源/关联Bug/修复信息）
  - 数据治理：源文档同编号不同条目（ID 冲突）自动重编号并记录；04-反复出现.md 引用条目标记重点关注 focus
  - 幂等：目标表已存在的 id 跳过（计划的 config 每次都会按源文档刷新）；加 --rebuild 先清空 plan/bug 再重建
  - 兼容旧版 dev-board.db：把 project 行复制到 registry.db，把 script/link 复制到项目库

用法：
  python tools/migrate_legend_docs.py [--rebuild] [--docs-root PATH]
"""
import argparse
import json
import re
import sqlite3
import subprocess
import sys
import time
from pathlib import Path

DEFAULT_DOCS_ROOT = Path(r"E:\游戏\我的传奇\docs")
DEV_BOARD_ROOT = Path(__file__).resolve().parent.parent
LEGACY_DB = DEV_BOARD_ROOT / "server" / "data" / "dev-board.db"
REGISTRY_DB = DEV_BOARD_ROOT / "server" / "data" / "registry.db"
PROJECT_NAME = "我的传奇"

# ─── 枚举映射 ───
PLAN_STATUS_MAP = {
    "✅": "done",
    "🚧": "in_progress",
    "📝": "planning",
    "🧭": "planning",
    "🧪": "in_progress",
    "⛔": "archived",
    "🗄": "archived",
}
BUG_FILE_STATUS = {
    "01-待修复.md": "open",
    "02-已修复.md": "fixed",
    "03-转需求.md": "transferred",
}

PROJECT_SCHEMA = """
CREATE TABLE IF NOT EXISTS plan (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  title      TEXT NOT NULL,
  category   TEXT NOT NULL DEFAULT '',
  priority   TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT 'planning',
  config     TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT,
  client_request_id TEXT
);
CREATE TABLE IF NOT EXISTS bug (
  id            TEXT PRIMARY KEY,
  project_id    TEXT NOT NULL,
  plan_id       TEXT,
  title         TEXT NOT NULL,
  type          TEXT NOT NULL DEFAULT '',
  description   TEXT NOT NULL DEFAULT '',
  steps         TEXT NOT NULL DEFAULT '',
  actual        TEXT NOT NULL DEFAULT '',
  expected      TEXT NOT NULL DEFAULT '',
  code_location TEXT NOT NULL DEFAULT '',
  source        TEXT NOT NULL DEFAULT '',
  related_bugs  TEXT NOT NULL DEFAULT '[]',
  fix_info      TEXT NOT NULL DEFAULT '{}',
  env           TEXT NOT NULL DEFAULT '',
  severity      TEXT NOT NULL DEFAULT 'normal',
  status        TEXT NOT NULL DEFAULT 'open',
  focus         INTEGER NOT NULL DEFAULT 0,
  focus_reason  TEXT NOT NULL DEFAULT '',
  raw_md        TEXT NOT NULL DEFAULT '',
  created_at    TEXT NOT NULL,
  updated_at    TEXT,
  client_request_id TEXT
);
CREATE TABLE IF NOT EXISTS script (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  name       TEXT NOT NULL,
  type       TEXT NOT NULL,
  command    TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  params     TEXT NOT NULL DEFAULT '{}',
  timeout    INTEGER NOT NULL DEFAULT 300,
  created_at TEXT NOT NULL,
  updated_at TEXT,
  client_request_id TEXT
);
CREATE TABLE IF NOT EXISTS link (
  id           TEXT PRIMARY KEY,
  project_id   TEXT NOT NULL,
  source_type  TEXT NOT NULL,
  source_id    TEXT NOT NULL,
  script_id    TEXT NOT NULL,
  relation_type TEXT NOT NULL DEFAULT 'regression',
  created_at   TEXT NOT NULL,
  client_request_id TEXT
);
CREATE TABLE IF NOT EXISTS test_run (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL,
  script_id   TEXT NOT NULL,
  bug_id      TEXT,
  status      TEXT NOT NULL DEFAULT 'running',
  exit_code   INTEGER,
  output      TEXT NOT NULL DEFAULT '',
  started_at  TEXT NOT NULL,
  finished_at TEXT
);
CREATE TABLE IF NOT EXISTS attachment (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  owner_type TEXT NOT NULL,
  owner_id   TEXT NOT NULL,
  filename   TEXT NOT NULL,
  path       TEXT NOT NULL,
  size       INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS doc (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  category   TEXT NOT NULL DEFAULT '',
  title      TEXT NOT NULL DEFAULT '',
  path       TEXT NOT NULL DEFAULT '',
  content    TEXT NOT NULL DEFAULT '',
  size       INTEGER NOT NULL DEFAULT 0,
  mtime      TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT,
  client_request_id TEXT
);
CREATE TABLE IF NOT EXISTS acceptance (
  key         TEXT PRIMARY KEY,
  id          TEXT NOT NULL,
  project_id  TEXT NOT NULL,
  series      TEXT NOT NULL DEFAULT '',
  section     TEXT NOT NULL DEFAULT '',
  must        TEXT NOT NULL DEFAULT '',
  forbid      TEXT NOT NULL DEFAULT '',
  method      TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT '',
  test_file   TEXT NOT NULL DEFAULT '',
  test_type   TEXT NOT NULL DEFAULT '',
  test_status TEXT NOT NULL DEFAULT '',
  plan_ids    TEXT NOT NULL DEFAULT '[]',
  bug_ids     TEXT NOT NULL DEFAULT '[]',
  created_at  TEXT NOT NULL,
  updated_at  TEXT,
  client_request_id TEXT
);
CREATE TABLE IF NOT EXISTS requirement (
  key            TEXT PRIMARY KEY,
  id             TEXT NOT NULL,
  project_id     TEXT NOT NULL,
  kind           TEXT NOT NULL DEFAULT 'requirement',
  category       TEXT NOT NULL DEFAULT '',
  title          TEXT NOT NULL DEFAULT '',
  status         TEXT NOT NULL DEFAULT '',
  basis          TEXT NOT NULL DEFAULT '',
  impl_status    TEXT NOT NULL DEFAULT '',
  acceptance_raw TEXT NOT NULL DEFAULT '',
  acceptance_ids TEXT NOT NULL DEFAULT '[]',
  related        TEXT NOT NULL DEFAULT '',
  plan_ids       TEXT NOT NULL DEFAULT '[]',
  bug_ids        TEXT NOT NULL DEFAULT '[]',
  test_group_ids TEXT NOT NULL DEFAULT '[]',
  extra          TEXT NOT NULL DEFAULT '{}',
  archived       INTEGER NOT NULL DEFAULT 0,
  verified_at    TEXT,
  ai_opinion     TEXT NOT NULL DEFAULT '',
  created_at     TEXT NOT NULL,
  updated_at     TEXT,
  client_request_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_doc_project ON doc(project_id);
CREATE INDEX IF NOT EXISTS idx_doc_category ON doc(category);
CREATE INDEX IF NOT EXISTS idx_acc_project ON acceptance(project_id);
CREATE INDEX IF NOT EXISTS idx_acc_series ON acceptance(series);
CREATE INDEX IF NOT EXISTS idx_acc_id ON acceptance(id);
CREATE INDEX IF NOT EXISTS idx_req_id ON requirement(id);
CREATE INDEX IF NOT EXISTS idx_req_project ON requirement(project_id);
CREATE INDEX IF NOT EXISTS idx_req_kind ON requirement(kind);
"""


def read_text(path: Path) -> str:
    return path.read_text(encoding="utf-8-sig", errors="replace")


def clean_md(text: str, limit: int = 0) -> str:
    s = str(text or "")
    s = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", s)
    s = s.replace("**", "").replace("`", "")
    s = re.sub(r"[ \t]+", " ", s)
    s = re.sub(r"\n{3,}", "\n\n", s).strip()
    if limit and len(s) > limit:
        s = s[:limit].rstrip() + "…"
    return s


def date_of(text: str, default: str = "2026-12-24") -> str:
    m = re.search(r"(20\d{2}-\d{2}-\d{2})", str(text or ""))
    return m.group(1) if m else default


def iso(day: str) -> str:
    return f"{day}T00:00:00Z"


# ─── 计划解析 ───
def parse_plan_readme(readme_text: str) -> dict:
    """从 README 索引表提取计划编号 → 优先级/状态"""
    plans = {}
    pattern = re.compile(
        r"\|\s*\[([A-Z]+-\d+|B-\d+)[^\]]*\]\([^)]+\)\s*\|\s*(P\d)\s*\|[^|]*\|([^|\n]*)"
    )
    for m in pattern.finditer(readme_text):
        plan_id, priority, status_cell = m.group(1), m.group(2), m.group(3).strip()
        status = "planning"
        for emoji, st in PLAN_STATUS_MAP.items():
            if emoji in status_cell:
                status = st
                break
        plans[plan_id] = {"priority": priority, "status": status}
    return plans


def extract_plan_status_from_readme(readme_text: str, plan_id: str) -> str:
    pattern = re.compile(
        r"\|\s*\[" + re.escape(plan_id) + r"[^\]]*\]\([^)]+\)\s*\|[^|]*\|[^|]*\|([^|\n]*)"
    )
    m = pattern.search(readme_text)
    if m:
        for emoji, status in PLAN_STATUS_MAP.items():
            if emoji in m.group(1):
                return status
    return "planning"


def plan_summary(plan_md: str) -> str:
    lines = [l.rstrip() for l in plan_md.split("\n")]
    # 优先取标题后的 blockquote 中「任务/目标/目的」行
    for line in lines[1:40]:
        s = line.strip()
        if s.startswith(">"):
            body = s.lstrip(">").strip()
            if re.match(r"^(任务|目标|目的|背景|一句话)", body):
                body = re.sub(r"^(任务|目标|目的|背景|一句话)[：:]\s*", "", body)
                if body and body != "---":
                    return clean_md(body, 240)
    # 其次取第一个正文段落
    for line in lines[1:60]:
        s = line.strip()
        if not s or s.startswith("#") or s.startswith(">") or s.startswith("---") or s.startswith("|"):
            continue
        return clean_md(s, 240)
    return ""


def plan_acceptance(plan_md: str) -> str:
    m = re.search(r"^##[^\n]*验收[^\n]*\n(.*?)(?=^##\s|\Z)", plan_md, re.M | re.S)
    if not m:
        return ""
    body = clean_md(m.group(1), 1200)
    return body


def split_table_row(line: str):
    """拆分 Markdown 表格行（支持 \\| 转义）"""
    s = line.strip()
    if s.startswith("|"):
        s = s[1:]
    if s.endswith("|") and not s.endswith("\\|"):
        s = s[:-1]
    cells, cur, i = [], "", 0
    while i < len(s):
        ch = s[i]
        if ch == "\\" and i + 1 < len(s) and s[i + 1] == "|":
            cur += "|"
            i += 2
            continue
        if ch == "|":
            cells.append(cur.strip())
            cur = ""
            i += 1
            continue
        cur += ch
        i += 1
    cells.append(cur.strip())
    return cells


def _is_sep_row(cells) -> bool:
    if not cells:
        return False
    for c in cells:
        c2 = c.replace(" ", "")
        if c2 == "":
            continue
        if not re.fullmatch(r":?-{2,}:?", c2):
            return False
    return True


def parse_tables(text: str):
    """解析 Markdown 文本里的全部表格 → [{headers, rows}]（rows 为二维数组）"""
    lines = text.split("\n")
    tables = []
    i = 0
    while i < len(lines):
        if lines[i].strip().startswith("|") and i + 1 < len(lines) and lines[i + 1].strip().startswith("|"):
            header = split_table_row(lines[i])
            sep = split_table_row(lines[i + 1])
            if _is_sep_row(sep) and any(c.strip() for c in header):
                rows = []
                j = i + 2
                while j < len(lines) and lines[j].strip().startswith("|"):
                    cells = split_table_row(lines[j])
                    if len(cells) < len(header):
                        cells += [""] * (len(header) - len(cells))
                    rows.append(cells[: len(header)])
                    j += 1
                tables.append({"headers": header, "rows": rows})
                i = j
                continue
        i += 1
    return tables


TC_ID_RE = re.compile(r"TC-[A-Za-z0-9]+(?:-[A-Za-z0-9]+)+")
TC_ID_COL_NAMES = {"编号", "用例编号", "用例", "TC", "编号（旧别名）", "id", "ID"}


def _tc_id_of(cell: str) -> str:
    m = TC_ID_RE.search(cell or "")
    return m.group(0) if m else ""


def parse_testcases(text: str):
    """解析 testcases.md → 测试用例对象列表（保持文档顺序）
    - 表格行 → {id, 表头: 单元格}（如 文件/类型/日志分类/前置条件/步骤/断言/日志输出）
    - ## TC-xxx 小节 → {id, title, detail: 小节正文 markdown}
    - 仅被正文提到的编号 → {id}
    """
    items = []
    by_id = {}

    def ensure(tid):
        if tid not in by_id:
            obj = {"id": tid}
            by_id[tid] = obj
            items.append(obj)
        return by_id[tid]

    # 1) 表格
    for tbl in parse_tables(text):
        headers = tbl["headers"]
        for row in tbl["rows"]:
            tid = ""
            id_col = -1
            for ci, c in enumerate(row):
                h = headers[ci].strip() if ci < len(headers) else ""
                t = _tc_id_of(c)
                if t and (h in TC_ID_COL_NAMES or ci == 0):
                    tid, id_col = t, ci
                    break
            if not tid:
                for ci, c in enumerate(row):
                    t = _tc_id_of(c)
                    if t:
                        tid = t
                        break
            if not tid:
                continue
            obj = ensure(tid)
            for ci, (h, c) in enumerate(zip(headers, row)):
                key = h.strip()
                if not key or ci == id_col or key in TC_ID_COL_NAMES:
                    continue
                val = c.strip()
                if val and key not in obj:
                    obj[key] = val

    # 2) ## / ### / #### TC-xxx 小节
    sec_re = re.compile(r"^(#{2,4})\s+(TC-[A-Za-z0-9]+(?:-[A-Za-z0-9]+)+)(.*)$", re.M)
    matches = list(sec_re.finditer(text))
    for idx, m in enumerate(matches):
        tid = m.group(2)
        title = re.sub(r"^[\s:：\-—]+", "", m.group(3).strip()).strip()
        if title.startswith("（") and title.endswith("）"):
            title = title[1:-1].strip()
        start = m.end()
        end = matches[idx + 1].start() if idx + 1 < len(matches) else len(text)
        body = text[start:end]
        h = re.search(r"^#{1,%d}\s+" % len(m.group(1)), body, re.M)
        if h:
            body = body[: h.start()]
        body = body.strip()
        obj = ensure(tid)
        if title and "title" not in obj:
            obj["title"] = title
        if body and "detail" not in obj:
            obj["detail"] = body[:4000]

    # 3) 正文中仅被提到的编号
    for m in TC_ID_RE.finditer(text):
        ensure(m.group(0))
    return items


def testcases_note(text: str) -> str:
    """testcases.md 开头的说明文字（表格/第一个 TC 小节之前）"""
    head = []
    for line in text.split("\n"):
        s = line.strip()
        if s.startswith("|") or re.match(r"^#{2,4}\s+TC-", s):
            break
        if not s or s.startswith("# "):
            continue
        head.append(s)
    return clean_md("\n".join(head), 600)


def parse_configs(text: str):
    """解析 configs.md → {tables, note, raw}"""
    tables = parse_tables(text)
    note_lines = []
    in_table = False
    for line in text.split("\n"):
        s = line.strip()
        if s.startswith("|"):
            in_table = True
            continue
        if in_table:
            in_table = False
        if not s or s.startswith("#"):
            continue
        note_lines.append(s)
    return {
        "tables": tables,
        "note": clean_md("\n".join(note_lines), 1500),
        "raw": text.strip()[:60000],
    }


PLAN_DOC_SKIP = {"checklists.md", "testcases.md", "configs.md"}

# 旧库只登记了 7 条脚本，自动测试规范里还有地图连通/巡路探针等入口未登记，这里按名称幂等补齐
DEFAULT_SCRIPTS = [
    ("script_map_connectivity", "全图连通审计（地图全格可达）", "audit",
     "python tools/gate/map_connectivity.py --all --report reports/latest/map_connectivity_full.json", 1800),
    ("script_map_probe", "全图巡路（地图点位仿真人探针）", "human-sim",
     "python tools/sim/run_map_probe.py --report reports/latest/map_connectivity_full.json --all", 2400),
    ("script_reachability_baseline", "全量点位可达性基线", "audit",
     "bash tools/run_reachability_baseline.sh", 1800),
    ("script_content_validate", "内容配置校验", "audit",
     "python -B tools/validate_content.py --json --output reports/latest/content_validation.json", 300),
    ("script_static_gate", "静态门禁（无引擎）", "audit", "check_static.cmd", 900),
    ("script_ui_baseline", "UI 截图基线", "audit",
     "python tools/gate/check_ui_baseline.py --require-baseline", 300),
    ("script_plan_test_audit", "计划级测试审计", "audit",
     "python -B tools/gate/plan_test_audit.py", 600),
    ("script_run_plan_tests", "一键跑某计划全部测试（改 params 的 --plan）", "other",
     "python -B tools/gate/run_plan_tests.py", 2400),
    ("script_soak_autohunt", "挂机 soak（60 分钟，需 GODOT_BIN）", "human-sim",
     "bash tools/gate/soak_autohunt.sh 60", 4200),
]
# script_run_plan_tests 使用 params 追加参数（后端把 params 展开为 --key=value）
DEFAULT_SCRIPT_PARAMS = {
    "script_run_plan_tests": {"--plan": "DROP-003"},
}


def collect_docs(plan_dir: Path):
    """收集计划目录下的原始 Markdown 文档（plan.md / requirements.md / research.md / 其他）"""
    docs = {}
    ordered = ["plan.md", "requirements.md", "research.md"]
    for name in ordered:
        f = plan_dir / name
        if f.exists():
            docs[name] = read_text(f)[:80000]
    for f in sorted(plan_dir.glob("*.md")):
        if f.name in PLAN_DOC_SKIP or f.name in docs:
            continue
        docs[f.name] = read_text(f)[:80000]
    return docs


def _parse_generic_checklist_tables(text: str) -> list:
    """checklists.md 没有日期行时，退回解析普通 Markdown 表格
    （如「里程碑 | 实际改动 | 验证」「项目 | 内容」「里程碑 | 内容 | 状态 | 涉及文件」）。"""
    items = []
    section = ""
    header = None
    for line in text.split("\n"):
        s = line.strip()
        if s.startswith("#"):
            section = re.sub(r"^#+\s*", "", s).strip()
            header = None
            continue
        if not s.startswith("|"):
            header = None
            continue
        cells = [c.strip() for c in s.strip("|").split("|")]
        if not cells or all(re.match(r"^:?-{2,}:?$", c) for c in cells if c):
            continue
        if header is None:
            header = cells
            continue
        action = clean_md(cells[0])
        if not action:
            continue
        rest = " · ".join(clean_md(c) for c in cells[1:] if c)
        item = {"date": "", "action": action, "files": rest[:1200]}
        if section:
            item["section"] = section
        items.append(item)
        if len(items) >= 300:
            break
    return items


def _parse_checkbox_checklist(text: str) -> list:
    """checklists.md 是 `- [x] / - [ ]` 复选清单时的解析（如 AUTO-011）。"""
    items = []
    section = ""
    for line in text.split("\n"):
        s = line.strip()
        if s.startswith("#"):
            section = re.sub(r"^#+\s*", "", s).strip()
            continue
        m = re.match(r"^[-*]\s+\[([ xX])\]\s+(.+)$", s)
        if not m:
            continue
        item = {"date": "", "action": clean_md(m.group(2)), "files": "", "checked": m.group(1).lower() == "x"}
        if section:
            item["section"] = section
        items.append(item)
        if len(items) >= 300:
            break
    return items


def parse_checklist(text: str) -> list:
    items = []
    for line in text.split("\n"):
        s = line.strip()
        if not s.startswith("|"):
            continue
        cells = [c.strip() for c in s.strip("|").split("|")]
        if len(cells) < 3 or not re.match(r"^\d{4}-\d{2}-\d{2}$", cells[0]):
            continue
        item = {"date": cells[0], "action": clean_md(cells[1]), "files": clean_md(cells[2])}
        if len(cells) > 3 and cells[3]:
            item["note"] = clean_md(cells[3], 300)
        items.append(item)
        if len(items) >= 300:
            break
    if not items:
        items = _parse_generic_checklist_tables(text)
    if not items:
        items = _parse_checkbox_checklist(text)
    return items


def collect_plan_dirs(plans_root: Path):
    """返回 [(plan_dir, category)]"""
    out = []
    for cat in sorted(plans_root.iterdir()):
        if not cat.is_dir() or cat.name.startswith("_"):
            continue
        if (cat / "plan.md").exists():
            if re.match(r"^[A-Z]+-\d+", cat.name):
                out.append((cat, "独立计划"))
            continue
        for sub in sorted(cat.iterdir()):
            if sub.is_dir() and (sub / "plan.md").exists() and re.match(r"^[A-Z]+-\d+", sub.name):
                out.append((sub, cat.name))
    return out


def extract_plan(plan_dir: Path, category: str, readme_index: dict, readme_text: str, project_root: Path):
    dir_name = plan_dir.name
    m = re.match(r"^([A-Z]+-\d+)", dir_name)
    if not m:
        return None
    plan_id = m.group(1)
    title = re.sub(r"^[A-Z]+-\d+[-—\s]*", "", dir_name).strip() or dir_name

    plan_md = read_text(plan_dir / "plan.md")
    summary = plan_summary(plan_md)
    acceptance = plan_acceptance(plan_md)

    priority = readme_index.get(plan_id, {}).get("priority", "")
    if not priority:
        pm = re.search(r"优先级[：:]\s*(P\d)", plan_md)
        priority = pm.group(1) if pm else ""
    status = extract_plan_status_from_readme(readme_text, plan_id)

    checklist = []
    checklist_raw = ""
    cl = plan_dir / "checklists.md"
    if cl.exists():
        cl_text = read_text(cl)
        checklist = parse_checklist(cl_text)
        checklist_raw = cl_text[:60000]
    test_cases = []
    tc_note = ""
    testcases_raw = ""
    tc = plan_dir / "testcases.md"
    if tc.exists():
        tc_text = read_text(tc)
        test_cases = parse_testcases(tc_text)
        tc_note = testcases_note(tc_text)
        testcases_raw = tc_text[:60000]
    configs = {"tables": [], "note": "", "raw": ""}
    cfg_file = plan_dir / "configs.md"
    if cfg_file.exists():
        configs = parse_configs(read_text(cfg_file))
    docs = collect_docs(plan_dir)

    dates = [c["date"] for c in checklist if c.get("date")]
    created = min(dates) if dates else "2026-12-24"
    updated = max(dates) if dates else created
    try:
        source_dir = plan_dir.relative_to(project_root).as_posix()
    except ValueError:
        source_dir = str(plan_dir)

    config = {
        "summary": summary,
        "acceptance": acceptance,
        "checklist": checklist,
        "checklist_raw": checklist_raw,
        "test_cases": test_cases,
        "test_cases_note": tc_note,
        "testcases_raw": testcases_raw,
        "configs": configs,
        "docs": docs,
        "linked_bugs": [],
        "source_dir": source_dir,
    }
    return {
        "id": plan_id,
        "title": title,
        "category": category,
        "priority": priority,
        "status": status,
        "config": config,
        "created_at": iso(created),
        "updated_at": iso(updated),
    }


# ─── Bug 解析 ───
BULLET_RE = re.compile(r"^-\s*\*\*(.+?)\*\*\s*[：:]\s*(.*)$")
BUG_ID_RE = re.compile(r"BUG-([^\s\-/（(，,、)）]+)-(\d+)")


def parse_bug_block(block: str, default_status: str, file_rel: str):
    lines = block.split("\n")
    header = lines[0].strip()
    if "xxx" in header.lower():
        return None
    # 范围/合并标题（仅 04 文件会出现，防御性跳过）
    if re.search(r"\d+\s*[~～]\s*\d+", header) or re.search(r"BUG-[^\s]+\s*/", header):
        return None
    hm = re.match(r"^(BUG-[^\s—–]+)\s*[—–]\s*(.+)$", header)
    if not hm:
        return None
    bug_id, title = hm.group(1).strip(), hm.group(2).strip()
    tm = re.match(r"^BUG-(.+?)-\d+$", bug_id)
    if not tm:
        return None
    bug_type = tm.group(1)

    fields, sections, intro = {}, {}, []
    cur_field, cur_section = None, None
    for line in lines[1:]:
        raw = line.rstrip()
        s = raw.strip()
        if s.startswith("## ") or s == "---":
            cur_field, cur_section = None, None
            continue
        sm = re.match(r"^###\s+(.+?)\s*$", s)
        if sm:
            cur_section = sm.group(1).strip()
            sections.setdefault(cur_section, [])
            cur_field = None
            continue
        if cur_section is not None:
            sections[cur_section].append(raw)
            continue
        bm = BULLET_RE.match(s)
        if bm:
            key, val = bm.group(1).strip(), bm.group(2).strip()
            fields[key] = (fields[key] + "\n" + val).strip() if fields.get(key) else val
            cur_field = key
            continue
        if not s:
            cur_field = None
            continue
        if cur_field:
            fields[cur_field] = (fields[cur_field] + "\n" + s).strip()
        else:
            intro.append(s)

    body_text = block
    section_text = {k: clean_md("\n".join(v)) for k, v in sections.items()}

    # 状态
    status = default_status
    status_field = fields.get("状态", "")
    if "WONT_FIX" in status_field or "WONT_FIX" in body_text[:800]:
        status = "wont_fix"
    elif "DUPLICATE" in status_field:
        status = "duplicate"
    elif "SKIPPED" in status_field and default_status == "open":
        status = "wont_fix"

    # 严重度
    sev_raw = fields.get("严重度", "normal")
    if sev_raw.startswith("高（核心") or sev_raw.startswith("高(核心"):
        severity = "critical"
    elif sev_raw.startswith("高"):
        severity = "high"
    elif sev_raw.startswith("中"):
        severity = "normal"
    elif sev_raw.startswith("低"):
        severity = "low"
    else:
        severity = "normal"

    source = fields.get("来源") or fields.get("原始提交") or ""
    steps = fields.get("复现") or fields.get("复现步骤") or ""
    actual = fields.get("实际") or fields.get("实际行为") or ""
    expected = fields.get("预期") or fields.get("预期行为") or ""
    code_location = fields.get("代码定位") or ""

    related_text = fields.get("关联") or fields.get("关联 Bug") or fields.get("关联Bug") or ""
    related = []
    for rm in BUG_ID_RE.finditer(related_text):
        rid = f"BUG-{rm.group(1)}-{rm.group(2)}"
        if rid != bug_id and rid not in related:
            related.append(rid)

    # 归属计划（转需求 / 已修复 的 归属计划）
    plan_text = fields.get("归属计划") or fields.get("关联计划") or fields.get("对应计划") or fields.get("目标计划") or ""
    plan_id = None
    pm = re.search(r"(?<![A-Za-z])([A-Z]{2,}-\d{2,3})(?![0-9])", plan_text)
    if pm:
        plan_id = pm.group(1)

    # 描述：原始描述（section）> 原始描述（字段）> 说明 > 用户反馈 > 判定 > 正文导语
    desc = ""
    if section_text.get("原始描述"):
        desc = section_text["原始描述"]
    if not desc:
        for key in ("原始描述", "说明", "用户反馈", "判定"):
            if fields.get(key):
                desc = fields[key]
                break
    if not desc and intro:
        desc = "\n".join(intro)

    # 修复信息
    fix_info = {}
    for src_key, dst_key in (("修复日期", "fix_date"), ("commit", "commit"), ("门禁结果", "gate_result"), ("归属计划", "plan_ref"), ("判定", "verdict"), ("首次登记", "first_seen"), ("复现日期", "repro_date")):
        if fields.get(src_key):
            fix_info[dst_key] = fields[src_key][:2000]
    notes = []
    for name in ("修复说明", "落地进展", "转需求记录", "新口径", "实施"):
        if section_text.get(name):
            notes.append(f"【{name}】{section_text[name]}")
    for key in ("修复说明", "说明", "用户反馈", "新口径"):
        if fields.get(key) and not notes:
            notes.append(f"【{key}】{fields[key]}")
    if notes:
        fix_info["fix_note"] = "\n\n".join(notes)[:6000]

    # 时间
    dates = re.findall(r"(20\d{2}-\d{2}-\d{2})", " ".join([
        fields.get("首次登记", ""), fields.get("原始提交", ""), fields.get("修复日期", ""),
        fields.get("复现日期", ""), file_rel,
    ]))
    created = min(dates) if dates else "2026-12-24"
    updated = max(dates) if dates else created

    return {
        "id": bug_id,
        "title": clean_md(title),
        "type": bug_type,
        "status": status,
        "severity": severity,
        "description": clean_md(desc, 8000),
        "steps": clean_md(steps, 4000),
        "actual": clean_md(actual, 4000),
        "expected": clean_md(expected, 4000),
        "code_location": clean_md(code_location, 1000),
        "source": clean_md(source, 300),
        "related_bugs": related,
        "fix_info": fix_info,
        "raw_md": body_text.strip()[:60000],
        "plan_id": plan_id,
        "created_at": iso(created),
        "updated_at": iso(updated),
        "source_file": file_rel,
    }


def parse_focus(bugs_root: Path) -> dict:
    """解析各类型 04-反复出现.md，返回 {bug_id: 原因}"""
    focus = {}

    def ids_from(text: str, default_type: str):
        out = set()
        for m in re.finditer(r"BUG-([^\s\-/（(，,、)）]+)-(\d+)\s*[~～]\s*(\d+)", text):
            t, a, b = m.group(1), int(m.group(2)), int(m.group(3))
            for n in range(a, b + 1):
                out.add(f"BUG-{t}-{n:03d}")
        for m in re.finditer(r"BUG-([^\s\-/（(，,、)）]+)-(\d+(?:\s*/\s*\d+)+)", text):
            t = m.group(1)
            for n in re.findall(r"\d+", m.group(2)):
                out.add(f"BUG-{t}-{int(n):03d}")
        for m in BUG_ID_RE.finditer(text):
            out.add(f"BUG-{m.group(1)}-{int(m.group(2)):03d}")
        return out

    for tdir in sorted(bugs_root.iterdir()):
        if not tdir.is_dir():
            continue
        f = tdir / "04-反复出现.md"
        if not f.exists():
            continue
        text = read_text(f)
        parts = re.split(r"^##\s+", text, flags=re.M)
        for part in parts[1:]:
            lines = part.split("\n")
            heading = lines[0].strip()
            if "BUG-" not in heading:
                continue
            reason = re.sub(r"（根因记录）|\(根因记录\)", "", heading).strip()
            ids = ids_from(heading, tdir.name)
            for line in lines[1:]:
                if "对应 OPEN 条目" in line:
                    ids |= ids_from(line, tdir.name)
                    break
            for bid in ids:
                focus.setdefault(bid, f"反复出现：{reason}"[:300])
    return focus


# ─── 主流程 ───
def setup_registry(legacy_conn, project_root: Path):
    REGISTRY_DB.parent.mkdir(parents=True, exist_ok=True)
    reg = sqlite3.connect(str(REGISTRY_DB))
    reg.execute("""
    CREATE TABLE IF NOT EXISTS project (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL,
      created_at TEXT NOT NULL, client_request_id TEXT
    )""")
    # 从旧库复制 project 行
    if legacy_conn is not None:
        try:
            rows = legacy_conn.execute("SELECT id, name, path, created_at, client_request_id FROM project").fetchall()
            for r in rows:
                reg.execute("INSERT OR IGNORE INTO project (id, name, path, created_at, client_request_id) VALUES (?,?,?,?,?)", r)
        except sqlite3.Error as e:
            print(f"[registry] 读取旧库 project 失败（忽略）: {e}")
    row = reg.execute("SELECT id FROM project WHERE name = ?", (PROJECT_NAME,)).fetchone()
    if row:
        project_id = row[0]
    else:
        project_id = f"proj_{int(time.time() * 1000)}"
        reg.execute("INSERT INTO project (id, name, path, created_at) VALUES (?,?,?,?)",
                    (project_id, PROJECT_NAME, str(project_root), "2026-12-24T00:00:00Z"))
    reg.commit()
    reg.close()
    return project_id


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--docs-root", default=str(DEFAULT_DOCS_ROOT))
    ap.add_argument("--rebuild", action="store_true", help="清空目标库 plan/bug 后重建")
    args = ap.parse_args()

    docs_root = Path(args.docs_root)
    project_root = docs_root.parent
    project_id = setup_registry(sqlite3.connect(str(LEGACY_DB)) if LEGACY_DB.exists() else None, project_root)

    project_db = project_root / ".dev-board" / "dev-board.db"
    project_db.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(project_db))
    conn.executescript(PROJECT_SCHEMA)
    if args.rebuild:
        conn.execute("DELETE FROM plan")
        conn.execute("DELETE FROM bug")
        conn.commit()

    plans_root = docs_root / "plans"
    bugs_root = docs_root / "bugs"
    readme_text = read_text(plans_root / "README.md") if (plans_root / "README.md").exists() else ""
    readme_index = parse_plan_readme(readme_text)

    # ── 计划 ──
    plans = []
    skipped_plans = []
    for plan_dir, category in collect_plan_dirs(plans_root):
        head = read_text(plan_dir / "plan.md")[:200]
        if re.match(r"^#\s*已合并", head) or "请勿在本目录新增内容" in head:
            skipped_plans.append(f"{plan_dir.name}（已合并的重复目录）")
            continue
        info = extract_plan(plan_dir, category, readme_index, readme_text, project_root)
        if info:
            plans.append(info)
    plan_ids = {p["id"] for p in plans}
    inserted_plans = 0
    for p in plans:
        exists = conn.execute("SELECT id FROM plan WHERE id = ?", (p["id"],)).fetchone()
        if exists and not args.rebuild:
            continue
        conn.execute(
            "INSERT OR REPLACE INTO plan (id, project_id, title, category, priority, status, config, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
            (p["id"], project_id, p["title"], p["category"], p["priority"], p["status"],
             json.dumps(p["config"], ensure_ascii=False), p["created_at"], p["updated_at"]))
        inserted_plans += 1

    # ── Bug：先收集全部条目（用于计算各类型最大编号） ──
    raw_bugs = []
    for tdir in sorted(bugs_root.iterdir()):
        if not tdir.is_dir() or tdir.name.startswith("_"):
            continue
        for fname, default_status in BUG_FILE_STATUS.items():
            f = tdir / fname
            if not f.exists():
                continue
            text = read_text(f)
            blocks = re.split(r"\n(?=## BUG-)", text)
            for b in blocks:
                if not b.lstrip().startswith("## BUG-"):
                    continue
                block = re.sub(r"^##\s+", "", b.lstrip(), count=1)
                rel = f.relative_to(project_root).as_posix()
                parsed = parse_bug_block(block, default_status, rel)
                if parsed:
                    raw_bugs.append(parsed)

    max_num = {}
    for b in raw_bugs:
        m = re.match(r"^BUG-(.+?)-(\d+)$", b["id"])
        if m:
            t, n = m.group(1), int(m.group(2))
            max_num[t] = max(max_num.get(t, 0), n)

    # 处理编号冲突：同 id 不同标题 → 新编号
    seen = {}
    collisions = []
    bugs = []
    for b in raw_bugs:
        oid = b["id"]
        if oid not in seen:
            seen[oid] = b["title"]
            bugs.append(b)
            continue
        if seen[oid] == b["title"]:
            continue  # 同一条目重复登记，跳过
        m = re.match(r"^BUG-(.+?)-(\d+)$", oid)
        t = m.group(1)
        max_num[t] = max_num.get(t, 0) + 1
        nid = f"BUG-{t}-{max_num[t]:03d}"
        note = f"（数据治理：源文档编号冲突，原编号 {oid} 已被另一条 Bug 占用，迁移时重编号为 {nid}）"
        b["fix_info"]["legacy_id"] = oid
        b["fix_info"]["collision_note"] = note
        b["id"] = nid
        seen[nid] = b["title"]
        bugs.append(b)
        collisions.append((oid, b["title"], nid))

    focus_map = parse_focus(bugs_root)

    inserted_bugs = 0
    focus_hits = 0
    for b in bugs:
        if b["plan_id"] and b["plan_id"] not in plan_ids:
            b["fix_info"]["plan_ref_unresolved"] = b["plan_id"]
            b["plan_id"] = None
        reason = focus_map.get(b["id"], "")
        focus = 1 if reason else 0
        if focus:
            focus_hits += 1
        exists = conn.execute("SELECT id FROM bug WHERE id = ?", (b["id"],)).fetchone()
        if exists and not args.rebuild:
            continue
        conn.execute(
            """INSERT OR REPLACE INTO bug
               (id, project_id, plan_id, title, type, description, steps, actual, expected, code_location,
                source, related_bugs, fix_info, env, severity, status, focus, focus_reason, raw_md, created_at, updated_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (b["id"], project_id, b["plan_id"], b["title"], b["type"], b["description"], b["steps"],
             b["actual"], b["expected"], b["code_location"], b["source"], json.dumps(b["related_bugs"], ensure_ascii=False),
             json.dumps(b["fix_info"], ensure_ascii=False), "", b["severity"], b["status"], focus, reason,
             b.get("raw_md", ""), b["created_at"], b["updated_at"]))
        inserted_bugs += 1

    # ── 回填计划的 linked_bugs ──
    linked = {}
    for b in bugs:
        if b["plan_id"]:
            linked.setdefault(b["plan_id"], []).append(b["id"])
    for p in plans:
        p["config"]["linked_bugs"] = sorted(linked.get(p["id"], []))
        conn.execute("UPDATE plan SET config = ? WHERE id = ?",
                     (json.dumps(p["config"], ensure_ascii=False), p["id"]))

    # ── 从旧库复制 script / link（项目库为空时） ──
    copied_scripts = copied_links = 0
    if LEGACY_DB.exists():
        legacy = sqlite3.connect(str(LEGACY_DB))
        try:
            if conn.execute("SELECT COUNT(*) FROM script").fetchone()[0] == 0:
                rows = legacy.execute("SELECT id, project_id, name, type, command, params, timeout, created_at, client_request_id FROM script").fetchall()
                for r in rows:
                    conn.execute("INSERT OR IGNORE INTO script (id, project_id, name, type, command, params, timeout, created_at, updated_at, client_request_id) VALUES (?,?,?,?,?,?,?,?,?,?)",
                                 (*r[:8], r[7], r[8]))
                    copied_scripts += 1
            if conn.execute("SELECT COUNT(*) FROM link").fetchone()[0] == 0:
                rows = legacy.execute("SELECT id, project_id, source_type, source_id, script_id, relation_type, created_at, client_request_id FROM link").fetchall()
                for r in rows:
                    # 复制前先校验引用的 Bug/计划与脚本都存在（旧库可能残留悬挂关联）
                    src_table = "bug" if r[2] == "bug" else "plan"
                    ok_src = conn.execute(f"SELECT 1 FROM {src_table} WHERE id = ?", (r[3],)).fetchone()
                    ok_script = conn.execute("SELECT 1 FROM script WHERE id = ?", (r[4],)).fetchone()
                    if not ok_src or not ok_script:
                        continue
                    conn.execute("INSERT OR IGNORE INTO link (id, project_id, source_type, source_id, script_id, relation_type, created_at, client_request_id) VALUES (?,?,?,?,?,?,?,?)", r)
                    copied_links += 1
        except sqlite3.Error as e:
            print(f"[legacy] 复制 script/link 失败（忽略）: {e}")
        legacy.close()

    # ── 补充默认测试脚本（按 id 或名称幂等） ──
    added_scripts = 0
    for sid, name, stype, command, timeout in DEFAULT_SCRIPTS:
        exists = conn.execute("SELECT 1 FROM script WHERE project_id = ? AND (id = ? OR name = ?)",
                              (project_id, sid, name)).fetchone()
        if exists:
            continue
        params_json = json.dumps(DEFAULT_SCRIPT_PARAMS.get(sid, {}), ensure_ascii=False)
        conn.execute(
            "INSERT OR IGNORE INTO script (id, project_id, name, type, command, params, timeout, created_at, updated_at, client_request_id) VALUES (?,?,?,?,?,?,?,?,?,?)",
            (sid, project_id, name, stype, command, params_json, timeout,
             "2026-12-24T00:00:00Z", "2026-12-24T00:00:00Z", None))
        added_scripts += 1

    # ── 脚本功能详细说明补全（只填空白，不覆盖用户手改内容） ──
    try:
        from script_descriptions import apply_descriptions
        apply_descriptions(conn, force=False, fix_commands=True)
    except Exception as e:
        print(f"[script-desc] 功能说明补全失败（忽略）: {e}")

    # ── 清理悬挂关联：source_id 不在 bug/plan 中，或 script_id 不存在 ──
    dangling_links = []
    for lid, st, sid, scid in conn.execute("SELECT id, source_type, source_id, script_id FROM link").fetchall():
        table = "bug" if st == "bug" else "plan"
        ok_src = conn.execute(f"SELECT 1 FROM {table} WHERE id = ?", (sid,)).fetchone()
        ok_script = conn.execute("SELECT 1 FROM script WHERE id = ?", (scid,)).fetchone()
        if not ok_src or not ok_script:
            dangling_links.append((lid, st, sid, scid))
            conn.execute("DELETE FROM link WHERE id = ?", (lid,))

    conn.commit()

    # ── 校验报告 ──
    def scalar(sql, params=()):
        return conn.execute(sql, params).fetchone()[0]

    total_plans = scalar("SELECT COUNT(*) FROM plan")
    total_bugs = scalar("SELECT COUNT(*) FROM bug")
    focus_total = scalar("SELECT COUNT(*) FROM bug WHERE focus = 1")
    cat_total = scalar("SELECT COUNT(DISTINCT category) FROM plan WHERE category <> ''")
    type_total = scalar("SELECT COUNT(DISTINCT type) FROM bug WHERE type <> ''")
    linked_plans = scalar("SELECT COUNT(*) FROM plan WHERE config LIKE '%\"linked_bugs\": [\"%'")
    plan_linked = scalar("SELECT COUNT(*) FROM bug WHERE plan_id IS NOT NULL")
    desc_ok = scalar("SELECT COUNT(*) FROM bug WHERE description <> ''")
    actual_ok = scalar("SELECT COUNT(*) FROM bug WHERE actual <> ''")
    steps_ok = scalar("SELECT COUNT(*) FROM bug WHERE steps <> ''")
    scripts_total = scalar("SELECT COUNT(*) FROM script")
    links_total = scalar("SELECT COUNT(*) FROM link")
    tc_total = sum(len(p["config"].get("test_cases") or []) for p in plans)
    tc_detail = sum(1 for p in plans for t in (p["config"].get("test_cases") or [])
                    if isinstance(t, dict) and len(t) > 1)
    cfg_plans = sum(1 for p in plans if (p["config"].get("configs") or {}).get("raw"))
    cfg_tables = sum(len((p["config"].get("configs") or {}).get("tables") or []) for p in plans)
    doc_plans = sum(1 for p in plans if p["config"].get("docs"))
    doc_files = sum(len(p["config"].get("docs") or {}) for p in plans)
    print("=" * 60)
    print(f"项目库: {project_db}")
    print(f"项目ID: {project_id}")
    print(f"计划: 解析 {len(plans)} 条，本次写入 {inserted_plans}，库内 {total_plans} 条")
    print(f"Bug : 解析 {len(bugs)} 条，本次写入 {inserted_bugs}，库内 {total_bugs} 条")
    print(f"重点关注(focus): {focus_total} 条")
    print(f"计划分类: {cat_total} 个")
    print(f"Bug 类型: {type_total} 个")
    print(f"计划关联 Bug(linked_bugs 非空): {linked_plans} 个")
    print(f"测试用例: 共 {tc_total} 条（含详情 {tc_detail} 条）")
    print(f"配置文档(configs.md): {cfg_plans} 个计划，{cfg_tables} 张配置表")
    print(f"原始文档(docs): {doc_plans} 个计划，共 {doc_files} 份 md")
    print(f"Bug 关联计划: {plan_linked} 条")
    print(f"Bug 描述非空: {desc_ok} / {total_bugs}")
    print(f"Bug 实际行为非空: {actual_ok} / {total_bugs}")
    print(f"Bug 复现步骤非空: {steps_ok} / {total_bugs}")
    print(f"脚本: 库内 {scripts_total} 条（本次从旧库复制 {copied_scripts}，补充默认 {added_scripts}）")
    print(f"关联: 库内 {links_total} 条（本次从旧库复制 {copied_links}，清理悬挂 {len(dangling_links)}）")
    if dangling_links:
        print("清理悬挂关联（引用的 Bug/计划或脚本已不存在）:")
        for lid, st, sid, scid in dangling_links:
            print(f"  - {lid}: {st} {sid} -> script {scid}")
    if collisions:
        print("编号冲突（已重编号）:")
        for oid, title, nid in collisions:
            print(f"  - {oid}「{title}」→ {nid}")
    else:
        print("编号冲突: 无")
    if skipped_plans:
        print("跳过的重复/合并计划目录:", "；".join(skipped_plans))
    print("计划状态分布:", dict(conn.execute("SELECT status, COUNT(*) FROM plan GROUP BY status").fetchall()))
    print("Bug 状态分布:", dict(conn.execute("SELECT status, COUNT(*) FROM bug GROUP BY status").fetchall()))
    print("Bug 严重度分布:", dict(conn.execute("SELECT severity, COUNT(*) FROM bug GROUP BY severity").fetchall()))
    print("=" * 60)
    conn.close()

    # ── 资料库（doc / acceptance / requirement）同步，失败不影响主迁移 ──
    try:
        sync_script = Path(__file__).resolve().parent / "sync_legend_library.py"
        r = subprocess.run(
            [sys.executable, str(sync_script), "--project-root", str(project_root), "--db", str(project_db)],
            check=False, capture_output=True, text=True, timeout=300)
        for line in (r.stdout or "").strip().splitlines():
            print(f"[library] {line}")
        if r.returncode != 0:
            print(f"[library] 资料库同步返回码 {r.returncode}（忽略）: {(r.stderr or '').strip()[:300]}")
    except Exception as e:
        print(f"[library] 资料库同步失败（忽略）: {e}")


if __name__ == "__main__":
    main()
