# Tooling — which JetBrains tools were used, and what each one did

*Sky's The Limit 2026 asks every entrant to explain which JetBrains tool(s) they
used and what each one did in the project.*

## What was used on this build

| JetBrains tool | Version | What it did in CLOSE CALL |
|---|---|---|
| **PyCharm (Community Edition)** | 2025.3, build `PY-253.28294.336` (bundled JetBrains Runtime 21.0.8) | Ran JetBrains' code inspections headlessly over the entire game (`repo/`) and the Python QA harness (`tests/`, `tools/`). The findings directly changed the shipped code — see the list below. |

### How PyCharm was run

PyCharm's command-line inspection runner was used in a headless Linux environment
with the IDE's *Project Default* profile:

```bash
pycharm.sh inspect <project-dir> "Project Default" <output-dir> -format json
```

Two runs were made and diffed:

1. **Tests / tooling (`tests/`)** — JavaScript + Python inspections on the QA
   harness and the Playwright bot.
2. **Game repository (`repo/`)** — before and after a clean-up round.

### What the inspection found, and what changed because of it

| Inspection (PyCharm ID) | Before | After | What was done |
|---|---|---|---|
| `JSUnresolvedReference` | 3 | **0** | Removed a dead `_fresh` field read in the scoreboard renderer (`js/main.js`), an unused `seedCodeOverride` hook in `js/game.js`, and replaced `window.webkitAudioContext` with a bracket lookup that PyCharm can resolve (`js/audio.js`). |
| `JSUnusedLocalSymbols` | 5 | **0** | Removed a dead `snap` variable in `js/render.js`; marked/removed unused `env` and `t` locals in the Beam, Blast and Sweep draw/update paths (`js/hazards.js`). |
| `CssNoGenericFontName` | 26 | **0** | Every `font-family: var(--display)` / `var(--mono)` declaration now carries a generic fallback (`sans-serif` / `monospace`) in `css/style.css`. |
| `ES6MissingAwait` | 1 | **0** | `cache.put()` in the service worker is now awaited before the response is returned (`sw.js`). |

Findings that were reviewed and intentionally kept:

- `CssUnusedSymbol` (45) — classes and IDs that are added/read from JavaScript
  (`is-lost`, `is-me`, `is-active`, `hidden` states) and therefore look unused
  to a static CSS pass.
- `JSUnusedGlobalSymbols` (27) — the deliberate public surface: ES module
  exports and the `window.__CLOSE_CALL__` automation hooks used by the QA suite.
- `JSCheckFunctionSignatures` (19) — PyCharm's bundled Web Audio stubs type
  `AudioContext` constructor options as a plain object literal; our
  `tone({...})` helper takes a destructured options object, which is valid.
- Spell-check entries (`esports`, `telegraphed`, `graze` …) — domain vocabulary.

After the clean-up the Playwright QA suite was re-run: **59 / 59 checks passed**.

### Where the evidence lives

- The inspection output (JSON, `Project Default` profile) is summarised in
  [pycharm-inspection.md](pycharm-inspection.md); the raw export from the
  sandbox is kept with the project's working files
  (`work/cloud9-jetbrains/tools/jb/out/`).
- The QA suite that was re-run after the fixes: `tests/qa.py`.

## Additional JetBrains tools

> **Note for the entrant (remove before submitting):** the build above was
> produced in a headless sandbox with PyCharm Community Edition only. If you
> also open the project in a JetBrains IDE (WebStorm / IntelliJ IDEA / PyCharm),
> run AI Coding Agent **Junie** or **JetBrains Air** on it, commit the `.idea`,
> `.junie` or `.air` folder, and describe what each one did here — for example:
>
> - *WebStorm 2025.x* — opened the project, reviewed the ES modules, ran the QA
>   suite from the IDE terminal, committed the `.idea/` project folder.
> - *Junie / JetBrains Air* — e.g. asked to add a feature or review the hazard
>   pool; describe what it produced.
