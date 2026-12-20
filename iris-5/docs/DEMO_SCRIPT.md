# Handnote — 2:30 demo video script (for the IRIS 5 Hackathon submission)

> **Recorded 2026-12-20.** The final 2:35 video is on YouTube (unlisted): <https://youtu.be/n7nHc222Rq8>.
> Rules check (2026-12-20): the Official Rules require 3 minutes or less, public **or unlisted** on
> YouTube/Vimeo, showing the project working, English **or ASL**, no third-party copyrighted material.
> There is **no human-voice requirement** and no rule that the video must contain a live API call,
> so the recorded video uses **English narration (synthetic voice, Sulafat) + burned-in English captions**,
> and combines demo-mode footage (labelled simulated) with a real Sign-Speak API run (voice note →
> signing avatar, usage, feedback) recorded through Playwright (`video/record_demo.py` → `video/render.py`).
> The shot list below is kept as the outline the recorded video follows; the recorded sections are:
> title 0:00 · demo overview 0:12 · sign note (demo) 0:44 · live + usage 1:18 · live voice note →
> signing avatar 1:35 · feedback + cost 1:58 · accessibility 2:12 · closing 2:28.

**Rules this must satisfy** (Official Rules §4): 3 minutes or less · public **or unlisted**
on YouTube or Vimeo · shows the project working · no third-party copyrighted material or
music without permission · English or ASL · the video must make the problem clear.

This script is **2:30** with room to breathe. Speak in your own words — the lines below
are prompts, not a reading script.

---

## Before you press record

1. **Register and get a key** (see `제출초안.md` §2): register at
   <https://www.sign-speak.com/hackathon> → sign in at <https://client.sign-speak.com> to
   receive the $100 credit → create an API key. A secret key (`s8k_sk_…`) is right for
   the local server; a publishable key (`s8k_pk_…`) is right for the public page.
2. **Start in live mode on your own machine** so real requests appear on screen:
   ```bash
   cd iris-5
   SIGN_SPEAK_API_KEY=s8k_sk_... node server.mjs     # → http://127.0.0.1:8787
   ```
   The badge should read **“Live · Sign-Speak (server key)”**. (Do not show the key.)
3. **Prepare one real ASL clip** (10–15 s, landscape, face and hands in frame, normal
   signing pace, good light). Sign something like: *“Hi Grandma, thank you for the
   package. I got it yesterday. I will call you tonight.”* Only use a clip of yourself or a
   signer who has agreed to it (the rules require consent). Save it as `clip.mp4` or
   `.webm`. — Alternatively record straight in the app with **Sign a note → Start recording**.
4. **Reset the thread** (button at the bottom of “Under the hood”) so it shows the four
   sample notes, text size 100 %, browser at 1280×900, notifications off.
5. **Recorder ready:** 1080p screen capture + microphone (OBS, QuickTime, Loom…). No
   background music unless you made it.

---

## Shot list and narration

| Time | On screen (do this) | Say (own words) |
| --- | --- | --- |
| **0:00–0:15** | Landing page. Hover the family thread. | “Nine out of ten deaf children are born to hearing parents. When families live apart, the people who love them often can’t talk with them in the language they think in.” |
| **0:15–0:40** | Scroll to the demo notes: Grandma Rose’s voice note (avatar preview) and Mina’s sign note (IRIS 5 transcript). Click *play* on a demo stage. | “This is Handnote. Mina is Deaf and signs ASL. Grandma Rose is hearing and talks. Mina signs a note — Sign-Speak IRIS 5 turns it into English text, captions and a voice note. Grandma answers with her voice — and gets back a video of a signing avatar. Nobody switches language.” |
| **0:40–0:55** | Point at the badge **Demo mode · simulated**, then the “How this was made” panel of a sample note. | “With no key the app runs in demo mode: four sample notes, with every step clearly marked simulated — so you can try the whole thing in ten seconds.” |
| **0:55–1:05** | Click **Connect Sign-Speak**, show that the server key is live (badge **Live · Sign-Speak**), close. | “Now live — the real Sign-Speak API.” |
| **1:05–1:55** | Click **Sign a note** → **Upload a video** → choose `clip.mp4` → **Send as sign note**. Let the steps run: *Upload clip · Check the media · IRIS 5 reads the signs · Write the English transcript · Make the voice note*. The new note appears with the transcript and timed segments. Click a segment (the clip jumps). Open **How this was made** and point at the request ids (`POST /v1/files`, `POST /v1/sign/translations`, `iris.5.glance`). Click **Listen (voice)** — the TTS voice note plays. | “I upload a short clip in ASL. Handnote posts it to the Sign-Speak files endpoint, then asks IRIS 5 — the glance model — to translate it. Back come the English text, timed segments and an SRT caption file. One more call turns the text into a voice note Grandma can play. Every request is in the note’s own trace: endpoint, status, request id, time.” |
| **1:55–2:20** | Click **Voice note** → type (or record) *“Sunday at noon works for me. I’ll make the soup and you bring dessert.”* → **Send as voice note**. The steps run (*Make the signing video · Signing video ready*), then the avatar MP4 appears with captions. Press play. | “Grandma replies the way she always does — with her voice. Speech-to-text writes it down, and Sign-Speak’s avatar signs it back to Mina, with captions from the signed segments.” |
| **2:20–2:38** | Open **Help IRIS 5: rate or correct a line** on a note, mark *Needs a fix*, type a correction, send. Then **Connect Sign-Speak → Check usage**. | “Every line can be rated or corrected — that goes back through the feedback endpoint. And usage comes straight from the Sign-Speak account. At list rates a note costs about two to six cents, and the hackathon’s hundred-dollar credit covers thousands of them.” |
| **2:38–2:52** | Toggle the **A+** text-size button, press Tab once (skip link), open **How it works**. | “Captions on every video, keyboard first, AA contrast, text size up to 150 percent. There is no server of our own: demo mode sends nothing; live clips go only to Sign-Speak, and your recorded clip is never stored.” |
| **2:52–3:00** | Back on the thread; hold on the title. | “Handnote — family voice notes, in everyone’s language. Free to try at the link on screen.” |

**On-screen text overlays (optional, 3–5 words each):**
- `0:00` → “9 in 10 deaf children are born to hearing parents — NIDCD”
- `0:18` → “dinner table syndrome: 17.6× less access to family talk — Hall et al., PLOS ONE 2018”
- `1:05` → “IRIS 5 · iris.5.glance → text + segments + SRT”
- `1:55` → “voice note → ASR → slg.3.md signing avatar”
- `2:52` → “trustdoggy.github.io/Ai-ti/iris-5”

---

## After recording

1. Upload to YouTube (unlisted is allowed) — title: **“Handnote — family voice notes in ASL
   and voice | IRIS 5 Hackathon”**; description: the one-line pitch, the live link
   (`https://trustdoggy.github.io/Ai-ti/iris-5/`), and the two sources (NIDCD; Hall et al.
   2018).
2. Add captions (YouTube auto-captions are fine; Sign-Speak’s `www.signcaption.ai` is optional).
3. Check: **≤ 3:00**, no background music you don’t own, the API key never visible, the
   video really shows the transcript arriving and the avatar video playing.
4. Paste the URL into the submission form’s **Demo video** field.
