# Handnote — family voice notes in ASL and voice

**The IRIS 5 Hackathon (Sign-Speak) entry · $7,500 prize pool · online · MIT License**

> Grandma Rose speaks. Mina signs. Everyone gets the note in their own language.

- **Live demo (no sign-up, demo mode by default):** <https://trustdoggy.github.io/Ai-ti/iris-5/>
- **Demo video (2:35, English narration + captions, unlisted on YouTube):** <https://youtu.be/n7nHc222Rq8>
- **Source:** <https://github.com/trustdoggy/Ai-ti/tree/gh-pages/iris-5>
- **Submission draft (Korean, with the English copy to paste):** [`제출초안.md`](제출초안.md)
- **Rule & API verification notes (Korean):** [`docs/검증노트.md`](docs/검증노트.md)
- **Architecture:** [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) · **Integration reference:** [`docs/API_INTEGRATION.md`](docs/API_INTEGRATION.md) · **Demo video script:** [`docs/DEMO_SCRIPT.md`](docs/DEMO_SCRIPT.md) · **Accessibility:** [`docs/ACCESSIBILITY.md`](docs/ACCESSIBILITY.md)
- **Screenshots (18):** [`screenshots/`](screenshots/) — 01–11 demo mode, dialogs, trace, mobile, live-stub; 12–18 **real Sign-Speak API run (2026-12-20)**: usage, signing-avatar video, real request ids, feedback, session activity

![Handnote thread on desktop](screenshots/01-desktop-thread.png)

---

## What it is

Handnote is a **two-way, ASL-first family messenger** built on the Sign-Speak API.

| Who | Does what | What Handnote makes of it |
| --- | --- | --- |
| **Mina** (Deaf granddaughter) | records a note in ASL on camera | **Sign-Speak IRIS 5** (`iris.5.glance`) turns the signs into English text, timed segments and an SRT caption file → the text is kept as a transcript and spoken aloud as a **voice note** (`tts.1`) for Grandma |
| **Grandma Rose** (hearing grandmother) | records a voice note (or types) | **Speech-to-text** (`asr.1`) → **signing avatar video** (`slg.3.md` + `v2-subject-2` avatar) that Mina watches in sign |

Nobody has to switch language. The Deaf person only signs; the hearing person only talks. It is asynchronous, because a family across two time zones and two languages cannot wait for both people to be in the same room.

### The problem

- **9 in 10 children who are born deaf are born to hearing parents** ([NIDCD, *American Sign Language*](https://www.nidcd.nih.gov/health/american-sign-language)).
- Researchers call the resulting exclusion the **“dinner table syndrome”**: in a survey of 211 Deaf adults, those with hearing parents were **17.6 times more likely** to report “sometimes to never” understanding the conversations around the family table (Hall, Smith, Sutter, DeWindt & Dye, 2018, [PLOS ONE 13(9): e0202169](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0202169)). Deaf adults describe being “loved, yet disconnected” (Meek, 2020, *The Qualitative Report* 25(6)).
- Most captioning tools only help the Deaf person *follow* speech — they do not give them a way to *answer in ASL* and be understood by family who cannot read or sign fluently. Handnote closes the loop in both directions.

### Who it is for

Deaf signers (ASL) and the hearing relatives they love: grandparents, parents, aunts and uncles who will never become fluent signers but who will happily send a voice note. Handnote is for the 90 % of Deaf children born into hearing families — and for their children, who become the signers a generation later.

---

## How it works (one note, end to end)

```
Mina signs on camera                       Grandma speaks (or types)
        │                                           │
        ▼                                           ▼
POST /v1/files            (purpose=input)   POST /v1/files   (voice note, live only)
GET  /v1/files/{id}       (status: ready)   GET  /v1/files/{id}
        │                                           │
        ▼                                           ▼
POST /v1/sign/translations                  POST /v1/audio/transcriptions   (asr.1)
  model: iris.5.glance                        GET  …/{id} → text + segments
  response_format: srt                              │
        │                                           ▼
        ▼                                   POST /v1/sign/generations       (slg.3.md)
GET  /v1/sign/translations/{id}               avatar: v2-subject-2 · 720p · solid backdrop
  text · segments · confidence · srt                │
        │                                           ▼
        ▼                                   GET  …/{id} → output.url (MP4)
POST /v1/audio/speech     (tts.1)                   │
        │                                           ▼
        ▼                                   Signing avatar video for Mina
Voice note + transcript + SRT for Grandma

Feedback → POST /v1/feedback   ·   Credits → GET /v1/usage   ·   Models → GET /v1/models
```

Every note card has a **“How this was made”** panel listing the exact requests, status codes, request ids and timings for that note (in live mode they are real; in demo mode they are clearly marked *simulated*). The **Under the hood** section keeps a session activity table and an estimated spend based on Sign-Speak’s published list rates.

Full request/response reference: [`docs/API_INTEGRATION.md`](docs/API_INTEGRATION.md).

---

## Demo mode vs live mode

|  | Demo mode (default) | Live mode |
| --- | --- | --- |
| Needs a key? | No | Yes: Sign-Speak API key, or `SIGN_SPEAK_API_KEY` on `server.mjs` |
| What happens | Four bundled sample notes; the flows replay sample transcripts and simulated timings | Real requests to `https://api.sign-speak.com/v1` |
| Sign note | Pick a sample clip (or record/upload — the clip plays back, the transcript is the sample) | Record, upload → IRIS 5 → transcript + SRT + TTS voice note |
| Voice note | Pick a sample voice note or type text → caption-driven avatar preview | Type or record → ASR (recording) → signing avatar MP4 |
| Cost display | Simulated, labelled | Estimate from real input seconds; live usage from `GET /v1/usage` |
| Label in the UI | “Demo mode · simulated” badge and “Simulated demo note” | “Live · Sign-Speak” badge, real request ids |

**Connect Sign-Speak** (top right) switches modes:

- **Browser key:** paste a Sign-Speak key. A **publishable key** (`s8k_pk_…`) is the right fit for the public page — the API answers CORS from any origin. A secret key (`s8k_sk_…`) also works but is meant for a server; the key stays in this browser’s storage (localStorage if “remember”, otherwise sessionStorage) and is sent only to `api.sign-speak.com`.
- **Server key (recommended for a secret key):**

  ```bash
  SIGN_SPEAK_API_KEY=s8k_sk_... node server.mjs
  # → http://127.0.0.1:8787  (live mode; the key never reaches the browser)
  ```

- **Demo mode:** forget the key and go back to sample notes.

---

## Demo video (2:35)

<https://youtu.be/n7nHc222Rq8> — *Handnote — family voice notes in ASL and voice | IRIS 5 Hackathon* (YouTube, unlisted).

| Part | Time | What is on screen | What is real |
| --- | --- | --- | --- |
| Title | 0:00 | Handnote, the problem (NIDCD: 9 in 10 deaf children have hearing parents) | — |
| Demo mode overview | 0:12 | The four-note family thread, voice-note playback, sign-note transcript, composer, Under the hood | Sample notes; steps labelled **simulated** |
| Sign note flow (demo) | 0:44 | Pick a sample clip → send → upload, check, IRIS 5, transcript, voice note steps → new note → *How this was made* → Under the hood | Demo mode, clearly labelled simulated |
| Live mode + usage | 1:18 | `server.mjs` with the key in its environment → *Connect Sign-Speak* dialog → *Check usage* | Real `GET /v1/usage` |
| Live voice note → signing avatar | 1:35 | Type Grandma's reply → *Send as voice note* → real signing-avatar MP4 plays with captions → *How this was made* request trace | Real `POST /v1/sign/generations` (slg.3.md, v2-subject-2) + `GET /v1/sign/generations/{id}`, real request ids |
| Feedback + cost | 1:58 | *Help IRIS 5: rate or correct a line* → send → Under the hood session activity | Real `POST /v1/feedback` (201) |
| Accessibility | 2:12 | Text size 100 → 150 %, focus ring, *How Handnote works* | — |
| Closing | 2:28 | Handnote, the live link | — |

The video has **English narration (synthetic voice) and burned-in English captions**; no third-party music, footage or images. Rendered files (1080p master 2:35 1920×1080 25 fps H.264/AAC; 12.5 MB upload copy; 6.9 MB 720p share copy) are kept in the submission bundle, not in this repository. Recording and assembly scripts plus section captions: `video/record_demo.py` (Playwright screen capture of the real page), `video/render.py` (narration + SRT + assembly), `video/s1.html` / `s8.html` (title cards), `video/sections/*.srt`.

---

## Run it locally

Requirements: **Node 18+** (no `npm install` — there are no dependencies) and any modern browser.

```bash
cd iris-5
node server.mjs                                   # demo mode → http://127.0.0.1:8787
SIGN_SPEAK_API_KEY=s8k_sk_... node server.mjs     # live mode, key stays on the server
# optional: cp .env.example .env  and fill SIGN_SPEAK_API_KEY
```

`server.mjs` serves the static app and exposes:

| Route | Purpose |
| --- | --- |
| `GET /api/health` | `{ok, name, version, live}` |
| `GET /api/config` | `{live, keySource}` — never the key |
| `ANY /api/sign-speak/*` | Reverse proxy to `https://api.sign-speak.com/v1/*` with `Authorization: Bearer $SIGN_SPEAK_API_KEY` added server-side; forwards `Idempotency-Key`, `Sign-Speak-Beta`, multipart bodies, and returns `request-id`, `location`, `retry-after` and status codes unchanged |

The app is plain static files, so any static host works (GitHub Pages, S3, etc.). On a static host the **live** option is “Connect Sign-Speak” with a publishable key in the browser; the server proxy is only for `server.mjs` (or your own host).

Environment: `PORT` (8787), `HOST` (127.0.0.1), `SIGN_SPEAK_API_KEY`, `SIGN_SPEAK_API_BASE` (default `https://api.sign-speak.com/v1`, used by the tests to point the proxy at a mock).

---

## Tests & QA

All checks are reproducible from this folder.

| Suite | Command | Result |
| --- | --- | --- |
| Unit tests (`node:test`, 64 tests) | `node --test test/*.test.js` | **64 / 64 pass** |
| End-to-end, Demo mode (Playwright + Chromium, 50 checks) | `python3 tools/e2e.py` | **50 / 50 pass** → [`qa_report.json`](qa_report.json) |
| End-to-end, LIVE mode against a spec-shaped mock of api.sign-speak.com (35 checks) | `python3 tools/e2e_live_stub.py` | **35 / 35 pass** → [`qa_report_live.json`](qa_report_live.json) |
| Accessibility audit (Playwright DOM audit, 64 checks) | `python3 tools/a11y_audit.py` | **64 / 64 pass** → [`a11y_report.json`](a11y_report.json) |
| **Live run against the real Sign-Speak API (2026-12-20)** | `python3 tools/live_check.py` (key from the environment, never printed) | `GET /v1/models` 200 · `GET /v1/usage` 200 · `POST /v1/sign/generations` 202 → completed in ~6 s → playable 720p signing-avatar MP4 · `POST /v1/feedback` 201 → screenshots 12–18 and the demo video |

What each suite covers:

- **Unit** — cost model against the published rate card; clock/SRT/WebVTT builders; segment estimation; storage & key handling; the demo backend; and the API client with mocked responses (auth header, `Idempotency-Key`, `purpose` before `file` in multipart, polling/backoff, error mapping, proxy mode, usage aggregation) plus the proxy server against a mock upstream.
- **Demo e2e** — boot, demo playback, segment jump, copy, `.srt` download, feedback, trace panel, sign flow (sample), reply flow (sample → edit → typed), text-size control, Connect-dialog validation, How-it-works dialog, persistence across reload, reset, skip link, mobile 390 px layout, zero console errors.
- **Live e2e (mocked API)** — Connect dialog test (`GET /v1/models`), usage (`GET /v1/usage`), sign flow (upload → poll → IRIS 5 → transcript → TTS) with request-id checks in the trace, voice flow (`POST /v1/sign/generations` body and MP4 URL + caption track), feedback (`POST /v1/feedback`), reload and short-lived link refresh (`GET /v1/sign/generations/{id}`).
- **Accessibility audit** — `lang`, one `h1`, heading order, accessible names, labelled controls, ARIA references, duplicate ids, image/SVG naming, 24 px target size, WCAG AA contrast (solid backgrounds), modal focus, Escape to close, reduced-motion.

Notes for this workspace: Chromium needs the bundled libraries, e.g.

```bash
LD_LIBRARY_PATH=/workspace/tmp/syslibs/usr/lib/x86_64-linux-gnu python3 tools/e2e.py
NODE_BIN=/path/to/node python3 tools/e2e.py     # if node is not on PATH
```

`?fast=1` shortens the simulated demo delays (used by the tests).

---

## Cost & credits (Sign-Speak list rates, 2026-12-19)

1 credit = $0.25 on the Individual Developer plan. Rates per minute of input: IRIS 5 `iris.5.glimpse` $0.05 (batch) / $0.075 (realtime); `iris.5.glance` $0.125 / $0.25; `iris.5.view` $0.20 / $0.40; `iris.5.gaze` $0.30 / $0.60 · avatar signing $0.40 (batch) / $0.60 (realtime) · speech-to-text $0.01 · text-to-speech $0.03.

| Example note | Meters | Estimate |
| --- | --- | --- |
| Sign note, 9.4 s, `iris.5.glance` + TTS | SLR 9.4 s + TTS 9.4 s | **≈ $0.024** (0.10 credits) |
| Voice note, 8.6 s, ASR + avatar video | ASR 8.6 s + SLG 8.6 s | **≈ $0.059** (0.23 credits) |
| Four demo notes + one new sign note + one reply (the demo thread) | — | **≈ $0.17** |

The hackathon gives every registered entrant **$100 of free API credit** (added when you first sign in to the portal with the registered email; valid 12 months; nothing is charged when credits run out). At these rates that is roughly **2,000+ sign notes** — or, at Sign-Speak’s own phrase, “100 free minutes” of the heavier two-way realtime mix. The in-app cost figure is an estimate from list rates; the billing record is `GET /v1/usage`.

---

## Privacy & data

- **No server of our own.** In demo mode nothing leaves the browser — no network request is made.
- **Live mode:** clips are uploaded to Sign-Speak by the browser (or by `server.mjs` on your machine). The thread’s text, segments, SRT and timings are kept in this browser’s `localStorage`. Recorded clips are kept only as in-memory blob URLs: **the original clip is not saved and disappears when the tab closes** (the transcript stays). Sign-Speak keeps results and media for 30 days on its side.
- **API key:** lives in this browser only (localStorage if “remember”, sessionStorage otherwise); “Forget key” removes both. In server mode the key never reaches the browser.
- **Local storage keys:** `handnote.settings.v1`, `handnote.key.v1`, `handnote.key.session.v1`, `handnote.thread.v1`. **Reset this thread to the demo notes** clears the thread.

---

## Accessibility

Handnote is built *for* Deaf users and audited for it: video-first layout, keyboard operable, visible focus ring (`:focus-visible`, 3 px), skip link, WCAG-AA contrast (checked programmatically), `aria-live` announcements for each pipeline step, real `<track kind="captions">` WebVTT captions on every video, clickable transcript lines with timestamps, a text-size control (100 / 125 / 150 %), `prefers-reduced-motion` support, 24 px+ targets, native `<dialog>` modals with focus management, headings in order and labelled form controls. Details and the audit’s scope: [`docs/ACCESSIBILITY.md`](docs/ACCESSIBILITY.md).

---

## Project layout

```text
iris-5/
  index.html                  single page: header, thread, composer, "Under the hood", 4 dialogs
  css/styles.css              design system (teal = signed notes, rose = voice notes, amber = accents)
  js/
    main.js                   entry point
    app.js                    state, rendering, dialogs, sign & reply flows, connect panel, text size
    api.js                    SignSpeakClient (REST, polling, errors, idempotency) + LiveBackend
    demo.js                   DemoBackend, sample clips, sample voice notes, 4-note demo thread
    captions.js               clock formatting, SRT / WebVTT, segment normalisation, estimation
    cost.js                   Sign-Speak list rates → credits / USD estimates
    store.js                  settings + key + thread persistence (localStorage / sessionStorage)
    config.js                 models, avatars, voices, links, defaults
    icons.js                  inline SVG icons and demo illustrations
  server.mjs                  zero-dependency static server + /api/sign-speak proxy (Node 18+)
  test/                       node:test unit tests (cost, captions, store, demo, api, server)
  tools/                      e2e.py · e2e_live_stub.py · a11y_audit.py · live_check.py (Playwright, Python)
  docs/                       architecture, API integration, verification notes, demo script, accessibility, OpenAPI spec
  screenshots/                01–11: desktop, dialogs, trace, mobile, live-stub thread · 12–18: real API run (2026-12-20)
  video/                      record_demo.py · render.py · s1.html · s8.html · sections/*.srt (video source scripts)
  qa_report.json · qa_report_live.json · a11y_report.json
  package.json · .env.example · .gitignore · LICENSE (MIT)
```

---

## Evaluation criteria — how Handnote answers them

| Sign-Speak criterion (weight) | Where Handnote answers it |
| --- | --- |
| **Meaningful impact on the Deaf community (30%)** | A real need: family communication across the signing/spoken divide (NIDCD: 9 in 10 deaf children born to hearing parents; “dinner table syndrome”, Hall et al. 2018). Built Deaf-first: Mina signs, never types; everyone gets the message in their own language. |
| **Technical implementation (25%)** | IRIS 5 (`iris.5.glance`) at the core; the whole chain is wired: `POST /files`, `GET /files/{id}`, `POST /sign/translations`, `GET /sign/translations/{id}`, `POST /audio/speech`, `POST /audio/transcriptions`, `GET /audio/transcriptions/{id}`, `POST /sign/generations`, `GET /sign/generations/{id}`, `POST /feedback`, `GET /usage`, `GET /models` (plus `…/cancel` helpers in the client); idempotency keys, polling with backoff, error-code handling, retry-after, short-lived URL refresh; 64 unit + 85 e2e + 64 a11y checks. |
| **Innovation and creativity (20%)** | A family *thread* where each message exists in two languages at once (sign video ↔ text + voice), asynchronous for real families; per-note request traces; recognizer feedback loop (`POST /feedback`); demo mode that replays the whole pipeline honestly without a key. |
| **Accessibility and user experience (15%)** | WCAG-AA contrast, captions on all video, keyboard, live-region progress, text size, reduced motion, native dialogs, mobile layout, plain-language copy. See `docs/ACCESSIBILITY.md`. |
| **Demonstration and presentation (10%)** | The 2:35 demo video (<https://youtu.be/n7nHc222Rq8>): demo-mode overview, sign-note flow, a live voice-note → signing-avatar API call with real request ids, feedback, accessibility; script `docs/DEMO_SCRIPT.md`, demo mode anyone can try in 10 seconds, honest labels for simulated vs live data, screenshots 01–18. |

---

## Limitations & roadmap

- **Demo mode is simulated** — its transcripts are bundled samples, never presented as real recognition. Live recognition quality depends on the IRIS 5 model and on signing at normal conversational pace (see Sign-Speak’s guidance).
- **Realtime (WebRTC) is not used yet.** The client could mint `POST /v1/realtime/client_secrets` for live “sign as you talk” sessions; Handnote is deliberately asynchronous first. `POST /v1/…/cancel` helpers exist in the client but are not surfaced as buttons yet.
- **ASL grammar vs English word order** — IRIS 5 returns English; Handnote shows it verbatim with timestamps. A future step could let a user lightly edit the text before the voice note is made (the SRT is already editable data).
- **Media kept in the tab only** — the recorded clip is not stored after the tab closes (privacy by default); avatar videos can be refreshed from their generation id while they exist on Sign-Speak’s side (30 days).
- **Single family thread** — one conversation, two people; group threads and multi-signer switching are next.
- `docs/sign-speak-openapi.json` is Sign-Speak’s public API contract, saved on 2026-12-19 for reference (Sign-Speak keeps all rights in it).

---

## License

MIT — see [`LICENSE`](LICENSE). © 2026 Kyle Lee (이명호).

Built for **The IRIS 5 Hackathon** by Sign-Speak (<https://www.sign-speak.com/hackathon>). Sign-Speak, IRIS 5 and the Sign-Speak API are the property of Sign-Speak Inc.; this project only uses the public API under its terms. Statistics cited: NIDCD, *American Sign Language*; Hall, W. C., Smith, S. R., Sutter, E. J., DeWindt, L. A., & Dye, T. D. V. (2018), *Considering parental hearing status as a social determinant of deaf population health*, PLOS ONE 13(9): e0202169; Meek, D. R. (2020), *Dinner Table Syndrome*, The Qualitative Report 25(6).
