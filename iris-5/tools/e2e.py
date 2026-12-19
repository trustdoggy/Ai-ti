#!/usr/bin/env python3
"""Handnote end-to-end check in Demo mode (Playwright + Chromium).

Starts the real Node server (server.mjs) with no key, then drives the page:
landing render, demo playback, sign flow, reply flow, SRT download, copy,
feedback, connect dialog validation, text size, persistence and mobile layout.
Writes screenshots to ../screenshots/ and a JSON report to ../qa_report.json.

Run:
  LD_LIBRARY_PATH=/workspace/tmp/syslibs/usr/lib/x86_64-linux-gnu python3 tools/e2e.py
  NODE_BIN=/path/to/node python3 tools/e2e.py
"""
import json
import os
import shutil
import socket
import subprocess
import sys
import time
import urllib.request
from datetime import datetime
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
SHOTS = ROOT / "screenshots"
SHOTS.mkdir(exist_ok=True)


def find_node() -> str:
    candidates = [
        os.environ.get("NODE_BIN"),
        shutil.which("node"),
        str(ROOT.parent.parent / ".tools" / "node-v22.24.0-linux-x64" / "bin" / "node"),
        str(ROOT.parent.parent / ".local" / "node24" / "bin" / "node"),
    ]
    for c in candidates:
        if c and Path(c).exists():
            return c
    raise SystemExit("Node not found. Set NODE_BIN=/path/to/node")


def free_port() -> int:
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


class Report:
    def __init__(self, suite: str):
        self.suite = suite
        self.results = []
        self.console = []

    def check(self, name: str, ok: bool, detail: str = ""):
        ok = bool(ok)
        self.results.append({"name": name, "ok": ok, "detail": str(detail)[:400]})
        print(("PASS" if ok else "FAIL"), "-", name, ("| " + str(detail)[:140]) if detail else "")
        return ok

    @property
    def passed(self):
        return sum(1 for r in self.results if r["ok"])

    def save(self, path: Path):
        payload = {
            "suite": self.suite,
            "ranAt": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "passed": self.passed,
            "total": len(self.results),
            "console": self.console,
            "results": self.results,
        }
        path.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
        return payload


def start_server(node: str, port: int, extra_env: dict | None = None):
    env = dict(os.environ)
    env.update({"PORT": str(port), "HOST": "127.0.0.1", "SIGN_SPEAK_API_KEY": ""})
    if extra_env:
        env.update(extra_env)
    proc = subprocess.Popen([node, "server.mjs"], cwd=str(ROOT), env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    base = f"http://127.0.0.1:{port}"
    for _ in range(80):
        try:
            with urllib.request.urlopen(f"{base}/api/health", timeout=1) as r:
                if r.status == 200:
                    return proc, base
        except Exception:
            time.sleep(0.15)
    proc.terminate()
    raise RuntimeError("server did not become healthy: " + (proc.stdout.read() if proc.stdout else ""))


def watch_console(page, report: Report):
    page.on("console", lambda m: report.console.append(f"{m.type}: {m.text}") if m.type in ("error", "warning") else None)
    page.on("pageerror", lambda e: report.console.append(f"PAGEERROR: {e}"))


def main() -> int:
    node = find_node()
    port = free_port()
    proc, base = start_server(node, port)
    report = Report("Handnote demo-mode QA (Playwright + Chromium)")
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            ctx = browser.new_context(viewport={"width": 1280, "height": 900}, accept_downloads=True)
            ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=base)
            page = ctx.new_page()
            watch_console(page, report)
            page.goto(f"{base}/?fast=1")
            page.wait_for_selector('html[data-ready="true"]', timeout=10000)

            # ---- landing -----------------------------------------------------
            report.check("boot: page title", page.title() == "Handnote — family voice notes in ASL and voice", page.title())
            report.check("boot: h1 heading", page.locator("#thread-title").inner_text() == "The Alvarez family")
            report.check("boot: demo badge", page.locator("#mode-badge").inner_text() == "Demo mode · simulated")
            report.check("boot: four demo notes rendered", page.locator("article.note").count() == 4, page.locator("article.note").count())
            report.check("boot: two people chips", page.locator("#people-list .person").count() == 2)
            report.check("boot: every note has a transcript with segments", page.locator("article.note .seg").count() >= 9, page.locator("article.note .seg").count())
            report.check("boot: skip link points to #main", page.locator("a.skip-link").get_attribute("href") == "#main")
            report.check("boot: no console errors or page errors", len([c for c in report.console if c.startswith(("error", "PAGEERROR"))]) == 0, report.console)

            page.screenshot(path=str(SHOTS / "01-desktop-thread.png"), full_page=True)

            # ---- demo playback ----------------------------------------------
            first_stage = page.locator("article.note").first.locator("[data-stage]")
            first_stage.locator('[data-action="play"]').click()
            page.wait_for_timeout(150)
            report.check("playback: stage marks playing", "is-playing" in (first_stage.get_attribute("class") or ""))
            page.wait_for_timeout(2700)  # first segment ends at 2.4 s
            cap = first_stage.locator("[data-caption]").inner_text()
            report.check("playback: caption advances to the next segment", cap == "Are you free for lunch on Saturday?", cap)
            report.check("playback: active segment follows", page.locator("article.note").first.locator(".seg.is-active").count() == 1)
            first_stage.locator('[data-action="play"]').click()
            page.wait_for_timeout(100)
            report.check("playback: pause stops the preview", "is-playing" not in (first_stage.get_attribute("class") or ""))

            # ---- segment click ----------------------------------------------
            second_seg = page.locator("article.note").first.locator(".seg").nth(2)
            second_seg.click()
            page.wait_for_timeout(100)
            report.check("segment: click highlights the line", "is-active" in (second_seg.get_attribute("class") or ""))
            report.check("segment: caption shows the clicked line", first_stage.locator("[data-caption]").inner_text() == "We can try the new place on Main Street.")

            # ---- copy ---------------------------------------------------------
            copy_btn = page.locator("article.note").nth(1).locator('[data-action="copy"]')
            copy_btn.click()
            page.wait_for_timeout(300)
            clip = page.evaluate("navigator.clipboard.readText()")
            report.check("copy: transcript on the clipboard", clip.startswith("Thank you for the package, Grandma."), clip[:60])

            # ---- srt download --------------------------------------------------
            with page.expect_download() as dl:
                page.locator("article.note").nth(1).locator('[data-action="srt"]').click()
            download = dl.value
            srt_path = download.path()
            srt_text = Path(srt_path).read_text(encoding="utf-8")
            report.check("srt: download filename", download.suggested_filename.endswith(".srt"), download.suggested_filename)
            report.check("srt: file has 3 numbered cues", srt_text.count("-->") == 3 and srt_text.startswith("1\n00:00:00,000 --> 00:00:03,100"), srt_text[:80].replace("\n", "\\n"))

            # ---- feedback (demo) ---------------------------------------------
            note1 = page.locator("article.note").nth(1)
            note1.locator(".fixbox summary").click()
            form = note1.locator("form.feedback-form")
            form.locator('input[name="rating"][value="bad"]').check()
            form.locator('input[name="correction"]').fill("Thank you for the package!")
            form.locator('button[type="submit"]').click()
            page.wait_for_timeout(300)
            status = form.locator(".feedback-status").inner_text()
            report.check("feedback: demo acknowledges locally", "saved in this demo" in status and "POST /v1/feedback" in status, status)

            # ---- trace ("How this was made") ----------------------------------
            note1.locator("details.trace summary").click()
            rows = note1.locator("table.trace-table tbody tr").count()
            meta = note1.locator(".trace-meta").inner_text()
            report.check("trace: five simulated requests listed", rows == 5, rows)
            report.check("trace: estimated cost shown and labelled simulated", "Estimated cost" in meta and "Simulated demo note" in meta, meta)
            page.screenshot(path=str(SHOTS / "10-desktop-trace-open.png"), clip=note1.bounding_box())

            # ---- sign flow -------------------------------------------------------
            page.click("#btn-sign")
            page.wait_for_timeout(300)
            report.check("sign dialog: opens", page.evaluate("document.querySelector('#dlg-sign').open"))
            report.check("sign dialog: demo notice visible", page.locator("#sign-demo-note").is_visible())
            report.check("sign dialog: retake hidden before recording", not page.locator("#btn-retake").is_visible())
            page.screenshot(path=str(SHOTS / "02-desktop-sign-dialog.png"))
            page.select_option("#demo-clip", "sample_recipe")
            page.click("#btn-sign-send")
            page.wait_for_selector("#sign-steps .step[data-step='result']", timeout=5000)
            page.wait_for_function("document.querySelectorAll('article.note').length === 5", timeout=15000)
            page.wait_for_timeout(200)
            report.check("sign flow: dialog closed after success", not page.evaluate("document.querySelector('#dlg-sign').open"))
            new_note = page.locator("article.note").last
            segs = new_note.locator(".seg-text").all_inner_texts()
            report.check("sign flow: note uses the chosen sample transcript", segs == ["Grandma, can you send me the kimchi recipe?", "I want to make it for my friends."], segs)
            report.check("sign flow: note chip names IRIS 5 model", "SIGN → TEXT · IRIS 5 · iris.5.glance" == new_note.locator(".chip").inner_text(), new_note.locator(".chip").inner_text())
            report.check("sign flow: note has 5 trace rows", new_note.locator("table.trace-table tbody tr").count() == 5)
            report.check("sign flow: composer note added to thread (5 notes)", page.locator("article.note").count() == 5)
            page.screenshot(path=str(SHOTS / "03-desktop-after-sign-note.png"), full_page=True)

            # ---- listen (demo) ---------------------------------------------------
            page.locator("#toast").wait_for(state="hidden", timeout=6000)
            page.locator("article.note").last.locator('[data-action="listen"]').click()
            page.wait_for_timeout(300)
            toast = page.locator("#toast").inner_text()
            report.check("listen: demo uses the browser voice or explains it", ("browser voice" in toast) or ("no built-in voice" in toast), toast)

            # ---- reply flow (typed text, demo) -----------------------------------
            page.click("#btn-voice")
            page.wait_for_timeout(200)
            report.check("reply dialog: record voice hidden in demo", not page.locator("#voice-record-row").is_visible())
            page.select_option("#demo-voice", "sample_sunday")
            report.check("reply dialog: sample fills the textarea", page.input_value("#reply-text") == "Sunday at noon works for me. I will make the soup and you bring dessert.")
            page.fill("#reply-text", "Saturday works better for me. Can we change the day?")
            report.check("reply dialog: editing clears the sample choice", page.input_value("#demo-voice") == "")
            page.screenshot(path=str(SHOTS / "04-desktop-reply-dialog.png"))
            page.click("#btn-reply-send")
            page.wait_for_function("document.querySelectorAll('article.note').length === 6", timeout=15000)
            page.wait_for_timeout(200)
            voice_note = page.locator("article.note").last
            report.check("reply flow: voice note added with avatar chip", voice_note.locator(".chip").inner_text() == "VOICE → SIGN · AVATAR · v2-subject-2", voice_note.locator(".chip").inner_text())
            report.check("reply flow: typed text became timed segments", voice_note.locator(".seg").count() == 2, voice_note.locator(".seg").count())
            report.check("reply flow: trace has generate + render", voice_note.locator("table.trace-table tbody tr").count() == 2)

            # ---- text size -------------------------------------------------------
            before = page.evaluate("getComputedStyle(document.documentElement).fontSize")
            page.click("#btn-text-scale")
            mid = page.evaluate("getComputedStyle(document.documentElement).fontSize")
            page.click("#btn-text-scale")
            big = page.evaluate("getComputedStyle(document.documentElement).fontSize")
            page.click("#btn-text-scale")
            back = page.evaluate("getComputedStyle(document.documentElement).fontSize")
            report.check("text size: cycles 16px → 20px → 24px → 16px", (before, mid, big, back) == ("16px", "20px", "24px", "16px"), f"{before},{mid},{big},{back}")

            # ---- connect dialog validation ---------------------------------------
            page.click("#btn-connect")
            page.wait_for_timeout(200)
            page.screenshot(path=str(SHOTS / "05-desktop-connect-dialog.png"))
            page.check("#mode-live")
            page.fill("#api-key", "not-a-key")
            page.click("#btn-connect-save")
            page.wait_for_timeout(200)
            err = page.locator("#connect-error").inner_text()
            report.check("connect: rejects a malformed key", "does not look like a Sign-Speak key" in err, err)
            page.fill("#api-key", "")
            page.click("#btn-connect-save")
            page.wait_for_timeout(200)
            err2 = page.locator("#connect-error").inner_text()
            report.check("connect: live without a key is refused", "Enter a Sign-Speak API key" in err2, err2)
            page.click("#mode-demo")
            page.click("#btn-connect-save")
            page.wait_for_timeout(200)
            report.check("connect: back to demo keeps the badge", page.locator("#mode-badge").inner_text() == "Demo mode · simulated")
            page.click('[data-close="dlg-connect"]')
            page.wait_for_timeout(150)
            report.check("connect: dialog closes", not page.evaluate("document.querySelector('#dlg-connect').open"))

            # ---- how it works ------------------------------------------------------
            page.click("#btn-how")
            page.wait_for_timeout(200)
            report.check("how: dialog opens with the explanation", page.locator("#dlg-how").is_visible() and "dinner table syndrome" in page.locator("#dlg-how").inner_text())
            page.screenshot(path=str(SHOTS / "06-desktop-how-it-works.png"))
            page.keyboard.press("Escape")
            page.wait_for_timeout(150)
            report.check("how: Escape closes the dialog", not page.evaluate("document.querySelector('#dlg-how').open"))

            # ---- persistence across reload -----------------------------------------
            page.reload()
            page.wait_for_selector('html[data-ready="true"]', timeout=10000)
            report.check("persistence: notes survive a reload", page.locator("article.note").count() == 6, page.locator("article.note").count())
            report.check("persistence: saved feedback line is restored", page.locator("article.note").nth(1).locator("form.feedback-form").count() == 1)

            # ---- reset demo -----------------------------------------------------------
            page.click("#btn-reset-demo")
            page.wait_for_timeout(300)
            report.check("reset: thread returns to four demo notes", page.locator("article.note").count() == 4, page.locator("article.note").count())

            # ---- keyboard: tab to skip link, focus visible --------------------------------
            page.reload()
            page.wait_for_selector('html[data-ready="true"]', timeout=10000)
            page.keyboard.press("Tab")
            focused = page.evaluate("document.activeElement && document.activeElement.className")
            report.check("keyboard: first Tab reaches the skip link", "skip-link" in (focused or ""), focused)
            outline = page.evaluate("getComputedStyle(document.activeElement).outlineStyle")
            report.check("keyboard: focused skip link shows an outline", outline not in ("none", ""), outline)
            ctx.close()

            # ---- mobile ---------------------------------------------------------------
            mctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, device_scale_factor=2)
            mpage = mctx.new_page()
            watch_console(mpage, report)
            mpage.goto(f"{base}/?fast=1")
            mpage.wait_for_selector('html[data-ready="true"]', timeout=10000)
            overflow = mpage.evaluate("document.documentElement.scrollWidth - window.innerWidth")
            report.check("mobile 390px: no horizontal overflow", overflow <= 1, f"overflow={overflow}px")
            mpage.screenshot(path=str(SHOTS / "07-mobile-thread.png"), full_page=True)
            mpage.click("#btn-sign")
            mpage.wait_for_timeout(300)
            mpage.screenshot(path=str(SHOTS / "08-mobile-sign-dialog.png"))
            overflow2 = mpage.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
            report.check("mobile 390px: sign dialog fits", overflow2 <= 1, f"overflow={overflow2}px")
            mctx.close()
            browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()

    report.check("console: no errors in any page", len([c for c in report.console if c.startswith(("error", "PAGEERROR"))]) == 0, report.console[:5])
    payload = report.save(ROOT / "qa_report.json")
    print(f"\n{payload['passed']}/{payload['total']} checks passed → qa_report.json")
    return 0 if payload["passed"] == payload["total"] else 1


if __name__ == "__main__":
    sys.exit(main())
