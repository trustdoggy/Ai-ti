# PyCharm Community Edition 2025.3 — inspection summary

Command (headless, Project Default profile):

```
pycharm.sh inspect <project> "Project Default" <out> -format json
```

* IDE: PyCharm 2025.3, build PY-253.28294.336, JetBrains Runtime 21.0.8, Linux
* Scope: `repo/` (HTML, CSS, 10 JavaScript modules, Markdown) and `tests/` + `tools/` (Python + JavaScript)
* Run date: 2026-12-19

## Findings by inspection — game repository (`repo/`)

| Inspection | Before clean-up | After clean-up |
|---|---:|---:|
| `CssNoGenericFontName` | 26 | 0 |
| `CssRedundantUnit` | 1 | 1 |
| `CssUnusedSymbol` | 45 | 45 |
| `ES6MissingAwait` | 1 | 0 |
| `GrazieInspection` | 1 | 1 |
| `GrazieStyle` | 14 | 20 |
| `JSCheckFunctionSignatures` | 19 | 19 |
| `JSJQueryEfficiency` | 14 | 14 |
| `JSUnresolvedReference` | 3 | 0 |
| `JSUnusedGlobalSymbols` | 27 | 27 |
| `JSUnusedLocalSymbols` | 5 | 0 |
| `MarkdownIncorrectTableFormatting` | 9 | 13 |
| `MarkdownUnresolvedFileReference` | 1 | 0 |
| `SpellCheckingInspection` | 20 | 21 |

## Findings — QA harness (`tests/`, `tools/`)

| Inspection | Findings |
|---|---:|
| `JSUnresolvedReference` | 52 |
| `SpellCheckingInspection` | 30 |
| `PyShadowingNamesInspection` | 6 |
| `PyUnusedLocalInspection` | 5 |
| `PyInterpreterInspection` | 4 |
| `JSUnusedGlobalSymbols` | 3 |
| `DuplicatedCode` | 2 |

## Fixed after the first inspection

- `JSUnresolvedReference`: dead `_fresh` read in `js/main.js`; unused `seedCodeOverride` hook in `js/game.js`; `window.webkitAudioContext` access in `js/audio.js`.
- `JSUnusedLocalSymbols`: dead `snap` variable in `js/render.js`; unused `env` / `t` locals in `js/hazards.js`.
- `CssNoGenericFontName`: generic font fallbacks added after `var(--display)` / `var(--mono)` in `css/style.css`.
- `ES6MissingAwait`: `cache.put()` in `sw.js` is now awaited.

## Reviewed and accepted (not defects)

- `CssUnusedSymbol` — classes/ids toggled from JavaScript (`is-lost`, `is-me`, `is-active`).
- `JSUnusedGlobalSymbols` — ES module exports and the `window.__CLOSE_CALL__` QA hooks.
- `JSCheckFunctionSignatures` — PyCharm's Web Audio option-object typing vs. the destructured options object of the `tone()` helper.
- `SpellCheckingInspection` — esports vocabulary (`esports`, `telegraphed`, `graze`, ...).
- `GrazieStyle` / `GrazieInspection` — prose style suggestions in Markdown docs.

After the clean-up the Playwright QA suite was re-run: **59 / 59 checks passed**.
