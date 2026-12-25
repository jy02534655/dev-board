# -*- coding: utf-8 -*-
"""record_test_run.py — 测试结果自动记录到 dev-board（双通道：REST API 优先，SQLite 兜底）。

支持场景：
  1. dev-board 服务运行中 → 调 REST API 写入（字段级校验、幂等）
  2. dev-board 服务未运行 → 直接写项目 .dev-board/dev-board.db 的 test_run 表

用法：
  # 门禁跑完后自动记录（check_all.py 内部调用，也可手动调用）
  python record_test_run.py --project-id proj_xxx --project-path /path/to/project \
    --plan-id MAP-001 --result passed --report reports/latest/gate_report.json \
    --note "GUT 全量通过"

  # vitest 跑完后记录
  python record_test_run.py --project-id proj_10router --project-path D:/Code/me/10router \
    --plan-id plan_xxx --result passed --report reports/vitest-results.json \
    --note "vitest 单元测试通过"

  # 不传 --report 时，从 --result 和 --note 直接记录（无报告文件）
  python record_test_run.py --project-id proj_xxx --project-path /path/to/project \
    --plan-id MAP-001 --result failed --note "人工验证失败"

退出码：0=记录成功，1=记录失败（不影响测试本身的退出码）
"""

import argparse
import json
import os
import sqlite3
import sys
import time
import urllib.request
import urllib.error

DEVBOARD_API = "http://127.0.0.1:5180"


def gen_run_id():
    """生成 run ID，格式与 dev-board managers.js genId 一致。"""
    return "run_%s%s" % (
        time.strftime("%Y%m%d%H%M%S"),
        "%06x" % (int(time.time() * 1000) % 0xffffff),
    )


def now_iso():
    """ISO 时间戳（UTC，与 dev-board now() 格式一致）。"""
    return time.strftime("%Y-%m-%dT%H:%M:%S.", time.gmtime()) + "%03dZ" % (int(time.time() * 1000) % 1000)


def try_rest_api(args):
    """尝试通过 REST API 写入。成功返回 True，失败返回 False。"""
    try:
        # 优先用计划验证接口（不需要 bug_id）
        if args.plan_id:
            url = "%s/api/plans/%s/verify" % (DEVBOARD_API, args.plan_id)
            body = json.dumps({
                "result": args.result,
                "note": args.note or "",
                "project_id": args.project_id,
            }).encode("utf-8")
            req = urllib.request.Request(url, data=body, method="POST",
                                         headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=5) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                if data.get("success"):
                    print("[RECORD] REST API 记录成功：plan=%s result=%s" % (args.plan_id, args.result))
                    return True
        # 没有 plan_id 时用 test-runs/manual（需要 bug_id）
        if args.bug_id:
            url = "%s/api/test-runs/manual" % DEVBOARD_API
            body = json.dumps({
                "bug_id": args.bug_id,
                "result": args.result,
                "note": args.note or "",
                "plan_id": args.plan_id or None,
                "project_id": args.project_id,
            }).encode("utf-8")
            req = urllib.request.Request(url, data=body, method="POST",
                                         headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=5) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                if data.get("success"):
                    print("[RECORD] REST API 记录成功：bug=%s result=%s" % (args.bug_id, args.result))
                    return True
        return False
    except (urllib.error.URLError, OSError, json.JSONDecodeError) as e:
        print("[RECORD] REST API 不可用（%s），降级到直接 SQLite 写入" % e)
        return False


def write_sqlite(args, report_data=None):
    """直接写项目 .dev-board/dev-board.db 的 test_run 表。"""
    db_path = os.path.join(args.project_path, ".dev-board", "dev-board.db")
    if not os.path.isfile(db_path):
        print("[RECORD][ERROR] 项目库不存在：%s" % db_path)
        return False

    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    run_id = gen_run_id()
    ts = now_iso()
    status = "passed" if args.result == "passed" else "failed"
    exit_code = 0 if args.result == "passed" else 1

    # 构建 output 和 summary
    output_parts = []
    summary_data = {}
    if report_data:
        if args.source == "gate":
            # gate_report.json 格式
            summary = report_data.get("summary", {})
            output_parts.append("[门禁] 模式=%s 步骤通过=%d 失败=%d 跳过=%d" % (
                report_data.get("mode", ""),
                summary.get("passed", 0),
                summary.get("failed", 0),
                summary.get("skipped", 0),
            ))
            summary_data = {
                "mode": report_data.get("mode", ""),
                "passed": summary.get("passed", 0),
                "failed": summary.get("failed", 0),
                "skipped": summary.get("skipped", 0),
                "duration_sec": summary.get("duration_sec", 0),
                "exit_code": summary.get("exit_code", exit_code),
            }
            steps = report_data.get("steps", [])
            for s in steps:
                output_parts.append("  %s: %s (%.1fs)" % (s.get("name", ""), s.get("status", ""), s.get("duration_sec", 0)))
        elif args.source == "vitest":
            # vitest JSON 格式
            totals = report_data.get("totals", {})
            output_parts.append("[Vitest] tests=%d pass=%d fail=%d" % (
                totals.get("tests", 0),
                totals.get("passed", 0),
                totals.get("failed", 0),
            ))
            summary_data = {
                "tests": totals.get("tests", 0),
                "passed": totals.get("passed", 0),
                "failed": totals.get("failed", 0),
            }
    if args.note:
        output_parts.append(args.note)

    output = "\n".join(output_parts)
    summary_json = json.dumps(summary_data, ensure_ascii=False)

    try:
        conn.execute(
            """INSERT INTO test_run
               (id, project_id, script_id, bug_id, plan_id, kind, status, exit_code,
                output, script_snapshot, duration_ms, trigger_source, trigger_actor,
                attempt, max_attempts, params_json, env_fingerprint, summary, log_path,
                started_at, finished_at)
               VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, '{}', NULL, 'auto', ?, 1, 1, '{}', '{}', ?, ?, ?, ?)""",
            [run_id, args.project_id, args.bug_id or None, args.plan_id or None,
             args.kind, status, exit_code, output,
             "auto", summary_json, args.report or "", ts, ts],
        )
        conn.commit()
        print("[RECORD] SQLite 写入成功：run=%s plan=%s status=%s" % (run_id, args.plan_id or "-", status))
        return True
    except sqlite3.Error as e:
        print("[RECORD][ERROR] SQLite 写入失败：%s" % e)
        return False
    finally:
        conn.close()


def parse_report(report_path, source):
    """解析报告文件，返回 dict 或 None。"""
    if not report_path or not os.path.isfile(report_path):
        return None
    try:
        with open(report_path, "r", encoding="utf-8") as f:
            return json.load(f)
    except (json.JSONDecodeError, OSError) as e:
        print("[RECORD][WARN] 报告解析失败：%s（%s）" % (report_path, e))
        return None


def main():
    global DEVBOARD_API
    parser = argparse.ArgumentParser(description="测试结果自动记录到 dev-board")
    parser.add_argument("--project-id", required=True, help="项目 ID（如 proj_my11gjm2ucr4yu）")
    parser.add_argument("--project-path", required=True, help="项目根目录路径")
    parser.add_argument("--plan-id", default="", help="关联计划编号")
    parser.add_argument("--bug-id", default="", help="关联 Bug 编号")
    parser.add_argument("--result", required=True, choices=["passed", "failed"], help="测试结果")
    parser.add_argument("--report", default="", help="报告文件路径（gate_report.json 或 vitest JSON）")
    parser.add_argument("--note", default="", help="记录备注")
    parser.add_argument("--kind", default="script", choices=["script", "manual"], help="记录类型")
    parser.add_argument("--source", default="gate", choices=["gate", "vitest"], help="报告来源格式")
    parser.add_argument("--api", default=DEVBOARD_API, help="dev-board API 地址")
    args = parser.parse_args()

    DEVBOARD_API = args.api

    report_data = parse_report(args.report, args.source)

    # 优先 REST API，失败则直接 SQLite
    if not try_rest_api(args):
        if not write_sqlite(args, report_data):
            sys.exit(1)


if __name__ == "__main__":
    main()
