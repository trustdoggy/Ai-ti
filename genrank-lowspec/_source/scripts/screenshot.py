#!/usr/bin/env python3
"""로컬 서버(http://127.0.0.1:8765)의 화면을 Playwright 로 캡처한다."""
from __future__ import annotations

import functools
import http.server
import os
import sys
import threading
from pathlib import Path

_extra_libs = [
    "/workspace/tools/root/usr/lib/x86_64-linux-gnu",
    "/workspace/tmp/syslibs/usr/lib/x86_64-linux-gnu",
]
_existing = [d for d in _extra_libs if os.path.isdir(d)]
if _existing:
    os.environ["LD_LIBRARY_PATH"] = ":".join(_existing + ([os.environ["LD_LIBRARY_PATH"]] if os.environ.get("LD_LIBRARY_PATH") else []))

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "screenshots"
OUT.mkdir(exist_ok=True)
BASE = "http://127.0.0.1:8765"


class _Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def start_server():
    handler = functools.partial(_Quiet, directory=str(ROOT / "site"))
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 8765), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def shot(page, name: str, full: bool = False):
    p = OUT / name
    page.screenshot(path=str(p), full_page=full)
    print("saved", p.name)


def main():
    start_server()
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        # desktop
        ctx = browser.new_context(viewport={"width": 1440, "height": 960}, device_scale_factor=1, locale="ko-KR")
        page = ctx.new_page()
        errors = []
        page.on("console", lambda m: errors.append(f"console:{m.type}:{m.text}") if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(f"pageerror:{e}"))

        page.goto(BASE + "/", wait_until="networkidle")
        page.wait_for_timeout(600)
        shot(page, "01-home-desktop-viewport.png")
        shot(page, "02-home-desktop-full.png", full=True)

        # 상호작용: 4GB 클릭
        page.click('[data-ram="4"]')
        page.wait_for_timeout(300)
        shot(page, "03-home-desktop-4gb.png")
        # 조건: 한국어만
        page.click('[data-toggle="ko"]')
        page.wait_for_timeout(300)
        shot(page, "04-home-desktop-4gb-ko.png")
        print("summary:", page.inner_text("#sum-big"), "|", page.inner_text("#shown-count"))
        # 빈 결과 만들기: 검색어 zzzz
        page.fill("#q", "zzzz")
        page.wait_for_timeout(300)
        print("empty visible:", page.is_visible("#verdict-empty"), "|", page.inner_text("#sum-big"))
        shot(page, "05-home-desktop-empty.png")
        if page.is_visible("#verdict-empty"):
            page.click('[data-suggest="clearq"]')
            page.wait_for_timeout(200)

        # question page
        page.goto(BASE + "/q/gaming-pc-best-general-5/", wait_until="networkidle")
        shot(page, "06-question-desktop.png", full=True)
        page.goto(BASE + "/q/gaming-pc-best-general-2/", wait_until="networkidle")
        shot(page, "07-question-other-desktop.png")

        # game page
        page.goto(BASE + "/g/stardew-valley-2/", wait_until="networkidle")
        shot(page, "08-game-stardew-desktop.png", full=True)
        page.goto(BASE + "/g/hollow-knight-2/", wait_until="networkidle")
        shot(page, "09-game-hollowknight-desktop.png", full=True)
        page.goto(BASE + "/g/발라트로/", wait_until="networkidle")
        shot(page, "10-game-balatro-desktop.png", full=True)
        page.goto(BASE + "/g/리그-오브-레전드/", wait_until="networkidle")
        shot(page, "11-game-lol-desktop.png")

        # category / spec / about
        page.goto(BASE + "/c/content-gaming-pc/", wait_until="networkidle")
        shot(page, "12-category-desktop.png", full=True)
        page.goto(BASE + "/spec/4gb/", wait_until="networkidle")
        shot(page, "13-spec-4gb-desktop.png")
        page.goto(BASE + "/about/", wait_until="networkidle")
        shot(page, "14-about-desktop.png", full=True)
        ctx.close()

        # mobile
        mctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True, locale="ko-KR")
        mp = mctx.new_page()
        mp.on("pageerror", lambda e: errors.append(f"mobile pageerror:{e}"))
        mp.goto(BASE + "/", wait_until="networkidle")
        mp.wait_for_timeout(500)
        shot(mp, "20-home-mobile-viewport.png")
        shot(mp, "21-home-mobile-full.png", full=True)
        mp.click('[data-ram="4"]')
        mp.wait_for_timeout(300)
        shot(mp, "22-home-mobile-4gb.png")
        # 가로 넘침 확인
        overflow = mp.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        print("mobile horizontal overflow px:", overflow)
        mp.goto(BASE + "/g/stardew-valley-2/", wait_until="networkidle")
        shot(mp, "23-game-mobile-full.png", full=True)
        ov2 = mp.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        print("game mobile overflow px:", ov2)
        mp.goto(BASE + "/q/gaming-pc-best-general-5/", wait_until="networkidle")
        shot(mp, "24-question-mobile-full.png", full=True)
        mp.goto(BASE + "/c/content-gaming-pc/", wait_until="networkidle")
        shot(mp, "25-category-mobile.png")
        mctx.close()
        browser.close()
        print("errors:", errors[:10])


if __name__ == "__main__":
    main()
