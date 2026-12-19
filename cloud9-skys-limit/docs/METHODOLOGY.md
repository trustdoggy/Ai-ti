# Methodology — how CLOSE CALL solves the Event Mini Game brief

*Cloud9 × JetBrains: Sky's The Limit Hackathon 2026 — Category 3: Event Mini Game*

## 1. The problem we set out to solve

The brief asks for a mini-game that helps Cloud9 and JetBrains *entertain fans at
event booths*: easy to pick up, fun in a few minutes, designed for repeated play
sessions, and reliable in a noisy, crowded, flaky-Wi-Fi venue. It explicitly
points at three design goals — **fast & engaging (ideally under 3 minutes)**,
**intuitive & accessible (no tutorial)**, and **booth-ready (clean reset between
players, responsive during sustained use)** — and suggests tying the mechanics to
a skill that is genuinely useful to competitive gamers and offering a local,
offline live leaderboard.

A booth mini-game competes with everything else in the hall for attention. The
person in line is standing, holding a bag, and will give the screen about three
seconds before deciding whether to care. So the real problem is not "make a fun
game"; it is **"make a game whose pitch, play and payoff all fit in 60 seconds
and leave a score on a board the next person wants to beat."**

## 2. Who it is for

| Person | What they need | What CLOSE CALL gives them |
|---|---|---|
| The fan in line | Understand it instantly, do something impressive in under a minute | One rule ("closer is better"), mouse-only play, a title with meaning, a highlight card |
| The next fan in line | A number to beat | A daily leaderboard on the booth monitor (and a second monitor) |
| Booth staff | Zero maintenance | A static page that works offline, resets itself between players, needs no login, and survives a refresh |
| Cloud9 / JetBrains | A brand-positive moment tied to esports | A game about *clutch* — the last-player-standing fantasy — with original art and no Riot IP |

## 3. Design thesis: one rule, and it is not the rule you expect

Most aim/reaction booth games score for survival or for clicking targets. A fan
who has never touched a mouse competitively can still survive for a while by
clicking nothing, and a fan who is good at clicking gets bored by minute one.

CLOSE CALL inverts the incentive:

> **Surviving is not enough. Points come only from grazing — skimming the green
> ring around the lethal edge of a strike.** The closer you dare to stand, the
> more you score; the chain makes each next graze worth more.

That single rule produces the exact emotional arc of a clutch round: the safe
play is boring, the confident play is risky, and the crowd-watching moment is
someone threading a beam 6 pixels from death for a ×20 chain. It also gives us a
one-sentence pitch and a one-pictogram tutorial. Everything else — five hazard
types, chain, shields, overtime — exists to keep that one decision interesting
for 60 seconds and then repeatable.

## 4. Mechanics: from telegraph to graze

Each hazard runs a three-phase life cycle: **telegraph → active (lethal) → fade**.
Every strike announces itself with its shape and a fixed window before it fires,
so a loss always feels fair — readable at a glance, even for a first-timer.

| Strike | Read | Counter | Graze |
|---|---|---|---|
| BEAM | dashed line charges into a thin core | leave the line | hug the line's side |
| BLAST | circle fills and its rim ticks spin | step out of the circle | stand just outside the rim |
| SNIPE | reticle tracks you, then locks with a flare | move after the lock | sit by the locked line |
| SWEEP | preview arm + arc show the direction | leave the rotating arm | trail the arm's edge |
| SPARK | halo grows, then a slow seeker drifts and bounces | lead it away | brush past as it goes |

### One geometry rule for hits *and* grazes

Every hazard exposes `sdf(x, y)`: the *signed distance* from the comet's centre
to its lethal region (a capsule for beams/sweeps/snipes, a disc for blasts and
sparks). The rules are then literal arithmetic:

- **Hit** when `sdf ≤ 0` (and the comet is not invulnerable)
- **Graze** when `0 < sdf ≤ 30 px`

That is the whole collision system. It makes the graze band a fair, visible
ring (drawn dashed around the comet), lets the same function drive the shape of
telegraphs, and makes the "closest call" stat (the smallest clearance of a
scoring graze) a real measurement rather than a guess.

### Risk, reward and the chain

- Graze points: `25 × (1 + 0.5 × (min(chain, 30) − 1))` → 25, 37, 50, 62 … capped at ×15.5.
- Chain timer: a graze must land within **2.4 s** of the previous one or the chain resets to zero.
- Three shields. A direct hit costs one shield, resets the chain and gives 1.35 s of invulnerability.

The chain timer is the pace-setter. Spawn cadence is tuned so that in the early
phases you have to *want* the graze to keep a chain alive, and in later phases
consecutive strikes arrive close enough that a confident player can chain two
grazes off one wave. Hitting removes the chain, which hurts far more than the
shield — that is the risk the "closer is better" rule is built around.

### Pacing: a director, not a difficulty slider

The strike director walks through five phases. Each phase changes spawn
cadence, telegraph duration (multiplier), the hazard pool and the chance of a
second hazard spawn at the same time:

| Phase | Start | Cadence (s) | Telegraph × | Double spawn | Pool |
|---|---|---|---|---|---|
| WARM UP | 0 s | 1.75 – 2.25 | 1.18 | 0% | beam, blast |
| PRESSURE | 11 s | 1.40 – 1.85 | 1.08 | 5% | + snipe |
| CLUTCH | 24 s | 1.08 – 1.45 | 1.00 | 20% | + sweep, spark |
| SKYFALL | 42 s | 0.92 – 1.28 | 0.94 | 38% | all |
| OVERTIME | 60 s | 0.64 – 0.94 | 0.88 | 58% | all |

**Warm-up is a silent tutorial**: the first 11 seconds only use the two easiest
strikes with 18 % longer telegraphs, so the first graze happens before the
player has read a single word of help. The pool widens one concept at a time —
lines, circles, then a tracking ray, then a rotating arm and a slow seeker —
and each new type is introduced in a phase where there is room to look at it.

**The minute is the contract.** The clock counts down to 0:00 with "UNTIL
OVERTIME" under it. Surviving the minute pays +1,200 and flips the game into
OVERTIME (graze points ×2, faster cadence) — a visible "you made it" moment for
the crowd and an endless tail for good players. A typical run ends between 30
and 70 seconds: short enough for a queue, long enough to feel earned.

## 5. Booth operations are part of the design

- **Today's Seed.** The date (`YYYYMMDD`) is hashed into the PRNG seed with
  FNV-1a → mulberry32. The director consumes randomness in a fixed order, so
  the same seed produces the same strike schedule for every player on every
  device. That makes the daily board a fair contest: nobody can "get lucky"
  with an easier sequence. The seed code (e.g. `MWNY`) is printed on the HUD.
- **Offline-first.** A service worker precaches the app shell (HTML, CSS, 8 JS
  modules, fonts, icons). After the first load the booth needs no network at
  all; the leaderboard lives in `localStorage`.
- **Second-monitor scoreboard.** `?board=1` renders a TV-size board with no
  game loop. When the game window saves a score it writes to `localStorage`,
  which fires a `storage` event in the board window — the board re-renders
  instantly (live-verified in QA: a new 12,345 entry replaced #1 within 600 ms).
- **Clean reset.** Results → auto-reset to title after 30 s (15 s in kiosk
  mode), `R` to play again instantly, every run starts from a fresh simulation
  with no leftover state. The `?kiosk=1` flag adds an idle attract loop
  (title ↔ board) for an unattended booth screen.
- **Accessibility.** Reduce-flash mode swaps full-screen flashes for a soft
  edge tint and lowers particle flashes; hazards differ by shape as well as
  colour; all timers and scores are text in the DOM; mouse, touch and keyboard
  are all first-class; the tab auto-pauses when hidden.
- **Shareable proof.** The results screen renders a 1200×630 highlight card
  (score, rank, grazes, chain, closest call, seed) as a PNG download.
- **No dependencies, no build.** Ten hand-written ES modules and one CSS file;
  ~60 fps on a software-rendered headless Chromium at 1440×900.

## 6. How we validated it

Because the whole simulation is deterministic and separate from rendering, it
can be driven — and stress-tested — by a bot through **real input events**.

- **End-to-end QA (`tests/qa.py`, Playwright, Chromium).** 59 checks: boot and
  bundled fonts, how-to modal, countdown, pointer movement, seeded spawn of
  the first hazard, grazing with a real mouse (the QA bot plays by moving the
  mouse pointer to graze-band candidates), chain growth and milestones, shield
  loss + chain reset + invulnerability, death → results, initials keypad via
  keyboard (type, backspace, Enter), persistence after reload, leaderboard
  overlay and all-time tab, second-window live update, pause/resume/freeze,
  settings persistence, overtime trigger + 1,200 bonus + doubled graze points,
  highlight-card download, service-worker offline reload, phone viewport with
  touch tap steering, and frame rate. **Result: 59 / 59 passed.**
- **Balance benchmark (`tests/bench.py`).** The same bot played fixed seeds to
  calibrate numbers. A representative run: 45.9 s, 34 grazes, max chain 19,
  4,259 points, closest call 11.2 px → CLUTCH. A stronger seed reached
  overtime: 65 s, 56 grazes, chain 31, 12,403 → LEGEND.
- **Tuning that came out of that evidence.**
  - First-pass scoring was linear in the chain (25 × chain) and one bot run
    reached 2,400 points in 22 s. Rebalanced to +50 % per step (capped ×15.5)
    so the top rank stays meaningful while early grazes still feel rewarding.
  - SPARK's first version homed aggressively (turn 1.05 rad/s, speed up to
    185 px/s) and the bot — a naive dodger — died to sparks in three of four
    seeds around 30 s. Softened to turn 0.35 rad/s, 100–150 px/s and a shorter
    life; the rest of the pool was left alone so a skilled player still meets
    real pressure after 40 s.
  - SKYFALL double-spawn rate was lowered from 42 % to 38 % to keep the last
    20 seconds hard but readable.

## 7. Judging criteria, addressed directly

- **Technological implementation** — a deterministic fixed-step simulation with
  signed-distance collision, a seeded director, a service worker, a
  cross-window live leaderboard, Web Audio synthesis, a highlight-card
  renderer and an automated Playwright QA suite (59 checks) with a playing bot.
  See `docs/TOOLING.md` for the JetBrains tooling used to build it.
- **Design** — one coherent visual and interaction language: a dark arena,
  five hazard families each with their own colour, shape and silhouette, a
  comet player with a graze halo, a HUD that compresses to four numbers, and
  results that read as a broadcast stat sheet. Every state (title, how-to,
  countdown, play, pause, results, board, board window) is designed, not a
  browser default.
- **Potential impact** — a specific, credible booth use: daily fair seed,
  second-monitor board, offline operation, zero setup, 30–70 s sessions.
- **Quality of the idea** — "you don't score for surviving, you score for
  grazing" is a fresh twist for a booth arcade; it turns every strike into a
  voluntary risk decision rather than a thing to avoid.
- **Presentation** — the demo video shows a full run end-to-end (title → run →
  overtime → results → initials → board → second monitor), with the narration
  carrying the pitch.

## 8. Limitations and what is next

- Single-player only. The board is asynchronous competition (daily seed); a
  same-screen "take turns" flow is what the booth uses today.
- `localStorage` is per browser profile — perfect for one booth machine, not a
  shared multi-venue board. A hosted board would need a tiny backend; the
  storage layer is isolated in `js/leaderboard.js` so it can be swapped.
- Seed fairness assumes the entrant's device clock is right; the daily seed
  rolls over at local midnight.
- Next ideas: a "ghost" replay of the daily top run, Cloud9-themed cosmetic
  comet trails unlocked by rank, and a tournament mode that merges two booth
  machines over a hotspot.
