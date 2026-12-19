# Handnote × Sign-Speak API — integration reference

Source of truth: <https://docs.sign-speak.com> and the OpenAPI 3.2 contract saved at
[`docs/sign-speak-openapi.json`](sign-speak-openapi.json) (downloaded 2026-12-19).
Base URL: `https://api.sign-speak.com/v1`. Every request in the app goes through
[`js/api.js`](../js/api.js) (`SignSpeakClient` + `LiveBackend`).

## Authentication

| Key | Prefix | Where Handnote uses it |
| --- | --- | --- |
| Secret key | `s8k_sk_…` | Server side only: `server.mjs` adds `Authorization: Bearer …` to `/api/sign-speak/*` proxy requests. In the browser it also works, but the UI recommends the publishable key there. |
| Publishable key | `s8k_pk_…` | “Connect Sign-Speak” in the browser: sent as `Authorization: Bearer s8k_pk_…` directly to `api.sign-speak.com` (CORS is open on the API: “The API answers CORS requests from any origin; auth is the bearer key, never a cookie.”). `GET /usage` is not available to publishable keys (403 `wrong_key_type`). |

The key is stored in `localStorage` (`handnote.key.v1`) when “Remember this key on this
device” is ticked, otherwise in `sessionStorage` (`handnote.key.session.v1`) for that tab
only. “Forget key” removes both. The key never appears in the settings blob, logs or
trace tables.

## Endpoints used, in flow order

### 1. Sign note → English text → voice note

| # | Request | Body / parameters | What Handnote does with the response |
| --- | --- | --- | --- |
| 1 | `POST /files` (multipart) | **`purpose=input` first, then `file`** (a file part sent first is refused with 400 before bytes are stored) | gets `file.id`, `status: processing` |
| 2 | `GET /files/{id}` (poll 1.2 s, ×1.4 back-off, cap 4 s) | — | waits for `status: ready`; `duration_sec`; `rejected` → `ApiError` with the file’s `error.code` |
| 3 | `POST /sign/translations` | `{"model": "iris.5.glance", "input": {"file_id": "file_…"}, "response_format": "srt"}` + `Idempotency-Key: <uuid>` | `202`, `{id: "slrtx_…", status: "queued"}` |
| 4 | `GET /sign/translations/{id}` (poll) | — | `completed` → `text`, `segments[{id,start,end,text}]`, `confidence`, `caption_file.url`, `usage.input_seconds`, `model` |
| 5 | `POST /audio/speech` (synchronous) | `{"model": "tts.1", "input": <transcript>, "voice": "default-female"}` | `200 audio/mpeg` → blob URL → the “Listen (voice)” audio player |

- The transcript is rendered as clickable timed segments (jump to that second in the
  recorded clip), as a WebVTT `<track kind="captions">` on the clip `<video>`, and an
  SRT download (`toSrt(segments)`; the API’s own `caption_file.url` is kept on the note
  but not fetched, because download URLs are short-lived).
- The IRIS 5 model is chosen in the Connect panel: `iris.5.glimpse`, `iris.5.glance`
  (default), `iris.5.view`, `iris.5.gaze`.
- If TTS fails (for example no credits), the transcript is still saved and the note
  shows the TTS error in its trace.

### 2. Voice note → text → signing avatar video

| # | Request | Body / parameters | What Handnote does |
| --- | --- | --- | --- |
| 1 | `POST /files` → `GET /files/{id}` | recorded voice message (live mode only; typed replies skip 1–4) | waits for `ready` |
| 2 | `POST /audio/transcriptions` | `{"model": "asr.1", "input": {"file_id": "file_…"}, "response_format": "json"}` + `Idempotency-Key` | `202` → poll `GET /audio/transcriptions/{id}` → `text`, `segments`, `usage.input_seconds` → pre-fills the message box (editable) |
| 3 | `POST /sign/generations` | `{"model": "slg.3.md", "input": {"text": …} or {"segments": [{start,end,text}]}, "avatar": "v2-subject-2", "size": "720p", "background": "solid", "background_color": "#F6EEE2"}` + `Idempotency-Key` | `202 {id: "slggen_…", status: "queued"}` |
| 4 | `GET /sign/generations/{id}` (poll) | — | `completed` → `output.url` (MP4), `output.duration_sec`, `output.expires_at`, `segments`, `usage.input_seconds` |

- When ASR gave timed segments, Handnote sends them as `input.segments` so the avatar
  signs with the same timing; a typed message sends `input.text` and uses the
  `segments` returned with the generation for captions.
- Avatars offered: `v2-subject-2` (default, female), `v2-subject-1` (male),
  `v2-subject-3`, `default-female`, `default-male`. Only v2 avatars accept
  `background: solid | transparent`; for legacy avatars the client omits `background`.
- Output `url` is short-lived. The note keeps `generationId`; after a reload the video
  link is refreshed with `GET /sign/generations/{id}` (“Refresh signing video”).

### 3. Feedback, usage, models

| Request | Body | Where |
| --- | --- | --- |
| `POST /feedback` | `{"segment_id": "seg_…", "rating": "good" \| "bad", "correction": "…"}` | “Help IRIS 5: rate or correct a line” under any note; success shows the returned feedback id |
| `GET /usage?start_time=&bucket=day&group_by=modality` | — | Connect panel “Check usage”; shows 30-day credits, input seconds, requests and quota used/limit; the totals also appear in “Under the hood” |
| `GET /models` | — | Connect panel “Test & save” (validates the key before saving; shows how many models are available) |
| `POST /sign/translations/{id}/cancel`, `POST /audio/transcriptions/{id}/cancel`, `POST /sign/generations/{id}/cancel` | — | Implemented in `SignSpeakClient` (`cancelTranslation`, `cancelTranscription`, `cancelGeneration`) — **not surfaced in the UI yet** |

### Not used (roadmap)

- `POST /realtime/client_secrets` → `POST /realtime/calls` (WebRTC; `sign-speak-events`
  data channel with `slr.start` / `slr.stop` / `slr.transcript.delta|done`, `slg.render`,
  `asr.*`). Handnote is asynchronous first; real-time is the next step for live
  “sign as you talk”.
- `POST /text/translations`, `POST /sign/translations` with `url`/inline `data` inputs,
  `GET /avatars`, `GET /languages`, `GET /models/{id}`, webhooks, admin endpoints.

## Ordering, polling and errors (as implemented)

- **Order:** flows run strictly sequentially (upload → check → create → poll → result →
  speak); a step’s `start`/`progress`/`done` events drive the dialog’s step list
  (`role`-free `<ol class="steps">` with `data-state` pending/active/done/error) and the
  per-note trace table.
- **Create requests** always send a fresh `Idempotency-Key` (UUID v4 via
  `crypto.randomUUID()`); a retry with the same key returns the first job
  (`Idempotent-Replayed: true`).
- **Polling:** `pollMs` 1200 → ×1.4 → `maxPollMs` 4000; 300 s timeout (`ApiError` code
  `timeout`). File check timeout is also 300 s.
- **Errors:** non-2xx responses are parsed as `{error:{type,code,message,param}, request_id}`
  and surfaced as `ApiError {status, code, type, param, requestId, retryAfter}`. The UI
  maps codes to plain-language hints (see `describeApiError` in `js/app.js`):
  `invalid_api_key` / `missing_api_key`, `insufficient_credits` (mentions the hackathon
  credit), `quota_exceeded`, `rate_limited` (+ `Retry-After`), `unsupported_media`,
  `wrong_key_type`, `network_error`, `timeout`, `file_rejected`.
- **Request ids:** every response’s `request-id` header is logged (session activity
  table) and copied into the note’s trace, so a build can be checked against Sign-Speak
  usage records.
- **Proxy mode (`server.mjs`):** `/api/sign-speak/<path>` → `<SIGN_SPEAK_API_BASE>/<path>`
  with the server’s key; forwards `content-type`, `accept`, `idempotency-key`,
  `sign-speak-beta`; returns `content-type`, `request-id`, `location`,
  `idempotent-replayed`, `retry-after`, `x-ratelimit-*` and the status unchanged. It
  never exposes the key (a test asserts that).

## Models, avatars, voices, limits (2026-12-19)

| Thing | Values used by Handnote |
| --- | --- |
| IRIS 5 models (SLR) | `iris.5.glimpse` (fastest), `iris.5.glance` (default), `iris.5.view`, `iris.5.gaze` (most accurate on long video) |
| Signing avatar model | `slg.3.md` |
| Avatars | `v2-subject-2` (default), `v2-subject-1`, `v2-subject-3`, `default-female`, `default-male` |
| Speech-to-text | `asr.1` (language default `en`) |
| Text-to-speech | `tts.1`, voices `default-female` (default), `default-male`; input ≤ 4,096 chars |
| Limits | upload 10 GB (Handnote proxy caps a request at 210 MB); inline data 100 MB; media ≤ 4 h; JSON create body ≤ 136 MB; rate 600 req/min; new accounts 10 h input seconds / rolling 30 days |
| Retention | results and media 30 days; download URLs short-lived |

## Cost model ([`js/cost.js`](../js/cost.js))

1 credit = $0.25. USD per minute of input: SLR batch `glimpse` 0.05 / `glance` 0.125 /
`view` 0.20 / `gaze` 0.30; SLR realtime 0.075 / 0.25 / 0.40 / 0.60; avatar batch 0.40,
realtime 0.60; ASR 0.01; TTS 0.03; Sign Activity Detection 0.005.

```
estimateNoteCost({slrSeconds, slrModel, ttsSeconds, asrSeconds, slgSeconds})
  → {usd, credits, parts:{slr, tts, asr, slg}}
```

Examples: 9.4 s `iris.5.glance` + 9.4 s TTS = $0.024 (0.10 cr); 8.6 s ASR + 8.6 s avatar
= $0.059 (0.23 cr). The app labels these as estimates; the billing record is `GET /usage`.

## Live-mode test without a real key

`tools/e2e_live_stub.py` answers the browser’s requests to `api.sign-speak.com` with
spec-shaped responses (201/202/200, `request-id`, CORS headers, `queued → in_progress →
completed` sequences) and asserts the request bodies, `Idempotency-Key`, multipart part
order, rendered transcript, caption track, trace ids, feedback body, usage rendering and
the reload → refresh flow. That exercises every line of the browser code path; the only
thing not exercised is Sign-Speak’s real inference.
