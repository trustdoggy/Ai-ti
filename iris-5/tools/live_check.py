#!/usr/bin/env python3
"""Handnote live smoke test against the real Sign-Speak API (2026-12-20).

Starts server.mjs with SIGN_SPEAK_API_KEY from the environment (never printed),
opens the app in a fresh browser context, reads GET /v1/usage, then sends one
typed voice note through the real POST /v1/sign/generations (slg.3.md) and
waits for the signing-avatar MP4. Saves a screenshot and prints a JSON summary
(status, request ids, timings, note ids). No secret is written to output.

Run:
  SIGN_SPEAK_API_KEY="$SIGN_SPEAK_API_KEY" python3 tools/live_check.py
"""
import json
import os
import shutil
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "screenshots"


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


def main() -> int:
    key = os.environ.get("SIGN_SPEAK_API_KEY", "")
    if not key.startswith("s8k_"):
        print(json.dumps({"ok": False, "error": "SIGN_SPEAK_API_KEY missing"}))
        return 2
    node = find_node()
    port = free_port()
    env = dict(os.environ)
    env.update({"PORT": str(port), "HOST": "127.0.0.1"})
    proc = subprocess.Popen(
        [node, "server.mjs"], cwd=str(ROOT), env=env,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    base = f"http://127.0.0.1:{port}"
    summary = {"ok": False, "base": base}
    try:
        for _ in range(80):
            try:
                with urllib.request.urlopen(f"{base}/api/health", timeout=1) as r:
                    if r.status == 200:
                        break
            except Exception:
                time.sleep(0.15)
        with urllib.request.urlopen(f"{base}/api/config", timeout=3) as r:
            summary["config"] = json.loads(r.read().decode())
        with sync_playwright() as p:
            browser = p.chromium.launch()
            ctx = browser.new_context(viewport={"width": 1280, "height": 900})
            page = ctx.new_page()
            errors = []
            page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(base)
            page.wait_for_selector('html[data-ready="true"]', timeout=15000)
            summary["badge"] = page.locator("#mode-badge").inner_text()
            summary["notes_at_boot"] = page.locator("article.note").count()

            # usage
            page.click("#btn-connect")
            page.wait_for_timeout(300)
            page.click("#btn-check-usage")
            page.wait_for_function(
                "document.querySelector('#usage-report').textContent.includes('Last 30 days')",
                timeout=15000,
            )
            summary["usage"] = page.locator("#usage-report").inner_text()
            page.keyboard.press("Escape")
            page.wait_for_timeout(200)

            # real voice note -> signing avatar
            page.click("#btn-voice")
            page.wait_for_timeout(300)
            page.fill("#reply-text", "Sunday at noon works for me. I'll make the soup and you bring dessert.")
            page.click("#btn-reply-send")
            t0 = time.time()
            page.wait_for_function(
                "document.querySelectorAll('article.note').length === 5", timeout=240000
            )
            summary["avatar_seconds"] = round(time.time() - t0, 1)
            summary["reply_error"] = page.locator("#reply-error").inner_text()
            note = page.locator("article.note").last
            summary["note_text"] = note.inner_text()[:400]
            summary["has_video"] = note.locator("video[data-note-video]").count()
            summary["video_src_prefix"] = (note.locator("video[data-note-video]").first.get_attribute("src") or "")[:60] if summary["has_video"] else None
            trace_rows = note.locator("table.trace-table tbody tr")
            rows = []
            for i in range(trace_rows.count()):
                rows.append(trace_rows.nth(i).inner_text().replace("\n", " | ")[:300])
            summary["trace_rows"] = rows
            note.screenshot(path=str(OUT / "12-live-voice-avatar-note.png"))
            page.screenshot(path=str(OUT / "13-live-thread-with-avatar.png"), full_page=True)
            summary["console_errors"] = errors[:10]
            summary["ok"] = summary["has_video"] == 1
            # keep the thread text + generation id for later inspection
            summary["storage_thread_len"] = page.evaluate("(localStorage.getItem('handnote.thread.v1')||'').length")
            browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()
    print(json.dumps(summary, ensure_ascii=False, indent=1))
    return 0 if summary.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main())
