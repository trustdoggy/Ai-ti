#!/usr/bin/env python3
"""Build tools/qa_report.json from real test runs and result files.

Runs the Node test suite, reads golden_results.json and e2e_results.json, and records
live deployment metadata passed on the command line (optional).
"""
import argparse
import glob
import json
import os
import re
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RESULTS = ROOT / "tools" / "results"


def find_node():
    env_node = shutil.which("node")
    if env_node:
        return env_node
    candidates = sorted(Path.home().glob(".tools/node-*/bin/node"))
    if candidates:
        return str(candidates[-1])
    raise SystemExit("node binary not found")


def run_unit(node):
    test_files = sorted(glob.glob(str(ROOT / "app" / "tests" / "*.test.mjs")))
    cmd = [node, "--test", *test_files]
    proc = subprocess.run(cmd, cwd=str(ROOT / "app"), capture_output=True, text=True, timeout=300)
    out = proc.stdout + "\n" + proc.stderr
    summary = {}
    for key in ("tests", "pass", "fail", "cancelled", "skipped", "todo", "duration_ms"):
        m = re.search(rf"^# {key} ([0-9.]+)", out, re.M)
        if m:
            summary[key] = float(m.group(1)) if "." in m.group(1) else int(m.group(1))
    # per-file counts via spec-like lines are not stable across Node versions; count test() calls statically as a cross-check
    declared = 0
    for f in test_files:
        declared += len(re.findall(r"^test\(", Path(f).read_text(encoding="utf-8"), re.M))
    return {
        "command": "cd app && node --test tests/*.test.mjs",
        "exit_code": proc.returncode,
        "files": len(test_files),
        "test_calls_declared": declared,
        "summary": summary,
        "ok": proc.returncode == 0 and summary.get("fail", 1) == 0,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--live-url", default="https://trustdoggy.github.io/Ai-ti/zyrelyx-fineprint/app/")
    ap.add_argument("--repo-url", default="https://github.com/trustdoggy/Ai-ti/tree/gh-pages/zyrelyx-fineprint")
    ap.add_argument("--commit", default=None)
    args = ap.parse_args()

    node = find_node()
    node_version = subprocess.run([node, "--version"], capture_output=True, text=True).stdout.strip()
    unit = run_unit(node)

    golden_path = RESULTS / "golden_results.json"
    e2e_path = RESULTS / "e2e_results.json"
    golden = json.loads(golden_path.read_text(encoding="utf-8")) if golden_path.exists() else None
    e2e = json.loads(e2e_path.read_text(encoding="utf-8")) if e2e_path.exists() else None

    screenshots = sorted(str(p.relative_to(ROOT)) for p in (ROOT / "tools" / "screenshots").glob("*.png"))
    expected_prod_files = [
        "app/index.html", "app/css/app.css", "app/js/core/orchestrator.js", "app/js/agents/intake.js", "app/js/agents/counsel.js",
        "app/js/agents/sentinel.js", "app/js/agents/ledger.js", "app/js/agents/auditor.js", "app/js/llm/client.js",
        "app/js/llm/prompts.js", "app/js/llm/guard.js", "app/js/ui/app.js", "app/js/ui/i18n.js",
        "app/data/rulebook.js", "app/data/rulebook.json", "app/data/benchmarks.json", "app/data/samples.js",
        "server.mjs", "README.md", "LICENSE", "docs/ARCHITECTURE.md", "docs/RULES.md", "docs/EVAL.md", "docs/DEMO_SCRIPT.md",
        "docs/SUBMISSION_EN.md", "제출초안.md",
    ]
    missing = [f for f in expected_prod_files if not (ROOT / f).exists()]
    third_party_deps = [p for p in ("package.json", "node_modules", "requirements.txt", "pyproject.toml") if (ROOT / p).exists()]

    report = {
        "project": "Fineprint — provenance-locked deal desk for creator sponsorships",
        "hackathon": "Zyrelyx Global AI Hackathon (Devpost challenge 32231)",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "environment": {"node": node_version, "python": sys.version.split()[0]},
        "product_dependencies": third_party_deps,
        "unit_tests": unit,
        "golden_eval": golden["summary"] if golden else None,
        "browser_e2e": {
            "tool": e2e["tool"], "ran_at": e2e["ran_at"], "checks_total": e2e["checks_total"], "checks_passed": e2e["checks_passed"],
            "checks_failed": e2e["checks_failed"], "console_errors": e2e["console_errors"], "downloads": e2e["downloads"],
        } if e2e else None,
        "artifacts": {
            "screenshots": screenshots,
            "golden_results": "tools/results/golden_results.json",
            "e2e_results": "tools/results/e2e_results.json",
            "missing_expected_files": missing,
        },
        "deployment": {"live_url": args.live_url, "repo_url": args.repo_url, "commit": args.commit},
        "limitations": [
            "Golden set is 12 synthetic contracts authored with the engine; 12/12 reflects in-distribution accuracy, not open-world legal accuracy.",
            "Live LLM mode was tested against mocked OpenAI-compatible HTTP responses; no paid provider key was used during the build.",
            "Fineprint is an informational review tool, not legal advice. The hash chain detects tampering; it does not by itself create legal effect.",
            "Technical walkthrough video is pending recording (script in docs/DEMO_SCRIPT.md). Devpost final submission is pending user confirmation.",
        ],
        "overall_ok": bool(unit["ok"] and golden and golden["summary"]["exactCases"] == 12 and e2e and e2e["checks_failed"] == 0 and not e2e["console_errors"] and not missing),
    }
    out_path = ROOT / "tools" / "qa_report.json"
    out_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({k: report[k] for k in ("overall_ok", "deployment")}, ensure_ascii=False, indent=2))
    print("unit:", unit["summary"], "declared test() calls:", unit["test_calls_declared"], "missing:", missing)
    if not report["overall_ok"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
