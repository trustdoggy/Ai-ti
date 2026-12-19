#!/usr/bin/env python3
"""Handnote end-to-end check of LIVE mode with a mocked Sign-Speak API.

The real page talks to https://api.sign-speak.com/v1; Playwright intercepts
those requests and answers with spec-shaped responses (OpenAPI 3.2, read
2026-12-19). This exercises the real browser code path: Connect dialog →
GET /v1/models, sign flow → POST /v1/files → GET /v1/files/{id} →
POST /v1/sign/translations → GET /v1/sign/translations/{id} → POST /v1/audio/speech,
voice flow → POST /v1/sign/generations → GET …/{id}, feedback → POST /v1/feedback,
usage → GET /v1/usage, reload → refresh of an expired generation link.

No real API call is made and no real key is used (the key below is fake).

Run:
  LD_LIBRARY_PATH=/workspace/tmp/syslibs/usr/lib/x86_64-linux-gnu python3 tools/e2e_live_stub.py
"""
import json
import os
import sys
import urllib.parse
from datetime import datetime
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from e2e import SHOTS, Report, find_node, free_port, start_server, watch_console  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
FAKE_KEY = "s8k_pk_testkey_123"
FAKE_MP4 = b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom"

TRANSLATION_DONE = {
    "id": "slrtx_live_1",
    "object": "sign.translation",
    "status": "completed",
    "model": "iris.5.glance",
    "text": "Thank you for the package, Grandma. I will call you tonight.",
    "confidence": 0.74,
    "segments": [
        {"id": "seg_live_1", "start": 0, "end": 3.1, "text": "Thank you for the package, Grandma."},
        {"id": "seg_live_2", "start": 6.4, "end": 9.4, "text": "I will call you tonight."},
    ],
    "caption_file": {
        "file_id": "file_srt_live",
        "url": "https://cdn.handnote.test/slrtx_live_1.srt",
        "expires_at": 1893456000,
        "mime_type": "application/x-subrip",
    },
    "usage": {"input_seconds": 9.4},
}

GENERATION_DONE = {
    "id": "slggen_live_1",
    "object": "sign.generation",
    "status": "completed",
    "model": "slg.3.md",
    "avatar": "v2-subject-2",
    "size": "720p",
    "background": "solid",
    "background_color": "#F6EEE2",
    "output": {
        "file_id": "file_out_live",
        "url": "https://cdn.handnote.test/slggen_live_1.mp4",
        "expires_at": 1893456000,
        "mime_type": "video/mp4",
        "duration_sec": 6.2,
    },
    "segments": [
        {"id": "seg_gen_1", "start": 0, "end": 2.3, "text": "Saturday works for me."},
        {"id": "seg_gen_2", "start": 2.3, "end": 6.2, "text": "Can we move lunch to Saturday?"},
    ],
    "usage": {"input_seconds": 6.2},
}

USAGE_REPORT = {
    "object": "usage_report",
    "quota": {"period": "rolling_30d", "input_seconds": {"limit_seconds": 36000, "used_seconds": 95}},
    "data": [
        {"modality": "slr", "line": "slr", "input_seconds": 20, "credits": 0.1, "requests": 2},
        {"modality": "slg", "line": "slg", "input_seconds": 15, "credits": 0.4, "requests": 1},
        {"modality": "tts", "line": "tts", "input_seconds": 0, "credits": 0.0, "requests": 1},
    ],
}


class MockApi:
    def __init__(self):
        self.log = []
        self.n = 0
        self.polls = {"file": 0, "translation": 0, "generation": 0}
        self.upload_order = None

    def handle(self, route, request):
        url = urllib.parse.urlparse(request.url)
        method = request.method
        path = url.path
        rec = {
            "method": method,
            "path": path,
            "query": url.query,
            "auth": request.headers.get("authorization"),
            "idempotency": request.headers.get("idempotency-key"),
            "content_type": request.headers.get("content-type"),
        }
        cors = {
            "access-control-allow-origin": "*",
            "access-control-allow-headers": "*",
            "access-control-allow-methods": "GET, POST, PATCH, DELETE, OPTIONS",
            "access-control-expose-headers": "request-id, location, retry-after, idempotent-replayed, x-ratelimit-limit-requests",
        }
        if method == "OPTIONS":
            self.log.append(rec)
            return route.fulfill(status=204, headers={**cors, "access-control-max-age": "600"}, body="")

        self.n += 1
        rid = f"req_live_{self.n:03d}"
        rec["request_id"] = rid
        headers = {**cors, "request-id": rid}

        body = None
        raw = request.post_data_buffer
        if request.post_data:
            try:
                body = json.loads(request.post_data)
            except Exception:
                body = None
        rec["json"] = body
        self.log.append(rec)

        def send(status, payload, extra=None):
            h = {**headers, "content-type": "application/json", **(extra or {})}
            return route.fulfill(status=status, headers=h, body=json.dumps(payload))

        if path == "/v1/models" and method == "GET":
            return send(200, {"data": [
                {"id": "iris.5.glance", "object": "model", "modality": "slr", "status": "active"},
                {"id": "slg.3.md", "object": "model", "modality": "slg", "status": "active"},
                {"id": "asr.1", "object": "model", "modality": "asr", "status": "active"},
                {"id": "tts.1", "object": "model", "modality": "tts", "status": "active"},
            ]})

        if path == "/v1/files" and method == "POST":
            if raw is not None:
                self.upload_order = {
                    "purpose_index": raw.find(b'name="purpose"'),
                    "file_index": raw.find(b'name="file"'),
                    "has_input": b"input" in raw,
                }
            return send(201, {"id": "file_live_1", "object": "file", "bytes": len(raw or b""), "status": "processing", "purpose": "input", "created_at": 1766000000})

        if path == "/v1/files/file_live_1" and method == "GET":
            self.polls["file"] += 1
            if self.polls["file"] == 1:
                return send(200, {"id": "file_live_1", "object": "file", "status": "processing", "bytes": 20, "purpose": "input", "created_at": 1766000000})
            return send(200, {"id": "file_live_1", "object": "file", "status": "ready", "bytes": 20, "mime_type": "video/webm", "duration_sec": 9.4, "purpose": "input", "created_at": 1766000000})

        if path == "/v1/sign/translations" and method == "POST":
            return send(202, {"id": "slrtx_live_1", "object": "sign.translation", "status": "queued", "model": (body or {}).get("model")}, {"location": "/v1/sign/translations/slrtx_live_1"})

        if path == "/v1/sign/translations/slrtx_live_1" and method == "GET":
            self.polls["translation"] += 1
            if self.polls["translation"] == 1:
                return send(200, {"id": "slrtx_live_1", "object": "sign.translation", "status": "in_progress", "model": "iris.5.glance"})
            return send(200, TRANSLATION_DONE)

        if path == "/v1/audio/speech" and method == "POST":
            return route.fulfill(status=200, headers={**headers, "content-type": "audio/mpeg"}, body=b"ID3\x04\x00\x00\x00\x00\x00\x00handnote-fake-mp3")

        if path == "/v1/sign/generations" and method == "POST":
            return send(202, {"id": "slggen_live_1", "object": "sign.generation", "status": "queued", "model": "slg.3.md"})

        if path == "/v1/sign/generations/slggen_live_1" and method == "GET":
            self.polls["generation"] += 1
            if self.polls["generation"] == 1:
                return send(200, {"id": "slggen_live_1", "object": "sign.generation", "status": "in_progress", "model": "slg.3.md"})
            return send(200, GENERATION_DONE)

        if path == "/v1/feedback" and method == "POST":
            return send(201, {"id": "fb_live_1", "object": "feedback", "segment_id": (body or {}).get("segment_id"), "created_at": 1766000000})

        if path == "/v1/usage" and method == "GET":
            return send(200, USAGE_REPORT)

        return send(404, {"error": {"type": "invalid_request_error", "code": "not_found", "message": "No such resource"}, "request_id": rid})


def main() -> int:
    node = find_node()
    port = free_port()
    proc, base = start_server(node, port)
    report = Report("Handnote LIVE-mode QA with mocked Sign-Speak API (Playwright)")
    api = MockApi()

    def router(route, request):
        url = request.url
        if "api.sign-speak.com" in url:
            return api.handle(route, request)
        if "cdn.handnote.test" in url:
            return route.fulfill(status=200, headers={"content-type": "video/mp4", "access-control-allow-origin": "*"}, body=FAKE_MP4)
        return route.continue_()

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            ctx = browser.new_context(viewport={"width": 1280, "height": 900}, accept_downloads=True)
            page = ctx.new_page()
            watch_console(page, report)
            page.route("**/*", router)
            page.goto(f"{base}/?fast=1")
            page.wait_for_selector('html[data-ready="true"]', timeout=10000)
            report.check("start: demo mode before connecting", page.locator("#mode-badge").inner_text() == "Demo mode · simulated")

            # ---- connect with a (fake) publishable key --------------------------------
            page.click("#btn-connect")
            page.wait_for_timeout(200)
            page.check("#mode-live")
            page.fill("#api-key", FAKE_KEY)
            page.click("#btn-connect-save")
            page.wait_for_function("document.querySelector('#connect-status').textContent.includes('Connected')", timeout=8000)
            status = page.locator("#connect-status").inner_text()
            report.check("connect: key test succeeds via GET /v1/models", "Connected ✓" in status and "4 models" in status, status)
            report.check("connect: badge switches to live", page.locator("#mode-badge").inner_text() == "Live · Sign-Speak", page.locator("#mode-badge").inner_text())
            models_calls = [c for c in api.log if c["path"] == "/v1/models" and c["method"] == "GET"]
            report.check("connect: browser called api.sign-speak.com with the bearer key", models_calls and models_calls[-1]["auth"] == f"Bearer {FAKE_KEY}", models_calls[-1]["auth"] if models_calls else None)

            page.click("#btn-check-usage")
            page.wait_for_function("document.querySelector('#usage-report').textContent.includes('Last 30 days')", timeout=5000)
            usage_text = page.locator("#usage-report").inner_text()
            report.check("usage: GET /v1/usage rendered", "0.50 credits" in usage_text and "quota used 95 s" in usage_text, usage_text)
            report.check("usage: query asks for a 30-day window by modality", any(c["path"] == "/v1/usage" and "group_by=modality" in c["query"] for c in api.log))
            page.click('[data-close="dlg-connect"]')
            page.wait_for_timeout(150)

            # ---- live sign flow ----------------------------------------------------------
            page.click("#btn-sign")
            page.wait_for_timeout(300)
            report.check("sign dialog: demo notice hidden in live mode", not page.locator("#sign-demo-note").is_visible())
            page.set_input_files("#sign-file", files=[{"name": "mini-sign.webm", "mimeType": "video/webm", "buffer": b"\x1a\x45\xdf\xa3handnote-test-clip"}])
            page.wait_for_function("document.querySelector('#sign-source-note').textContent.includes('mini-sign.webm')", timeout=3000)
            page.screenshot(path=str(SHOTS / "11-live-sign-dialog.png"))
            page.click("#btn-sign-send")
            page.wait_for_function("document.querySelectorAll('article.note').length === 5", timeout=40000)
            page.wait_for_timeout(300)

            upload = [c for c in api.log if c["path"] == "/v1/sign/translations" and c["method"] == "POST"]
            report.check("sign: POST /v1/sign/translations body", upload and upload[0]["json"] == {"model": "iris.5.glance", "input": {"file_id": "file_live_1"}, "response_format": "srt"}, upload[0]["json"] if upload else None)
            report.check("sign: Idempotency-Key sent on the create call", upload and bool(upload[0]["idempotency"]), upload[0]["idempotency"] if upload else None)
            report.check("sign: multipart put purpose before file", api.upload_order and 0 <= api.upload_order["purpose_index"] < api.upload_order["file_index"], api.upload_order)
            report.check("sign: upload ran in live mode (no demo file)", not any(c["path"] == "/v1/files" and c["method"] == "POST" and c.get("json") for c in api.log) and page.locator("article.note").count() == 5)

            note = page.locator("article.note").last
            report.check("sign: transcript came from the completed translation", note.locator(".seg-text").all_inner_texts() == ["Thank you for the package, Grandma.", "I will call you tonight."], note.locator(".seg-text").all_inner_texts())
            report.check("sign: chip shows IRIS 5 model", note.locator(".chip").inner_text() == "SIGN → TEXT · IRIS 5 · iris.5.glance", note.locator(".chip").inner_text())
            trace_text = note.locator("table.trace-table").text_content() or ""
            report.check("sign: real request ids appear in the trace", "req_live_" in trace_text, trace_text[:200])
            meta = note.locator(".trace-meta").text_content() or ""
            report.check("sign: trace is not labelled simulated", "Simulated" not in meta and "Estimated cost" in meta, meta)
            report.check("sign: TTS ran (POST /v1/audio/speech)", any(c["path"] == "/v1/audio/speech" for c in api.log))
            report.check("sign: recorded clip is shown as video", note.locator("video").count() == 1)
            report.check("sign: trace has all five steps", note.locator("table.trace-table tbody tr").count() == 5, note.locator("table.trace-table tbody tr").count())
            report.check("sign: activity table lists the live calls", page.locator("#activity-body tr").count() >= 4, page.locator("#activity-body tr").count())

            # ---- live voice note (typed) → signing avatar video -----------------------------
            page.click("#btn-voice")
            page.wait_for_timeout(200)
            page.fill("#reply-text", "Saturday works for me. Can we move lunch to Saturday?")
            page.click("#btn-reply-send")
            page.wait_for_function("document.querySelectorAll('article.note').length === 6", timeout=40000)
            page.wait_for_timeout(300)
            gen_posts = [c for c in api.log if c["path"] == "/v1/sign/generations" and c["method"] == "POST"]
            report.check("voice: POST /v1/sign/generations body", gen_posts and gen_posts[0]["json"] == {
                "model": "slg.3.md",
                "input": {"text": "Saturday works for me. Can we move lunch to Saturday?"},
                "avatar": "v2-subject-2",
                "size": "720p",
                "background": "solid",
                "background_color": "#F6EEE2",
            }, gen_posts[0]["json"] if gen_posts else None)

            vnote = page.locator("article.note").last
            report.check("voice: avatar video element uses the returned URL", vnote.locator("video[data-note-video]").count() == 1 and "slggen_live_1.mp4" in (vnote.locator("video").get_attribute("src") or ""), vnote.locator("video").get_attribute("src"))
            report.check("voice: caption track attached", vnote.locator("video track").count() == 1)
            report.check("voice: segments come from the generation", vnote.locator(".seg-text").all_inner_texts() == ["Saturday works for me.", "Can we move lunch to Saturday?"], vnote.locator(".seg-text").all_inner_texts())
            report.check("voice: trace has generate + render with request ids", vnote.locator("table.trace-table tbody tr").count() == 2 and "req_live_" in (vnote.locator("table.trace-table").text_content() or ""))

            # ---- live feedback ---------------------------------------------------------------
            vnote.locator(".fixbox summary").click()
            form = vnote.locator("form.feedback-form")
            form.locator('select[name="segment"]').select_option("seg_gen_2")
            form.locator('input[name="rating"][value="bad"]').check()
            form.locator('input[name="correction"]').fill("Can we do Saturday?")
            form.locator('button[type="submit"]').click()
            fstatus = ""
            for _ in range(50):
                fstatus = form.locator(".feedback-status").inner_text()
                if "sent to Sign-Speak" in fstatus:
                    break
                page.wait_for_timeout(100)
            report.check("feedback: POST /v1/feedback acknowledged", "fb_live_1" in fstatus, fstatus)
            fb_posts = [c for c in api.log if c["path"] == "/v1/feedback"]
            report.check("feedback: body carries segment, rating, correction", fb_posts and fb_posts[0]["json"] == {"segment_id": "seg_gen_2", "rating": "bad", "correction": "Can we do Saturday?"}, fb_posts[0]["json"] if fb_posts else None)

            page.screenshot(path=str(SHOTS / "09-live-stub-thread.png"), full_page=True)

            # ---- reload: notes persist, short-lived video link is refreshed on demand ------------
            page.reload()
            page.wait_for_selector('html[data-ready="true"]', timeout=10000)
            report.check("reload: live mode and six notes restored", page.locator("#mode-badge").inner_text() == "Live · Sign-Speak" and page.locator("article.note").count() == 6, page.locator("#mode-badge").inner_text())
            restored = page.locator("article.note").last
            report.check("reload: expired video link offers Refresh", restored.locator('[data-action="refresh"]').count() == 1 and restored.locator("video[data-note-video]").count() == 0)
            gens_before = len([c for c in api.log if c["path"] == "/v1/sign/generations/slggen_live_1"])
            restored.locator('[data-action="refresh"]').first.click()
            page.wait_for_function("(() => { const n = document.querySelectorAll('article.note'); return n.length > 0 && n[n.length - 1].querySelector('video[data-note-video]') !== null; })()", timeout=8000)
            report.check("reload: refresh fetches GET /v1/sign/generations/{id} again", len([c for c in api.log if c["path"] == "/v1/sign/generations/slggen_live_1"]) > gens_before)
            report.check("reload: refreshed video appears", page.locator("article.note").last.locator("video[data-note-video]").count() == 1)

            # ---- the recorded sign clip is not persisted (privacy) ---------------------------------
            sign_restored = page.locator("article.note").nth(4)
            report.check("reload: sign note has no clip video after reload", sign_restored.locator("video").count() == 0)
            report.check("reload: sign note explains the clip is not kept", "not kept after you close this tab" in sign_restored.inner_text(), sign_restored.locator(".media").inner_text()[:120])
            report.check("reload: sign note still shows its transcript", sign_restored.locator(".seg").count() == 2, sign_restored.locator(".seg").count())

            # ---- API calls summary -------------------------------------------------------------------
            hosts_ok = all(c["path"].startswith("/v1/") for c in api.log if c["method"] != "OPTIONS")
            report.check("api: every mocked request was a /v1 endpoint", hosts_ok)
            report.check("console: no page errors", len([c for c in report.console if c.startswith("PAGEERROR")]) == 0, report.console[:5])
            browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()

    payload = report.save(ROOT / "qa_report_live.json")
    print(f"\n{payload['passed']}/{payload['total']} live-stub checks passed → qa_report_live.json")
    return 0 if payload["passed"] == payload["total"] else 1


if __name__ == "__main__":
    sys.exit(main())
