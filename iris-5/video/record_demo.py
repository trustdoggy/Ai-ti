#!/usr/bin/env python3
"""Record Handnote demo-video sections with Playwright (2026-12-20).

Outputs raw 1440x810 VP9 webm clips to work/iris-5/video/raw/:
  s2-demo-overview.webm    (demo mode: thread, playback, segments)
  s3-sign-note-demo.webm   (demo mode: sign-note flow, trace, under the hood)
  s7-accessibility.webm    (text size, keyboard skip link, How it works)
  live-s4-s6.webm          (live server key: usage, real voice note -> avatar,
                            feedback, real request traces)  [continuous]

Run:
  LD_LIBRARY_PATH=/workspace/tmp/syslibs/usr/lib/x86_64-linux-gnu \
  SIGN_SPEAK_API_KEY="$SIGN_SPEAK_API_KEY" python3 video/record_demo.py

Writes timeline.json with event times for cutting the live clip.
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
VIDEO = ROOT / "video"
RAW = VIDEO / "raw"
VIEW = {"width": 1440, "height": 810}


def find_node() -> str:
    for c in [
        os.environ.get("NODE_BIN"),
        shutil.which("node"),
        "/workspace/.tools/node-v22.24.0-linux-x64/bin/node",
        "/workspace/.local/node24/bin/node",
    ]:
        if c and Path(c).exists():
            return c
    raise SystemExit("node not found")


def free_port() -> int:
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


def start_server(live: bool):
    node = find_node()
    port = free_port()
    env = dict(os.environ)
    env.update({"PORT": str(port), "HOST": "127.0.0.1"})
    if not live:
        env["SIGN_SPEAK_API_KEY"] = ""
    proc = subprocess.Popen([node, "server.mjs"], cwd=str(ROOT), env=env,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    base = f"http://127.0.0.1:{port}"
    for _ in range(120):
        try:
            with urllib.request.urlopen(f"{base}/api/health", timeout=1) as r:
                if r.status == 200:
                    return proc, base
        except Exception:
            time.sleep(0.15)
    proc.terminate()
    raise RuntimeError("server did not start")


class Clock:
    def __init__(self):
        self.t0 = time.monotonic()
        self.events = []

    def now(self) -> float:
        return time.monotonic() - self.t0

    def wait_until(self, t: float):
        d = t - self.now()
        if d > 0:
            time.sleep(d)

    def mark(self, name: str):
        self.events.append({"t": round(self.now(), 2), "name": name})
        print(f"  [{self.now():6.2f}] {name}", flush=True)


def scroll_to(page, selector: str, offset: int = 86, hold: float = 0.8):
    page.evaluate(
        """([sel, off]) => {
            const el = document.querySelector(sel);
            if (!el) return;
            const y = el.getBoundingClientRect().top + window.scrollY - off;
            window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
        }""",
        [selector, offset],
    )
    time.sleep(hold)


def scroll_loc_to(page, locator, offset: int = 86, hold: float = 0.8):
    locator.evaluate(
        """(el, off) => {
            const y = el.getBoundingClientRect().top + window.scrollY - off;
            window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
        }""",
        offset,
    )
    time.sleep(hold)


def record_section(browser, base, name: str, duration: float, actions):
    """actions(clock, page) drives the page; we hold until `duration` elapses."""
    out_dir = RAW / f"_tmp_{name}"
    shutil.rmtree(out_dir, ignore_errors=True)
    out_dir.mkdir(parents=True)
    ctx = browser.new_context(viewport=VIEW, record_video_dir=str(out_dir),
                              record_video_size=VIEW)
    page = ctx.new_page()
    page.goto(base, wait_until="load")
    page.wait_for_selector('html[data-ready="true"]', timeout=15000)
    clock = Clock()
    print(f"recording {name} (target {duration:.2f}s)", flush=True)
    actions(clock, page)
    remaining = duration - clock.now()
    if remaining > 0:
        time.sleep(remaining)
    info = {"name": name, "duration": round(clock.now(), 2), "events": clock.events}
    video = page.video
    ctx.close()
    src = Path(video.path())
    dest = RAW / f"{name}.webm"
    shutil.move(str(src), str(dest))
    shutil.rmtree(out_dir, ignore_errors=True)
    info["file"] = dest.name
    print(f"  done {name}: {info['duration']}s -> {dest}", flush=True)
    return info


# ----------------------------------------------------------------------------
def actions_s2(clock: Clock, page):
    # 0-4.5 top: title, people chips
    clock.wait_until(1.2)
    scroll_to(page, "#people-list", 120, 0.9)  # show people chips
    clock.wait_until(4.5)
    # 4.5-8.5 note 1 (Grandma Rose voice note, avatar preview stage) -> play
    scroll_loc_to(page, page.locator("article.note").first, 86, 0.8)
    clock.mark("note1 visible")
    clock.wait_until(5.6)
    page.locator("article.note").first.locator('[data-action="play"]').click()
    clock.mark("play note1")
    clock.wait_until(8.4)
    page.locator("article.note").first.locator('[data-action="play"]').click()  # pause
    clock.mark("pause note1")
    # 8.5-14.5 note 2 (Mina sign note, transcript, segments)
    scroll_loc_to(page, page.locator("article.note").nth(1), 86, 0.8)
    clock.mark("note2 visible")
    clock.wait_until(10.6)
    page.locator("article.note").nth(1).locator(".seg").nth(1).click()
    clock.mark("click segment 2")
    clock.wait_until(12.2)
    page.locator("article.note").nth(1).locator(".seg").nth(2).click()
    clock.mark("click segment 3")
    clock.wait_until(14.9)
    # 14.9-20: back up to note 1 and play the avatar preview (grandma replies)
    scroll_loc_to(page, page.locator("article.note").first, 86, 0.8)
    clock.wait_until(15.8)
    page.locator("article.note").first.locator('[data-action="play"]').click()
    clock.mark("play note1 again")
    clock.wait_until(19.9)
    page.locator("article.note").first.locator('[data-action="play"]').click()
    # 20.3-: composer
    scroll_to(page, "#composer-title", 120, 0.9)
    clock.mark("composer visible")
    clock.wait_until(22.6)
    scroll_to(page, "#under-the-hood", 80, 0.9)
    clock.mark("under the hood")
    clock.wait_until(26.0)
    page.evaluate("window.scrollTo({ top: 0, behavior: 'smooth' })")
    time.sleep(0.9)
    clock.mark("top")
    page.screenshot(path=str(VIDEO / "frames" / "s2-end.png"))


def actions_s3(clock: Clock, page):
    clock.wait_until(1.4)
    page.click("#btn-sign")
    clock.mark("sign dialog open")
    clock.wait_until(2.6)
    page.select_option("#demo-clip", "sample_recipe")
    clock.mark("sample chosen")
    clock.wait_until(4.3)
    page.click("#btn-sign-send")
    clock.mark("send clicked")
    page.wait_for_function("document.querySelectorAll('article.note').length === 5", timeout=15000)
    clock.mark("note 5 added")
    time.sleep(0.7)
    scroll_loc_to(page, page.locator("article.note").last, 86, 0.9)
    clock.mark("note5 visible")
    clock.wait_until(13.0)
    page.locator("article.note").last.locator("details.trace summary").click()
    clock.mark("trace opened")
    time.sleep(0.5)
    scroll_loc_to(page, page.locator("article.note").last.locator("details.trace"), 86, 0.9)
    clock.wait_until(19.6)
    page.locator("article.note").last.locator(".trace-meta").evaluate(
        "(el) => window.scrollTo({top: el.getBoundingClientRect().top + window.scrollY - 480, behavior:'smooth'})"
    )
    time.sleep(0.8)
    clock.wait_until(21.2)
    scroll_to(page, "#under-the-hood", 80, 0.9)
    clock.mark("under the hood")
    clock.wait_until(26.2)
    scroll_loc_to(page, page.locator("article.note").last, 86, 0.9)
    clock.mark("back to note 5")
    clock.wait_until(30.0)
    scroll_loc_to(page, page.locator("article.note").last, 86, 0.9)
    page.screenshot(path=str(VIDEO / "frames" / "s3-end.png"))


def actions_s7(clock: Clock, page):
    clock.wait_until(1.3)
    page.click("#btn-text-scale")
    clock.mark("text 125")
    clock.wait_until(3.8)
    page.click("#btn-text-scale")
    clock.mark("text 150")
    clock.wait_until(6.3)
    page.click("#btn-text-scale")
    clock.mark("text 100")
    clock.wait_until(7.6)
    page.keyboard.press("Tab")
    clock.mark("tab skip link")
    clock.wait_until(9.1)
    page.click("#btn-how")
    clock.mark("how dialog")
    clock.wait_until(12.4)
    page.keyboard.press("Escape")
    clock.wait_until(13.0)
    scroll_loc_to(page, page.locator("article.note").first, 86, 0.9)
    clock.mark("note1")


def actions_live(clock: Clock, page):
    # S4: live + usage (0 - 17.4)
    clock.wait_until(1.4)
    page.click("#btn-connect")
    clock.mark("connect dialog")
    clock.wait_until(8.5)
    page.keyboard.press("Escape")
    clock.mark("close connect (badge visible)")
    clock.wait_until(11.0)
    page.click("#btn-connect")
    clock.mark("connect dialog again")
    clock.wait_until(11.9)
    page.click("#btn-check-usage")
    page.wait_for_function("document.querySelector('#usage-report').textContent.includes('Last 30 days')", timeout=15000)
    clock.mark("usage shown: " + page.locator("#usage-report").inner_text())
    page.screenshot(path=str(VIDEO / "frames" / "live-usage.png"))
    clock.wait_until(17.0)
    page.keyboard.press("Escape")
    clock.mark("close connect")
    # S5: live voice note -> signing avatar (17.4 - 40.6)
    clock.wait_until(17.7)
    page.click("#btn-voice")
    clock.mark("voice dialog")
    clock.wait_until(18.6)
    page.click("#reply-text")
    page.keyboard.type("Sunday at noon works for me. I'll make the soup and you bring dessert.", delay=28)
    clock.mark("typed")
    clock.wait_until(21.5)
    page.click("#btn-reply-send")
    clock.mark("send clicked")
    page.wait_for_function("document.querySelectorAll('article.note').length === 5", timeout=240000)
    clock.mark("note 5 added (real API)")
    time.sleep(0.5)
    scroll_loc_to(page, page.locator("article.note").last, 86, 0.9)
    clock.mark("note5 visible")
    page.screenshot(path=str(VIDEO / "frames" / "live-note.png"))
    clock.wait_until(30.5)
    # play the real avatar video
    v = page.locator("article.note").last.locator("video[data-note-video]")
    box = v.bounding_box()
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    time.sleep(0.6)
    state = page.evaluate("() => { const v=document.querySelector('article.note:last-child video'); return {paused:v.paused, t:v.currentTime, d:v.duration}; }")
    clock.mark(f"video click -> {state}")
    if state.get("paused"):
        page.evaluate("() => { const v=document.querySelector('article.note:last-child video'); v.muted=true; v.play(); }")
        clock.mark("video play via js")
    # let the clip play to the end
    dur = page.evaluate("() => document.querySelector('article.note:last-child video').duration || 4") or 4
    clock.mark(f"video duration {dur}")
    time.sleep(dur + 0.8)
    clock.mark("video finished")
    page.screenshot(path=str(VIDEO / "frames" / "live-video-end.png"))
    # open the real request trace
    page.locator("article.note").last.locator("details.trace summary").click()
    clock.mark("trace opened")
    time.sleep(0.5)
    scroll_loc_to(page, page.locator("article.note").last.locator("details.trace"), 86, 0.9)
    clock.wait_until(max(43.2, clock.now() + 1.2))   # holds over into S6 start (40.6)
    # S6: feedback + session activity
    page.locator("article.note").last.locator("details.fixbox summary").click()
    clock.mark("feedback opened")
    time.sleep(0.6)
    scroll_loc_to(page, page.locator("article.note").last.locator("details.fixbox"), 86, 0.9)
    clock.wait_until(45.0)
    form = page.locator("article.note").last.locator("form.feedback-form")
    form.locator('input[name="rating"][value="good"]').check()
    form.locator('button[type="submit"]').click()
    clock.mark("feedback submitted")
    page.wait_for_function(
        "(() => { const ns=document.querySelectorAll('article.note'); if(!ns.length) return false; const el=ns[ns.length-1].querySelector('.feedback-status'); return !!(el && el.textContent.includes('sent to Sign-Speak')); })()",
        timeout=15000,
    )
    clock.mark("feedback status: " + page.locator("article.note").last.locator(".feedback-status").inner_text())
    page.screenshot(path=str(VIDEO / "frames" / "live-feedback.png"))
    clock.wait_until(49.0)
    scroll_to(page, "#under-the-hood", 80, 0.9)
    clock.mark("under the hood (session activity)")
    clock.wait_until(54.2)
    page.screenshot(path=str(VIDEO / "frames" / "live-hood.png"))


def main():
    RAW.mkdir(parents=True, exist_ok=True)
    (VIDEO / "frames").mkdir(parents=True, exist_ok=True)
    only = set(sys.argv[1:]) or {"s2", "s3", "s7", "live"}
    timeline = {}
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        if only & {"s2", "s3", "s7"}:
            proc, base = start_server(live=False)
            try:
                if "s2" in only:
                    timeline["s2"] = record_section(browser, base, "s2-demo-overview", 32.4, actions_s2)
                if "s3" in only:
                    timeline["s3"] = record_section(browser, base, "s3-sign-note-demo", 33.5, actions_s3)
                if "s7" in only:
                    timeline["s7"] = record_section(browser, base, "s7-accessibility", 15.8, actions_s7)
            finally:
                proc.terminate()
        if "live" in only:
            proc, base = start_server(live=True)
            try:
                timeline["live"] = record_section(browser, base, "live-s4-s6", 54.2, actions_live)
            finally:
                proc.terminate()
        browser.close()
    tp = VIDEO / "timeline.json"
    old = {}
    if tp.exists():
        try:
            old = json.loads(tp.read_text())
        except Exception:
            old = {}
    old.update(timeline)
    tp.write_text(json.dumps(old, ensure_ascii=False, indent=1))
    print("timeline saved", tp)


if __name__ == "__main__":
    main()
