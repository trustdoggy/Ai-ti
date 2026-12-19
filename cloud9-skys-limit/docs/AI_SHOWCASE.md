# AI Showcase — how CLOSE CALL was built

*Optional entry for the **Best AI-Powered Workflow Story** bonus prize.*

## The setup

CLOSE CALL was designed, built, tested, documented and prepared for demo in a
single working session by **an autonomous AI agent** (the entrant's personal
assistant, "Pickle") running in a Linux sandbox, steered by the entrant with
one-line briefs and final judgment calls: the concept, the "closer is better"
rule, and the go/no-go on the submission.

There was no IDE GUI in that sandbox: the agent wrote files, ran a local web
server, and drove the game through Playwright (headless Chromium) with real
mouse, keyboard and touch input.

## What the AI agent did

1. **Read the official rules and category brief**, then chose Category 3 (Event
   Mini Game) by comparing solo feasibility against the judging criteria.
2. **Designed the game loop from the brief**: one rule (graze, don't just
   survive), five original telegraph-then-fire strikes, three shields, a
   five-phase director, overtime ×2, daily seed.
3. **Wrote the whole game**: 10 dependency-free ES modules (simulation,
   signed-distance hazard geometry, canvas renderer, particle FX, Web Audio
   synthesis, localStorage leaderboard, service worker, UI controller), one
   stylesheet, a PWA manifest and SVG/PNG icons — about 3,000 lines.
4. **Built an AI QA player — the "bot"**: a grid-search autoplayer that reads
   the live hazard geometry, picks a safe cell, and leans into the graze band
   when a strike is about to resolve. It plays the real game through real
   pointer moves, so every QA check exercises actual input.
5. **Used the bot as a balance designer**: benchmark runs across seeds showed
   first-pass scoring was too generous (2,400 points in 22 seconds) and that
   SPARK's first homing parameters killed the bot in three of four seeds around
   30 seconds. Scoring was rebalanced (+50 % per chain step, capped ×15.5) and
   SPARK softened (turn 1.05 → 0.35 rad/s, 185 → 150 px/s max, shorter life);
   the bot then produced a 45.9 s, 34-graze, 4,259-point run and a 65 s overtime
   run at 12,403.
6. **Wrote and ran the end-to-end QA suite**: 59 checks — boot, fonts,
   countdown, mouse/WASD/touch movement, seeded spawns, graze + chain +
   milestone scoring, shield loss and invulnerability, death, results, initials
   keypad typed from the keyboard, persistence across reload, leaderboard
   overlay, live second-monitor update via `storage` events, pause/resume,
   settings, overtime bonus and doubled points, highlight-card PNG download,
   service-worker offline reload, phone viewport, 60 fps. **59 / 59 passed.**
7. **Ran JetBrains PyCharm Community Edition headless inspections** over the
   game and the Python QA harness, then fixed what JetBrains flagged:
   unresolved references and unused symbols removed, generic font fallbacks
   added to 26 CSS declarations, an un-awaited `cache.put` fixed — and re-ran
   QA to confirm nothing broke. (See `docs/TOOLING.md`.)
8. **Produced the pitch assets**: the 2-minute demo video (real 1080p capture of
   the bot playing with Playwright's recorder, synthesised narration, a
   numpy-synthesised music bed, burned-in captions), the highlight-card
   renderer, og-image and screenshots.

## Where AI helped most

- **Speed to a real thing.** From brief to a tested, deployable game with a
  59-check QA suite in one session.
- **Closed-loop tuning.** The bot gave objective feedback on *feel* (survival
  time, graze rate, chain length, damage sources) that is usually only
  available from playtests.
- **Breadth.** Rules verification, design, code, tests, audio, video and
  submission copy stayed consistent because one workflow held all the context.

## Where the human decided

- The idea — "you score by dancing at the edge of the hit box" — and the name.
- What "fun" means for a booth line: 60 seconds, one rule, no tutorial.
- The final call to submit under their name.

## What we would tell other teams

- Put every tunable in one config file; the AI (and the bot) can then iterate
  on balance without touching rules code.
- Separate the deterministic simulation from rendering so a bot can drive it
  and tests are reproducible.
- Make QA play the game the way a person does (real input events) — it catches
  feel bugs that unit tests cannot.
- Use JetBrains inspections as an outside reviewer: PyCharm found dead code and
  a missing `await` that review had missed.
