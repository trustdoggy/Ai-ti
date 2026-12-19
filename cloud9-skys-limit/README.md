# CLOSE CALL

**Graze the edge. Own the clutch.**

A 60-second clutch arcade built for esports event booths — submitted to the
**Cloud9 × JetBrains: Sky's The Limit Hackathon 2026**, Category 3: Event Mini Game.

**Play:** https://trustdoggy.github.io/Ai-ti/cloud9-skys-limit/ ·
**Scoreboard window:** https://trustdoggy.github.io/Ai-ti/cloud9-skys-limit/?board=1 ·
**Demo video:** https://youtu.be/xc1KZOj7ZT8 (1:51, English)

> **The idea in one line:** you survive by dodging, but you only *score* by
> grazing — skimming the green ring at the edge of every hit box. Closer is better.

![CLOSE CALL title screen](docs/screenshots/title.png)

| | |
|---|---|
| ![gameplay](docs/screenshots/gameplay-graze.png) | ![overtime](docs/screenshots/overtime.png) |
| ![board window](docs/screenshots/board-window.png) | ![mobile](docs/screenshots/mobile-title.png) |

---

## Why it exists

An event booth has one job: keep the line moving and make the next fan smile.
A queue of people at a Cloud9 booth needs something a fan can understand in
**two seconds**, finish in **under a minute**, replay immediately, and leave a
score on a board that the next person wants to beat.

CLOSE CALL is that game. It is a single web page — no install, no account, no
network — that turns the most electric moment in esports (the 1vN clutch) into
one shared rule:

1. **Move** — your comet follows the mouse, a finger, or WASD.
2. **Dodge** — every strike is telegraphed before it fires.
3. **Graze** — skim the green ring around the strike's lethal edge to score.
   Each graze is worth more than the last; go cold for 2.4 seconds and the
   chain resets.
4. **Survive** — three shields. Lose them all and your run ends.
   Survive the full 60 seconds for a **+1,200** bonus, then **OVERTIME**
   doubles every graze until you fall.

## What makes it booth-ready

| Booth need | How CLOSE CALL delivers it |
|---|---|
| Quick to learn | One rule, one pictogram per mechanic, first strike arrives as a slow, readable telegraph. |
| Fast session, high replay | 20 s to learn, 45–70 s runs, "one more run" hooks (chain, closest-call, rank, board). |
| Works offline | Installable PWA; a service worker caches the whole game, so venue Wi-Fi can fail and nothing breaks. |
| No accounts, no setup | Static files. Open a URL on any laptop, kiosk, TV browser or phone. |
| Second-monitor leaderboard | `?board=1` opens a dedicated full-screen **Booth Scoreboard** window that live-updates the instant a new score is saved (via `storage` events). |
| Fair across the day | **Today's Seed**: every run uses a deterministic seed from the date, so everyone at the booth faces the same strike schedule. The board resets daily. |
| Clean hand-off between players | After the results screen the game returns to the title (auto-reset), and one key restarts. `?kiosk=1` adds an automatic attract loop. |
| Shareable | One click renders a 1200×630 **highlight card** PNG (score, rank, grazes, closest call, seed). |
| Works on every screen | 16:9 booth monitor, laptop, tablet and phone (touch drag; the comet is steered relative to your finger). |
| Accessible | Reduce-flash mode, colour palette with redundant shape cues, glyphs as well as numbers, keyboard fallback, pause on tab hide. |
| Silent-friendly | Sound is fully synthesised with the Web Audio API (no audio files); `M` mutes. |

## Hazard types

| Strike | Telegraph | What you do |
|---|---|---|
| **BEAM** (magenta) | dashed line charges into a thin core | stay off the line; graze along its side |
| **BLAST** (amber) | circle fills to its boundary, ticks spin | step out of the circle; graze just outside its rim |
| **SNIPE** (red) | a reticle tracks you, then locks with a flare | sidestep after the lock; graze the locked line |
| **SWEEP** (violet) | a preview arm and arc show direction | stay out of the rotating arm; graze its trailing edge |
| **SPARK** (cyan) | a halo grows, then a slow bouncing seeker drifts in | lead it away from you; graze as it passes |

The **director** escalates through five phases that change spawn cadence, telegraph
length, hazard pool and the chance of a double spawn:

| Phase | Starts | Cadence (s) | Telegraph × | Double spawn |
|---|---|---|---|---|
| WARM UP | 0 s | 1.75 – 2.25 | 1.18 | 0% |
| PRESSURE | 11 s | 1.40 – 1.85 | 1.08 | 5% |
| CLUTCH | 24 s | 1.08 – 1.45 | 1.00 | 20% |
| SKYFALL | 42 s | 0.92 – 1.28 | 0.94 | 38% |
| OVERTIME | 60 s | 0.64 – 0.94 | 0.88 | 58% |

## Scoring & ranks

- Survival: 6 points per second.
- Graze: `25 × (1 + 0.5 × (min(chain, 30) − 1))` — 25, 37, 50, … capped at ×15.5.
- Chain window: 2.4 s between grazes.
- Survive 60 s: **+1,200** and graze points ×2 during overtime.
- Ranks: SPECTATOR · ROOKIE (500) · STARTER (1,500) · CLUTCH (3,000) · ALL-STAR (5,000) · LEGEND (8,000).
- **Closest call**: the smallest clearance (px) of any scoring graze, shown on the result and highlight card.

## Controls

| Input | Action |
|---|---|
| Mouse move | Comet follows the pointer (also during the countdown) |
| Touch | Tap anywhere to send the comet there, or touch near it and drag relative |
| `W A S D` / arrows | Keyboard movement fallback |
| `P` / `Esc` | Pause / resume |
| `M` | Mute toggle |
| `R` | Play again from the results screen |
| `Enter` | Start from title · confirm initials on results |
| `Backspace` | Delete an initial |

### URL options

| URL | What it does |
|---|---|
| `/` | The game (daily seed) |
| `/?seed=STL26` | Fixed custom seed (used for demos, tests and tournaments) |
| `/?board=1` | **Scoreboard window** — full-screen leaderboard for a second monitor |
| `/?kiosk=1` | Attract loop: title → board → title when idle |
| `/?board=1&seed=STL26` | Scoreboard for a custom seed |

## Run it locally

No build step, no dependencies, no network:

```bash
# from the repository root
python3 -m http.server 8080
# open http://localhost:8080
```

Any static file host works (GitHub Pages, Netlify, a USB stick with a tiny server).
To serve it under a sub-path (as the live demo does), just upload the whole folder —
all URLs are relative and the service worker is registered with a relative scope.

## Project layout

```
index.html                 screens: title, how-to, countdown, pause, results, leaderboard, board stage
css/style.css              UI layer (HUD, modals, keypad, leaderboard, animations)
js/config.js               tunables: scoring, ranks, phases, hazard numbers
js/rng.js                  seeded PRNG + daily seed helpers (mulberry32 / FNV-1a)
js/hazards.js              Beam, Blast, Snipe, Sweep, Spark: phases, geometry (signed distance), drawing
js/game.js                 deterministic simulation: player, director, graze/hit rules, scoring, overtime
js/render.js               canvas renderer: background, arena, comet, FX layers, vignette
js/fx.js                   particles, rings, floating text, screen shake/flash
js/audio.js                Web Audio synthesis: UI, strikes, rising graze bells, hit, overtime fanfare, drone
js/leaderboard.js          offline leaderboard + settings in localStorage (top 60 kept, top 10 shown)
js/main.js                 UI controller: screens, input, HUD, initials keypad, board window, highlight card, loop
sw.js                      service worker (cache-first app shell)
manifest.webmanifest       PWA manifest
assets/                    fonts (OFL), icons, og-card
docs/                      METHODOLOGY.md, TOOLING.md, screenshots/
tests/                     qa.py + bot.js (Playwright end-to-end suite), bench.py, smoke.py
```

Design notes:

- **Simulation is separate from presentation.** `Game.step(dt)` runs at a fixed
  120 Hz and has no DOM/canvas dependencies; `render.js` only reads state. That is
  what makes the seeded runs deterministic and the rules testable.
- **Signed distance geometry.** Every hazard exposes `sdf(x, y)` = signed distance
  from the player centre to its lethal region. Hits are `d ≤ 0`; grazes are
  `0 < d ≤ 30 px`. One function drives both rules and the renderer's telegraph shapes.
- **One source of truth for feel.** Every number that affects balance lives in
  `js/config.js`.
- **Zero assets to download.** No images, no audio files, no fonts from a CDN —
  the bundled fonts are 70 KB of WOFF2, all art is drawn with Canvas 2D.

## Testing

The repository ships an end-to-end QA suite that drives the real game in
Chromium through **real mouse and keyboard input** — including a small bot that
plays the game (grid search over hazards + graze-band candidates) — and checks
59 behaviours: boot, fonts, countdown, movement (mouse / WASD / touch), seeded
spawns, graze + chain + milestone scoring, shield loss + invulnerability, death,
results, initials keypad, persistence after reload, leaderboard overlay, live
scoreboard window updates, pause/resume, settings toggles, overtime bonus and
double points, highlight-card download, service-worker offline reload, mobile
viewport and frame rate.

```bash
pip install playwright && playwright install chromium
python3 tests/qa.py        # writes qa_report.json and screenshots to screens/
```

Latest local run: **59 / 59 checks passed**, ~60 fps in headless software
rendering (1440×900). See `qa_report.json` for the full checklist.

## Credits & licence

- **Code, art, design, sound:** original work for this hackathon. All sound is
  synthesised at runtime; every shape is drawn in code. No third-party game
  assets, no Riot Games trademarks, names or artwork — CLOSE CALL is an original
  universe ("the comet", "the arena") inspired by the *feeling* of a clutch round.
- **Fonts:** [Chakra Petch](https://fonts.google.com/specimen/Chakra+Petch)
  (Cadson Demak) and [JetBrains Mono](https://www.jetbrains.com/lp/mono/)
  (JetBrains) — both under the SIL Open Font License 1.1, bundled in `assets/fonts/`.
- **Licence:** MIT — see [LICENSE](LICENSE).

More: [Methodology write-up](docs/METHODOLOGY.md) · [Tooling explanation](docs/TOOLING.md)
