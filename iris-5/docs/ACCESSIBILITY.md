# Handnote — accessibility notes

Handnote is built for Deaf signers and their hearing relatives. That decides the design:
**the content is visual first**, every sound has a visual twin, and every state change is
announced or visible. This page lists what is implemented and what the automated audit
covers (`tools/a11y_audit.py` → `a11y_report.json`, **64 / 64 checks pass**, 2026-12-19).

## Design decisions

| Decision | Why |
| --- | --- |
| **Video-first note cards** | The clip / avatar video sits beside its transcript from the first glance on mobile and desktop. |
| **Every sound has a twin** | Voice notes and TTS audio always show the transcript with timed lines; avatar videos carry a `<track kind="captions">` WebVTT track generated from the signed segments. |
| **Clickable transcript lines** | Each line is a `<button>` with its timestamp (`0:03`); pressing it seeks the video (live) or highlights the line and caption (demo). Keyboard operable. |
| **Two people, two colours, two labels** | Teal = signed notes (`SIGN → TEXT`), rose = voice notes (`VOICE → SIGN`). Colour is never the only cue: the chip text and the author name say it too. |
| **Honest state** | Demo mode is labelled in the header badge, on every simulated note (“Simulated demo note — no request was sent”), and in the trace (each row shows “simulated”). Live notes show real request ids. |
| **No time pressure** | Steps are announced; nothing times out from the user’s side; demo playback can be paused; animations stop with `prefers-reduced-motion`. |
| **Text size control** | The “A+” button in the header cycles 100 % → 125 % → 150 % (root font size 16 → 20 → 24 px; the whole layout is in `rem`). Saved with the other settings. |
| **Plain-language copy** | Short sentences, everyday words, no jargon on the surface (technical detail is folded into “How this was made” / “Under the hood”). |

## Implemented checklist

**Structure & semantics**
- `<html lang="en">`; one `<h1>` (“The Alvarez family”); note authors are `<h2>`, “Transcript” is `<h3>`; heading levels never skip.
- Landmarks: `<header>`, `<nav aria-label="Site">`, `<main id="main">`, `<section aria-labelledby>`, `<footer>`.
- Skip link “Skip to the conversation” is the first Tab stop and appears on focus.
- Each note is an `<article aria-labelledby>` inside an ordered list; people are a list with names and roles as text.
- Native `<dialog>` elements for the sign, voice-note, connect and how-it-works dialogs: focus moves inside on open, Escape closes, focus returns to the trigger, backdrop click closes.

**Names, labels, state**
- Every button and link has an accessible name (visible text or `aria-label`; icons are `aria-hidden` and paired with text).
- Form controls are wrapped in `<label>`s or linked by `for`/`id`; fieldsets + legends for the mode radios.
- `aria-live="polite"` regions: `#live-status` (screen-reader announcements for each pipeline step, new note, feedback sent) and `#toast` (visible status message). `role="alert"` boxes for errors.
- Aria references (`aria-labelledby`, `aria-describedby`) all resolve; no duplicate ids.
- Decorative SVG (logo, hand art, signer art, icons) carries `aria-hidden="true" focusable="false"`; the logo is labelled in the header text “Handnote”.

**Keyboard & targets**
- Everything is reachable and operable by keyboard in a logical order; `:focus-visible` shows a 3 px solid outline with 2 px offset.
- Interactive targets are at least 24×24 px (WCAG 2.2 AA target size minimum); most are 40–44 px. The visually hidden `<input type="file">` is driven by its visible “Upload a video” label.

**Contrast & motion**
- Palette measured (WCAG contrast ratio): ink `#1d1b20` on paper `#faf4ea` **15.6:1**, secondary ink `#453f4c` on white **10.2:1**, muted ink `#635c6b` on white **6.4:1** / on paper **5.9:1**, white on teal `#0f5c57` **7.8:1**, white on rose `#8c2f52` **7.9:1**, teal chip on teal-soft **6.7:1**, rose chip on rose-soft **6.5:1**, amber chip text `#4f3a00` on `#fcf1d2` **9.6:1**, error text `#741414` on `#fbe9e7` **9.7:1** — all at or above WCAG AA (4.5:1 normal, 3:1 large).
- Text drawn over gradients (composer buttons, demo stage) is white/near-white on deep teal/rose/dark overlays; the automated audit skips gradient backgrounds (13 such elements) — they were checked by ratio calculation by hand.
- `@media (prefers-reduced-motion: reduce)` removes the hand sway, spinner and transitions (the audit runs with `reduced_motion="reduce"`).
- `@media (forced-colors: active)` adds outlines to active states.

**Media**
- Every `<video>` in live mode gets a `<track kind="captions" label="English" srclang="en" default>` built from the timed segments (`toVtt`).
- Demo previews are caption-driven: the caption bar shows the current line and the line list highlights it (`aria-live` off to avoid chatter; the transcript itself is text on the page).
- No audio-only information anywhere.

## What the automated audit checks (`tools/a11y_audit.py`)

Run on the thread (with details open) and on each of the four dialogs open:

1. `html[lang]` = `en`
2. exactly one visible `<h1>`
3. every button / link / `[role=button]` has an accessible name
4. every visible `input`, `select`, `textarea` is labelled
5. `aria-labelledby` / `aria-describedby` references resolve
6. no duplicate ids
7. `img` has `alt`; every non-`aria-hidden` `svg` has a title / label / role
8. interactive targets ≥ 24×24 px (inline links inside sentences and the sr-only file input are exempt per WCAG 2.2)
9. text contrast ≥ 4.5:1 (≥ 3:1 for large/bold text) for all text on solid backgrounds
10. each dialog opens modally with focus inside, and Escape closes it

Result (2026-12-19): **64 / 64** checks pass; 0 contrast failures on solid backgrounds.

## Known limits

- The automated audit is a DOM/Playwright audit, **not** a manual screen-reader walkthrough
  (VoiceOver / NVDA / TalkBack). The ARIA and focus patterns follow native controls and
  native `<dialog>`, but a real device pass with a screen reader is recommended before a
  production release.
- Demo mode’s “Listen (voice)” uses the browser’s `speechSynthesis` voice; if the browser
  has none, the toast explains that and live mode uses Sign-Speak TTS instead.
- Captions come from Sign-Speak’s English output; ASL grammar is not English word order.
  The transcript is editable data for a future “edit before voice note” step; today the
  SRT download and the feedback form are the correction paths.
- `prefers-contrast: more` is not separately styled yet (the default palette is already
  high-contrast).
