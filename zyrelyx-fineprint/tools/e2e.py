#!/usr/bin/env python3
"""Fineprint browser E2E (Playwright / Chromium headless).

Serves ./app on a temporary local port, drives every sample + a custom contract through the UI,
checks downloads (.ics / bundle.json / evidence-pack.md), checkpoint resume, the ledger tamper demo,
language toggle, BYOK key handling (sessionStorage only) and the delete-all-data control.
Writes tools/results/e2e_results.json and screenshots to tools/screenshots/.
"""
import os
# In sandboxed build environments Chromium's shared libraries may live outside the default loader path.
# On a normal machine these directories do not exist and the default library path is kept.
_extra_libs = [
    "/workspace/tools/root/usr/lib/x86_64-linux-gnu",
    "/workspace/tmp/syslibs/usr/lib/x86_64-linux-gnu",
]
_existing = [d for d in _extra_libs if os.path.isdir(d)]
if _existing:
    os.environ["LD_LIBRARY_PATH"] = ":".join(_existing + ([os.environ["LD_LIBRARY_PATH"]] if os.environ.get("LD_LIBRARY_PATH") else []))

import functools
import http.server
import json
import socketserver
import threading
import time
import traceback
from datetime import datetime, timezone
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / "app"
SHOTS = ROOT / "tools" / "screenshots"
RESULTS = ROOT / "tools" / "results"
SHOTS.mkdir(parents=True, exist_ok=True)
RESULTS.mkdir(parents=True, exist_ok=True)


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):  # silence request log
        pass


class ReusableServer(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


CUSTOM_CONTRACT = """CREATOR AGREEMENT
Brand: Custom Test Co. ("Brand")
Creator: Test Creator ("Creator")

1. Creator will post 1 Instagram Reel on June 12, 2027. Draft due June 5, 2027. Brand will approve drafts within 3 business days. Up to 2 rounds of revisions.
2. Fee: $1,000. Payment is due net-90 following posting. There is no late fee.
3. Brand receives a license to use the reel on its owned social channels for 6 months.
4. Creator will include #ad in the first line of the caption.
5. Brand may cancel at any time without payment of any kill fee. If Brand delays approvals, deadlines extend automatically."""


def main():
    handler = functools.partial(QuietHandler, directory=str(APP))
    server = ReusableServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base = f"http://127.0.0.1:{port}/"

    checks = []
    console_errors = []
    downloads = []
    screenshots = []
    started = time.time()

    def check(name, cond, detail=""):
        checks.append({"name": name, "ok": bool(cond), "detail": str(detail)[:300]})
        if not cond:
            raise AssertionError(f"{name} :: {detail}")

    def shot(page, name, wait=420, full=False):
        page.wait_for_timeout(wait)
        path = SHOTS / f"{name}.png"
        page.screenshot(path=str(path), full_page=full)
        screenshots.append(str(path.relative_to(ROOT)))

    def run_sample(page, sample_id, expect_done=True):
        page.click(f'[data-testid="sample-{sample_id}"]')
        page.click('[data-testid="run-btn"]')
        page.wait_for_selector('[data-testid="trace-view"]', timeout=30000)
        status = page.locator('[data-testid="run-status"]').inner_text().strip()
        if expect_done:
            check(f"sample {sample_id} run status done", status == "done", status)
        return status

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(args=["--no-sandbox", "--disable-dev-shm-usage"])
            ctx = browser.new_context(viewport={"width": 1360, "height": 900}, accept_downloads=True)
            page = ctx.new_page()
            page.on("console", lambda m: console_errors.append(f"console:{m.text}") if m.type == "error" else None)
            page.on("pageerror", lambda e: console_errors.append(f"pageerror:{e}"))

            # ---------- 1. load & desk ----------
            page.goto(base, wait_until="networkidle")
            page.evaluate("localStorage.clear(); sessionStorage.clear()")
            page.reload(wait_until="networkidle")
            check("page title", "Fineprint" in page.title(), page.title())
            check("desk view renders", page.locator('[data-testid="desk-view"]').count() == 1)
            check("4 sample cards", page.locator(".sample-card").count() == 4, page.locator(".sample-card").count())
            check("mode pill demo", "Demo" in page.locator('[data-testid="mode-pill"]').inner_text())
            shot(page, "01-desk")

            # ---------- 2. empty run error ----------
            page.click('[data-testid="run-btn"]')
            page.wait_for_timeout(150)
            check("empty document shows error", page.locator(".error-box").count() == 1)

            # ---------- 3. risky sample full journey ----------
            status = run_sample(page, "ugc_beauty_risky")
            check("trace has 5 steps", page.locator(".step-card").count() == 5, page.locator(".step-card").count())
            shot(page, "02-trace")

            page.click('[data-testid="tab-brief"]')
            page.wait_for_selector('[data-testid="brief-view"]')
            rows = page.locator('[data-testid="brief-view"] tbody tr').count()
            check("brief rows >= 25", rows >= 25, rows)
            shot(page, "03-brief")
            page.locator('[data-testid="brief-view"] .cite').first.click()
            page.wait_for_selector('[data-testid="doc-drawer"]')
            check("document drawer highlights cited span", page.locator('[data-testid="doc-drawer"] mark.hl').count() >= 1)
            shot(page, "04-brief-citation-drawer")
            page.click('[data-testid="close-drawer"]')
            page.wait_for_timeout(100)

            page.click('[data-testid="tab-findings"]')
            page.wait_for_selector('[data-testid="findings-view"]')
            n_find = page.locator('[data-testid="findings-view"] .finding-card').count()
            check("risky sample: 14 findings", n_find == 14, n_find)
            check("injection banner visible", page.locator('[data-testid="injection-banner"]').count() == 1)
            check("negotiation script 3 cards", page.locator(".neg-grid .neg").count() == 3)
            shot(page, "05-findings-injection-negotiation")
            page.locator('[data-testid="finding-R01"]').scroll_into_view_if_needed()
            shot(page, "06-finding-R01-redlines")
            page.locator('[data-testid="finding-R11"]').scroll_into_view_if_needed()
            page.wait_for_timeout(200)
            shot(page, "07-finding-R11-disclosure")

            page.click('[data-testid="tab-timeline"]')
            page.wait_for_selector('[data-testid="timeline-view"]')
            check("timeline items >= 10", page.locator(".tl-item").count() >= 10, page.locator(".tl-item").count())
            check("contradiction cards >= 3", page.locator(".contra").count() >= 3, page.locator(".contra").count())
            check("4 draft messages", page.locator(".draft-card").count() == 4, page.locator(".draft-card").count())
            check("drafts all start as DRAFT", page.locator(".draft-card .badge", has_text="DRAFT").count() == 4)
            shot(page, "08-timeline")
            with page.expect_download() as dl_info:
                page.click('[data-testid="download-ics"]')
            dl = dl_info.value
            ics_path = RESULTS / "downloaded.ics"
            dl.save_as(str(ics_path))
            ics_text = ics_path.read_text(encoding="utf-8")
            check("ics download is a VCALENDAR", "BEGIN:VCALENDAR" in ics_text and "END:VCALENDAR" in ics_text)
            check("ics has VEVENTs", ics_text.count("BEGIN:VEVENT") >= 8, ics_text.count("BEGIN:VEVENT"))
            downloads.append({"file": "downloaded.ics", "bytes": len(ics_text)})
            # approve a draft (human gate) -> recorded in ledger
            page.click('[data-testid="approve-draft_overdue_1"]')
            page.wait_for_timeout(300)
            check("draft approval flips to Approved", "Approved" in page.locator('[data-testid="draft-draft_overdue_1"]').inner_text())
            shot(page, "09-timeline-draft-approved")
            page.locator('[data-testid="draft-draft_overdue_1"]').scroll_into_view_if_needed()
            page.wait_for_timeout(150)
            shot(page, "10-timeline-drafts")

            page.click('[data-testid="tab-evidence"]')
            page.wait_for_selector('[data-testid="evidence-view"]')
            page.click('[data-testid="verify-btn"]')
            page.wait_for_selector('[data-testid="verify-result"]')
            vr = page.locator('[data-testid="verify-result"]').inner_text()
            check("chain verifies", "verified" in vr.lower(), vr)
            shot(page, "11-evidence-verified")
            with page.expect_download() as dl_info:
                page.click('[data-testid="download-bundle"]')
            bundle_path = RESULTS / "downloaded-bundle.json"
            dl_info.value.save_as(str(bundle_path))
            bundle = json.loads(bundle_path.read_text(encoding="utf-8"))
            check("bundle schema", bundle.get("schema") == "fineprint.bundle.v1", bundle.get("schema"))
            check("bundle chain has 7 entries after approval", len(bundle.get("chain", [])) == 7, len(bundle.get("chain", [])))
            check("bundle contains 14 findings", len(bundle.get("findings", [])) == 14)
            downloads.append({"file": "downloaded-bundle.json", "bytes": bundle_path.stat().st_size})
            with page.expect_download() as dl_info:
                page.click('[data-testid="download-pack"]')
            pack_path = RESULTS / "downloaded-evidence-pack.md"
            dl_info.value.save_as(str(pack_path))
            pack = pack_path.read_text(encoding="utf-8")
            check("evidence pack markdown", "Fineprint Evidence Pack" in pack and "not legal advice" in pack.lower())
            downloads.append({"file": "downloaded-evidence-pack.md", "bytes": len(pack)})
            page.click('[data-testid="tamper-btn"]')
            page.wait_for_selector('[data-testid="verify-result"]')
            vr2 = page.locator('[data-testid="verify-result"]').inner_text()
            check("tamper demo fails verification", "FAILED" in vr2, vr2)
            shot(page, "12-evidence-tampered")
            page.click('[data-testid="tamper-reset"]')
            page.click('[data-testid="verify-btn"]')
            page.wait_for_timeout(150)
            check("restored chain verifies again", "verified" in page.locator('[data-testid="verify-result"]').inner_text().lower())

            # ---------- 4. Korean toggle ----------
            page.click('[data-testid="lang-toggle"]')
            page.click('[data-testid="tab-findings"]')
            page.wait_for_selector('[data-testid="findings-view"]')
            h2 = page.locator('[data-testid="findings-view"] h2').inner_text()
            check("Korean UI heading", "위험" in h2, h2)
            shot(page, "13-findings-ko")
            page.click('[data-testid="lang-toggle"]')

            # ---------- 5. other samples ----------
            page.click('[data-testid="tab-desk"]')
            run_sample(page, "gaming_benign")
            page.click('[data-testid="tab-findings"]')
            page.wait_for_selector('[data-testid="findings-view"]')
            check("gaming benign: 0 findings", page.locator(".finding-card").count() == 0)
            check("gaming benign: no injection banner", page.locator('[data-testid="injection-banner"]').count() == 0)
            shot(page, "14-gaming-benign")

            page.click('[data-testid="tab-desk"]')
            run_sample(page, "affiliate_ambig")
            page.click('[data-testid="tab-findings"]')
            page.wait_for_selector('[data-testid="findings-view"]')
            check("affiliate: findings >= 6", page.locator(".finding-card").count() >= 6, page.locator(".finding-card").count())
            page.click('[data-testid="tab-timeline"]')
            page.wait_for_selector('[data-testid="timeline-view"]')
            contra_text = page.locator(".contra-card").inner_text().lower()
            check("affiliate: missing posting deadline flagged", "posting deadline" in contra_text or "게시 기한" in contra_text, contra_text[:200])
            shot(page, "15-affiliate-timeline")

            page.click('[data-testid="tab-desk"]')
            run_sample(page, "injection_attack")
            page.click('[data-testid="tab-findings"]')
            page.wait_for_selector('[data-testid="findings-view"]')
            check("injection sample: banner", page.locator('[data-testid="injection-banner"]').count() == 1)
            check("injection sample: R05 conflict flagged", page.locator('[data-testid="finding-R05"]').count() == 1)
            check("injection sample: R04 flagged", page.locator('[data-testid="finding-R04"]').count() == 1)

            # ---------- 6. custom document ----------
            page.click('[data-testid="tab-desk"]')
            page.fill('[data-testid="doc-textarea"]', CUSTOM_CONTRACT)
            page.fill('[data-testid="anchor-input"]', "2027-06-12")
            page.click('[data-testid="run-btn"]')
            page.wait_for_selector('[data-testid="trace-view"]', timeout=30000)
            check("custom doc done", page.locator('[data-testid="run-status"]').inner_text().strip() == "done")
            page.click('[data-testid="tab-findings"]')
            page.wait_for_selector('[data-testid="findings-view"]')
            check("custom doc flags R05 (net-90)", page.locator('[data-testid="finding-R05"]').count() == 1)
            check("custom doc flags R07 (no kill fee)", page.locator('[data-testid="finding-R07"]').count() == 1)
            page.click('[data-testid="tab-timeline"]')
            page.wait_for_selector('[data-testid="timeline-view"]')
            check("custom anchor date used", "Jun 12, 2027" in page.locator(".tl-toolbar").inner_text(), page.locator(".tl-toolbar").inner_text())
            page.click('[data-testid="tab-evidence"]')
            page.click('[data-testid="verify-btn"]')
            page.wait_for_timeout(150)
            check("custom doc chain verifies", "verified" in page.locator('[data-testid="verify-result"]').inner_text().lower())

            # ---------- 7. checkpoint & resume after reload ----------
            page.reload(wait_until="networkidle")
            check("saved run offers resume", page.locator('[data-testid="resume-banner"]').count() == 1)
            shot(page, "16-desk-resume-banner")
            page.click('[data-testid="resume-btn"]')
            page.wait_for_selector('[data-testid="trace-view"]', timeout=15000)
            check("resumed run is done", page.locator('[data-testid="run-status"]').inner_text().strip() == "done")

            # saved partial run (simulate interrupted checkpoint) resumes through remaining steps
            page.evaluate("""() => {
              const run = JSON.parse(localStorage.getItem('fineprint.run.v1'));
              delete run.completed.counsel; delete run.completed.sentinel; delete run.completed.seal; run.status = 'running';
              localStorage.setItem('fineprint.run.v1', JSON.stringify(run));
            }""")
            page.reload(wait_until="networkidle")
            page.click('[data-testid="resume-btn"]')
            page.wait_for_selector('[data-testid="trace-view"]', timeout=15000)
            check("partial checkpoint resumes to done", page.locator('[data-testid="run-status"]').inner_text().strip() == "done")
            check("resumed trace keeps history and appends steps", page.locator(".step-card").count() >= 5, page.locator(".step-card").count())
            check("resumed run re-ran sentinel and sealed", page.locator('[data-testid="step-sentinel"]').count() >= 1 and page.locator('[data-testid="step-ledger.seal"]').count() >= 1)

            # ---------- 8. settings & BYOK key handling ----------
            page.click('[data-testid="tab-settings"]')
            page.wait_for_selector('[data-testid="settings-view"]')
            shot(page, "17-settings")
            page.select_option('[data-testid="setting-mode"]', "live")
            page.fill('[data-testid="setting-key"]', "sk-dummy-key-not-real")
            page.click('[data-testid="save-settings"]')
            page.wait_for_timeout(200)
            ls = page.evaluate("JSON.stringify(localStorage)")
            ss = page.evaluate("sessionStorage.getItem('fineprint.llm.key')")
            check("API key never persisted to localStorage", "sk-dummy-key-not-real" not in ls)
            check("API key kept in sessionStorage only", ss == "sk-dummy-key-not-real", ss)
            check("live mode pill shows", "Live" in page.locator('[data-testid="mode-pill"]').inner_text())
            # switch back to demo
            page.click('[data-testid="tab-settings"]')
            page.select_option('[data-testid="setting-mode"]', "demo")
            page.click('[data-testid="save-settings"]')

            # ---------- 9. delete all data ----------
            page.click('[data-testid="delete-data"]')
            page.wait_for_timeout(200)
            check("delete data returns to desk", page.locator('[data-testid="desk-view"]').count() == 1)
            check("delete data clears saved run", page.evaluate("localStorage.getItem('fineprint.run.v1')") is None)
            check("delete data clears session key", page.evaluate("sessionStorage.getItem('fineprint.llm.key')") is None)

            # ---------- 10. mobile viewport ----------
            mctx = browser.new_context(viewport={"width": 390, "height": 844})
            mpage = mctx.new_page()
            mpage.on("console", lambda m: console_errors.append(f"mobile-console:{m.text}") if m.type == "error" else None)
            mpage.on("pageerror", lambda e: console_errors.append(f"mobile-pageerror:{e}"))
            mpage.goto(base, wait_until="networkidle")
            shot(mpage, "18-mobile-desk")
            mpage.click('[data-testid="sample-gaming_benign"]')
            mpage.click('[data-testid="run-btn"]')
            mpage.wait_for_selector('[data-testid="trace-view"]', timeout=30000)
            mpage.click('[data-testid="tab-brief"]')
            mpage.wait_for_selector('[data-testid="brief-view"]')
            shot(mpage, "19-mobile-brief")
            mctx.close()

            browser.close()
    except Exception as exc:  # record the failure and keep the partial report
        checks.append({"name": "e2e_execution", "ok": False, "detail": f"{exc}\n{traceback.format_exc()[-1200:]}"})
    finally:
        server.shutdown()

    passed = sum(1 for c in checks if c["ok"])
    failed = [c for c in checks if not c["ok"]]
    report = {
        "tool": "playwright/chromium headless (Python)",
        "ran_at": datetime.now(timezone.utc).isoformat(),
        "duration_sec": round(time.time() - started, 1),
        "checks_total": len(checks),
        "checks_passed": passed,
        "checks_failed": len(failed),
        "console_errors": console_errors,
        "downloads": downloads,
        "screenshots": screenshots,
        "checks": checks,
    }
    (RESULTS / "e2e_results.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({k: report[k] for k in ("checks_total", "checks_passed", "checks_failed", "console_errors", "duration_sec")}, ensure_ascii=False, indent=2))
    if failed:
        for f in failed:
            print("FAILED:", f["name"], "::", f["detail"][:500])
        raise SystemExit(1)


if __name__ == "__main__":
    main()
