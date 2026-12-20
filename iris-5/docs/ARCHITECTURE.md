# Handnote — architecture

*Updated 2026-12-20. Companion documents: [README](../README.md) (overview),
[API_INTEGRATION](API_INTEGRATION.md) (every request and response),
[ACCESSIBILITY](ACCESSIBILITY.md), [검증노트](검증노트.md) (rule verification), and the
public API contract [`sign-speak-openapi.json`](sign-speak-openapi.json).*

Handnote is a **static, zero-build, zero-dependency** web app. One HTML page, plain ES
modules, and an optional 250-line Node server that adds a key-hiding proxy for the
Sign-Speak API. There is no framework, no bundler, no database and no analytics.

---

## 1. Components

```
┌──────────────────────────────────────────── browser (static files) ───────────────────────────────────────────┐
│                                                                                                               │
│  index.html  ── header (mode badge, A+, How it works, Connect) · thread · composer · Under the hood · 4 <dialog>│
│      │                                                                                                         │
│      ▼                                                                                                         │
│  js/main.js ──▶ js/app.js   state · rendering · flows · dialogs · trace · activity · text size                 │
│                   │                                                                                            │
│                   ├──▶ js/api.js      SignSpeakClient (REST, poll/back-off, Idempotency-Key, error mapping)     │
│                   │                   LiveBackend (sign note, voice note, avatar, feedback, usage)            │
│                   ├──▶ js/demo.js     DemoBackend + sample clips, voice samples, 4-note demo thread            │
│                   ├──▶ js/captions.js clock/SRT/WebVTT, segment normalisation, estimateSegments                 │
│                   ├──▶ js/cost.js     Sign-Speak list rates → credits / USD estimates                           │
│                   ├──▶ js/store.js    settings · API key · thread persistence (localStorage/sessionStorage)     │
│                   ├──▶ js/config.js   models, avatars, voices, links, defaults                                 │
│                   └──▶ js/icons.js    inline SVG icons and demo illustrations                                  │
│                                                                                                               │
└───────────────────────────────────────────────────────────┬───────────────────────────────────────────────────┘
                                                            │ fetch (same origin /api/*  or  https://api.sign-speak.com/v1 * )
                                                            ▼
┌──────────── server.mjs (Node 18+, optional) ────────────┐      ┌──────────── Sign-Speak API ────────────┐
│  static files + /api/health · /api/config               │─────▶│  POST /v1/files            (purpose=input)
│  /api/sign-speak/*  → proxy to api.sign-speak.com/v1/*  │      │  GET  /v1/files/{id}                │
│  adds Authorization: Bearer $SIGN_SPEAK_API_KEY         │      │  POST /v1/sign/translations         │
│  forwards Idempotency-Key, multipart, request-id,       │      │  GET  /v1/sign/translations/{id}    │
│  retry-after and status codes unchanged                 │      │  POST /v1/audio/speech   (tts.1)    │
│                                                         │      │  POST /v1/audio/transcriptions (asr)│
│  The key never reaches the browser in this mode.        │      │  POST /v1/sign/generations (slg.3)  │
└─────────────────────────────────────────────────────────┘      │  GET  /v1/sign/generations/{id}     │
                                                                 │  POST /v1/feedback · GET /v1/usage  │
                                                                 │  GET  /v1/models · GET /v1/avatars  │
                                                                 └──────────────────────────────────────┘
```

* `https://api.sign-speak.com/v1` directly when the visitor pastes a key in **Connect
  Sign-Speak** (the API answers CORS from any origin; auth is the bearer key, not a cookie).
* `POST */api/sign-speak/*` when `server.mjs` runs with `SIGN_SPEAK_API_KEY` (recommended
  for a secret key). On GitHub Pages there is no server: the page stays in Demo mode
  unless the visitor supplies their own key.

## 2. Back-end selection (one switch, three states)

| `backendKind` | When | Badge | Behaviour |
| --- | --- | --- | --- |
| `demo` | default, or after “Use demo mode” / “Forget key” | `Demo mode · simulated` | `DemoBackend`: bundled sample notes, fixed simulated timings, every trace row marked simulated. No network request. |
| `live-server` | `server.mjs` started with `SIGN_SPEAK_API_KEY` | `Live · Sign-Speak (server key)` | `LiveBackend` over `SignSpeakClient({proxy:true})`. The key stays in the server environment. |
| `live-browser` | key pasted in the Connect dialog | `Live · Sign-Speak` | `LiveBackend` over `SignSpeakClient({apiKey})`; key kept in `localStorage` (remembered) or `sessionStorage`. |

`boot()` reads `/api/config` (skipped on `*.github.io`) and, when a server key exists and
the visitor has no stored settings, starts in live mode. `buildBackend()` rebuilds the
selected backend after every settings change.

## 3. A note is the unit of data

```js
{
  id, authorId: 'mina' | 'rose', kind: 'sign' | 'voice', demo: boolean,
  createdAt, text, segments: [{ id, start, end, text }], durationSec,
  model: 'iris.5.glance' | 'slg.3.md', avatar?, confidence?,
  translationId? | generationId?,      // lets live mode refresh short-lived media URLs
  clipUrl? | videoUrl?, audioUrl?, expiresAt?,
  srt, usage: { slrSeconds?, ttsSeconds?, asrSeconds?, slgSeconds? },
  trace: [{ label, method, endpoint, detail, status, ms, requestId, simulated }],
  feedback: { [segmentId]: { rating, correction } }
}
```

* **The trace lives on the note.** Every card has a *How this was made* `<details>` table
  listing the exact requests that produced it: method, endpoint, status, duration,
  request id — real in live mode, labelled *simulated* in demo mode.
* **Under the hood** aggregates the session: an activity table of every call
  (`state.activity`, capped at 200) and cost cards computed from the published list
  rates (`js/cost.js`), plus the account's own 30-day usage when `GET /v1/usage` works.
* **Persistence.** `localStorage`: `handnote.settings.v1`, `handnote.key.v1`,
  `handnote.thread.v1`. `sessionStorage`: `handnote.key.session.v1` (key when not
  remembered). Blob URLs and expired presigned URLs are stripped before saving
  (`serializeNoteForStorage`); live avatar videos are refreshed by generation id.

## 4. Sign note — sequence (live)

```
User            app.js                 SignSpeakClient            api.sign-speak.com
 │  Send as sign note                   │                            │
 ├──────────────▶│ runSignFlow()        │                            │
 │               ├─ POST /files (multipart: purpose=input, file) ─▶│ 201 {id: file_…, status: processing}
 │               ├─ GET /files/{id}  (poll 1.2 s, ×1.4 back-off, cap 4 s) ─▶ ready, duration_sec
 │               ├─ POST /sign/translations  {model: iris.5.glance, input:{file_id}, response_format: srt}
 │               │        Idempotency-Key: <uuid> ─────────────────────────────▶ 202 {id: slrtx_…}
 │               ├─ GET /sign/translations/{id}  (poll) ──────────────────────▶ completed
 │               │        text · segments[{id,start,end,text}] · confidence · caption_file · usage
 │               ├─ POST /audio/speech {model: tts.1, input: text, voice} ─────▶ 200 audio/mpeg (Blob)
 │               ├─ note = {segments, srt, trace[5], usage{slrSeconds, ttsSeconds}} → addNote()
 │               ▼
 │        thread card: <video> + <track kind=captions> (WebVTT from segments) · timed segment buttons
 │                     Download .srt · Listen (voice) (blob URL) · How this was made (5 trace rows)
```

`LiveBackend.signNote()` narrates each step through `onStep` so the dialog shows live
progress (`upload → verify → translate → result → speak`) and `aria-live` announces it.
A TTS failure does not lose the transcript: the note is still saved and the error is
recorded on the note (`ttsError`).

## 5. Voice note — sequence (live)

```
User            app.js                     LiveBackend / SignSpeakClient         api.sign-speak.com
 │  (record voice → #voice-record-row)       │
 ├────────────▶│ transcribeVoice()            │
 │             ├─ POST /files → GET /files/{id} → POST /audio/transcriptions (asr.1) → poll
 │             │        → text + timed segments → pre-fills the textarea (editable)
 │             ├─ makeAvatarVideo({text | segments, avatar, model: slg.3.md, 720p, solid #F6EEE2})
 │             │        POST /sign/generations (Idempotency-Key) → 202 slggen_… → poll
 │             │        → output{url, duration_sec, expires_at}, segments, usage
 │             ├─ note = {videoUrl, generationId, expiresAt, segments, trace[2], usage{asrSeconds, slgSeconds}}
 │             ▼
 │        thread card: <video data-note-video> + WebVTT captions · segment list · Download .srt
 │                     Refresh signing video (GET /sign/generations/{id}) when the URL has expired
```

A typed reply skips ASR and sends `input.text`; the returned `segments` become the
captions. When ASR produced timed segments, they are sent as `input.segments` so the
avatar signs with the same timing.

## 6. API client (`js/api.js`)

* **Auth / proxy.** One class, two transports: direct (`X-API-Key`/`Bearer` to
  `API_BASE`) or same-origin proxy (`/api/sign-speak`, the server adds the header).
* **Idempotency.** Every create request carries a fresh `Idempotency-Key` (crypto UUID
  when available). A replayed response (`Idempotent-Replayed: true`) is accepted as-is.
* **Polling.** `_poll()` backs off 1.2 s → ×1.4 → cap 4 s with a deadline; terminal
  states `completed | failed | canceled`; `onUpdate` feeds the step UI.
* **Errors.** `ApiError {status, code, message, requestId}` mapped from the documented
  error envelope `{"error":{type,code,message,param},request_id}`; the UI prints the
  HTTP status, code and request id, and suggests the fix (`describeApiError`).
  `429` honours `Retry-After`; `402 insufficient_credits` tells the user credits ran out;
  `403 wrong_key_type` tells a publishable key that `/usage` needs a secret key.
* **Short-lived URLs.** Media URLs expire; notes keep ids and refresh them
  (`refreshGeneration`, `refreshMedia`).
* **Every call is recorded** through an `onCall` hook → `state.activity` and the note trace.

## 7. Demo backend (`js/demo.js`)

`DemoBackend` implements the same interface as `LiveBackend` (sign note, avatar video,
speech, feedback, usage) with bundled data and realistic simulated timings
(`DEMO_DELAYS`, shortened by `?fast=1` for tests). It returns `simulated: true` on every
result, and the UI labels it in the header badge, on each note card (“DEMO · avatar
preview”, “DEMO CLIP · simulated”), in the trace meta (“Simulated demo note — no request
was sent”) and in the Under-the-hood description. **Demo mode makes no network request.**

## 8. Security, privacy and cost boundaries

| Concern | Design |
| --- | --- |
| API key | Server mode: only in `server.mjs`'s environment. Browser mode: `localStorage`/`sessionStorage`, sent only to `api.sign-speak.com`; never rendered, logged or written to the trace. |
| Recorded clips | Kept only as in-memory blob URLs for the tab; not saved to storage; gone when the tab closes. Uploaded to Sign-Speak only in live mode. |
| Uploaded data | Only what the user sends: clip/voice to Sign-Speak (kept 30 days on their side). No own server, no analytics, no cookies. |
| Credentials in the repo | None. `.env` is git-ignored; `.env.example` documents the variable names. |
| Spend | Estimates from published list rates only (`js/cost.js`); the account's real 30-day usage comes from `GET /v1/usage` (secret key). Nothing is ever auto-charged by Handnote. |
| Content | No third-party fonts, scripts, images or music; icons are inline SVG; demo illustrations are drawn in `js/icons.js`. |

## 9. Verification layers

| Layer | Tool | What it proves |
| --- | --- | --- |
| Unit (64) | `node --test test/*.test.js` | cost model, captions/SRT/VTT, storage/key handling, demo backend, API client with mocked responses (auth, idempotency, `purpose` before `file`, polling/back-off, error mapping, proxy mode, usage aggregation), proxy server against a mock upstream. |
| Demo E2E (50) | `python3 tools/e2e.py` (Playwright/Chromium) | boot, playback, segment jump, copy, SRT download, feedback, trace, sign flow, reply flow, text size, connect validation, how-it-works, persistence, reset, keyboard, mobile 390 px, zero console errors. |
| Live E2E vs spec-shaped mock (35) | `python3 tools/e2e_live_stub.py` | the real browser code path in live mode: connect (`GET /v1/models`), usage, sign flow (upload → poll → IRIS 5 → TTS) with request ids, voice flow (`POST /v1/sign/generations` body + captions), feedback, reload + link refresh. |
| Accessibility (64) | `python3 tools/a11y_audit.py` | lang, headings, names, labels, ARIA refs, duplicate ids, target size, WCAG AA contrast, modal focus, Escape, reduced motion. |
| **Live run (2026-12-20)** | real Sign-Speak API with the hackathon credit | `GET /v1/models` 200, `GET /v1/usage` 200, `POST /v1/sign/generations` (slg.3.md, v2-subject-2) 202 → completed in ~6 s → playable 720p MP4, `POST /v1/feedback` 201. See screenshots 14–18 and the demo video. |

Reports: [`qa_report.json`](../qa_report.json), [`qa_report_live.json`](../qa_report_live.json),
[`a11y_report.json`](../a11y_report.json). The demo video was recorded with Playwright
(`video/record_demo.py`) against the real page and the real API; its recording and
assembly scripts and section captions live in [`video/`](../video/), and the rendered
video is on YouTube (<https://youtu.be/n7nHc222Rq8>).
