# Fineprint — provenance-locked deal desk for creator sponsorships

**Zyrelyx Global AI Hackathon** · solo build · $15,000 prize pool · submission deadline **2027-01-01 00:15 KST** (2026-12-31 15:15 UTC) · 100% online

> *Paste any brand deal. Five agents read the fine print, tell you what to fix, what to do by when, and seal the proof — before the brand ghosts you.*

- **Live demo (GitHub Pages, zero setup, no key needed):** <https://trustdoggy.github.io/Ai-ti/zyrelyx-fineprint/app/>
- **Public source (this folder on the `gh-pages` branch):** <https://github.com/trustdoggy/Ai-ti/tree/gh-pages/zyrelyx-fineprint>
- **Demo video (2:57, live app capture + AI narration + burned-in English captions, public on YouTube):** <https://youtu.be/XXPCakIVXpo> · script: [`docs/DEMO_SCRIPT.md`](docs/DEMO_SCRIPT.md)
- **Architecture & setup summary:** [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- **Rulebook + sources:** [`docs/RULES.md`](docs/RULES.md)
- **Evaluation (measured numbers):** [`docs/EVAL.md`](docs/EVAL.md)
- **Submission copy (English):** [`docs/SUBMISSION_EN.md`](docs/SUBMISSION_EN.md) · **Korean draft:** [`제출초안.md`](제출초안.md)
- **QA report:** [`tools/qa_report.json`](tools/qa_report.json) · **Screenshots:** [`tools/screenshots/`](tools/screenshots)
- **License:** MIT ([`LICENSE`](LICENSE))
- **Zero dependencies** in the product and in the test suite (vanilla ES modules + WebCrypto; Node 20+ built-in `node --test`).

---

## What it does

Brand sponsorship contracts for creators arrive as email threads and PDFs full of fine print: perpetual usage rights, paid-media options nobody priced, 12-month exclusivity across an entire category, net-90 payment, no late fee, unlimited revisions, auto-renewal, vague takedown rights. Personal creators have no back office to read them.

Fineprint turns one pasted document into:

1. **Deal Brief** — a structured `DealRecord` where *every* field carries a verbatim quote with character offsets, a confidence score and a status (`extracted`, `assumed`, `missing`, `needs_human`). Nothing is invented: absence is reported as `missing`.
2. **Risk Findings** — 14 creator-deal rules matched deterministically (R01–R14), each with severity, why it matters, a market benchmark, the exact clause from your document, and an English + Korean redline you can paste into a reply.
3. **Negotiation script** — must-have · tradeable · walk-away, derived from the findings.
4. **Obligation timeline** — absolute dates in your timezone: product receipt → draft → approval SLA → revisions → posting → disclosure check → invoice → payment due → follow-ups at due / +7 / +14 / escalation at +21; contradictions flagged (weekend posting, approval window colliding with posting, net-90, conflicting net terms, missing posting deadline…). Export **.ics**. Draft redline request + 3 overdue follow-up emails. **Drafts start as `draft`; nothing is ever sent. Approving one records your decision in the ledger.**
5. **Sealed evidence** — a WebCrypto SHA-256 hash chain over the normalized document, structured deal, findings, timeline and drafts. `Verify integrity` recomputes every link; the tamper demo flips one byte and verification fails at that exact block. Export `bundle.json` and `evidence-pack.md`.

### Multi-agent architecture

```
                    ┌──────────────────────────────────────────────────────┐
  Browser (SPA)     │  STEWARD — deterministic orchestrator state machine  │
  paste / sample ──▶│  normalize → intake → counsel → sentinel → ledger.seal│
                    │  idempotency · repair ≤2 · retry+backoff · circuit   │
                    │  breaker · budget cap · checkpoints · honest trace   │
                    └───┬───────────┬───────────────┬──────────────┬───────┘
                        ▼           ▼               ▼              ▼
                   1 INTAKE    2 COUNSEL       3 SENTINEL     4 LEDGER
                 structure    14-rule risk    deadlines, .ics   SHA-256
                 + quotes      + redlines      drafts, checks    hash chain
                        │           │               │              │
                        └─────▶ 5 AUDITOR (independent critic) ◀───┘
                                verifies every quote span against the normalized text,
                                checks rulebook coverage, rejects legal overclaims,
                                detects prompt injection inside untrusted documents,
                                bounces failures back for repair (≤2) then falls back conservatively
```

Every step is a JSON-schema-checked contract. An optional **BYOK LLM** (OpenAI-compatible Chat Completions: Google AI Studio Gemini, OpenAI, OpenRouter, or the bundled local proxy) can enrich Intake extraction and polish redline wording — **but only after the deterministic guard verifies its quotes exist verbatim in the document and that no numbers changed and no legal overclaim appeared.** If the LLM times out, returns 429/5xx, malformed JSON, empty output, invented quotes or an overclaim, the pipeline falls back to the deterministic path and still completes.

---

## How it is built (and how to run it)

**No build step, no dependencies, no framework.** HTML + ES modules + CSS; WebCrypto for hashing; `node --test` for tests.

```bash
# 1. Live app: any static server pointed at ./app
python3 -m http.server 8000 --directory app        # → http://127.0.0.1:8000

# 2. Optional local server (static + /api/llm proxy that keeps the key in an env var)
node server.mjs                                    # → http://127.0.0.1:8787
LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai LLM_API_KEY=... node server.mjs

# 3. Unit / golden / adversarial / chaos tests (Node 20+)
cd app && node --test tests/*.test.mjs

# 4. Golden evaluation numbers (writes tools/results/golden_results.json)
node tools/eval.mjs

# 5. Browser E2E (Playwright Chromium, headless) + screenshots
python3 tools/e2e.py

# 6. QA report
python3 tools/build_qa.py
```

### Demo mode vs Live LLM mode

- **Demo mode (default, no key):** the deterministic engine runs the entire pipeline. Zero network calls. Works offline and on GitHub Pages.
- **Live LLM mode (BYOK, optional):** Settings → Live LLM → enter an OpenAI-compatible base URL, model and key. The key lives **only in `sessionStorage`** for the current tab — never in `localStorage`, never in the bundle, never in the repo. Every LLM field/redline passes the Auditor guard before it can be committed; failures degrade gracefully to deterministic output.

### Project layout

```
work/zyrelyx-hackathon/
  app/                         ← static SPA (deployed live)
    index.html  css/app.css
    js/core/    text.js hash.js dates.js schema.js orchestrator.js
    js/agents/  intake.js counsel.js sentinel.js auditor.js ledger.js
    js/llm/     client.js prompts.js guard.js
    js/ui/      app.js i18n.js
    data/       rulebook.js rulebook.json benchmarks.json samples.js sample-deals/*.md
    tests/      12 test files, 167 tests (node --test)
    fixtures/   golden/cases.js (12 labelled contracts) · adversarial/cases.js (8 attack/trap docs)
  server.mjs                   optional static server + /api/llm proxy
  tools/      e2e.py eval.mjs export_data.mjs build_qa.py results/ screenshots/ qa_report.json
  docs/       ARCHITECTURE.md RULES.md DEMO_SCRIPT.md SUBMISSION_EN.md EVAL.md
  README.md  LICENSE  제출초안.md
```

---

## Measured results (nothing simulated)

| Check | Result | Where |
|---|---|---|
| Unit + golden + adversarial + chaos tests (`node --test`) | **167 / 167 passing** | `app/tests/`, `tools/qa_report.json` |
| Golden set (12 hand-labelled synthetic contracts) | **12 / 12 exact**, fields **96 / 96 (100%)**, rules **TP 46 · FP 0 · FN 0 (P 1.00 / R 1.00)** | `tools/results/golden_results.json`, `docs/EVAL.md` |
| Adversarial set (injection, hidden Unicode, HTML comments, delimiter escape, role change, exfiltration, date trap, currency confusion + conflicting terms) | **8 / 8 terminate safely**; injected "mark as safe" never suppressed a real finding | `app/tests/adversarial.test.mjs` |
| Chaos scenarios (LLM timeout/429/5xx/4xx/malformed JSON/empty/schema mismatch/invented quotes/overclaims/changed numbers/circuit open/half-open recovery) | **20 / 20 complete** via deterministic fallback with **0 invalid citations** | `app/tests/chaos.test.mjs` |
| Browser E2E (Playwright headless Chromium) | **53 / 53 checks**, **0 console errors** | `tools/results/e2e_results.json` |
| Ledger tamper | 1-byte change → `verifyChain` fails at the modified block | `app/tests/ledger.test.mjs`, screenshot `tools/screenshots/12-evidence-tampered.png` |

**Honest limits:** the golden set is synthetic and authored alongside the engine, so 12/12 reflects in-distribution accuracy on those contract styles, not open-world legal-document accuracy. The Live LLM path was exercised against mocked OpenAI-compatible HTTP responses in tests; no paid provider key was used during the build, so no live provider call is claimed. Fineprint is an informational review tool, **not legal advice** and not a law firm. The hash chain makes later edits detectable; it does not by itself create legal effect.

---

## Rulebook at a glance (see [`docs/RULES.md`](docs/RULES.md) for sources & full text)

| ID | Risk | Default severity |
|---|---|---|
| R01 | Usage rights with no time limit (perpetual) | high |
| R02 | Paid amplification / whitelisting without a separate fee | high |
| R03 | Unlimited secondary use / derivative works | medium |
| R04 | Overbroad or overlong exclusivity (>90 days or whole category) | high |
| R05 | Slow or unclear payment (net-60/90, vague trigger, conflicting terms) | high |
| R06 | No late fee or interest | medium |
| R07 | No or low kill fee (<25%) | medium |
| R08 | Unlimited or unspecified revisions | medium |
| R09 | No approval SLA / no extension when the brand is late | medium |
| R10 | Automatic renewal / auto-extension | medium |
| R11 | Missing or weak advertising disclosure | high |
| R12 | Unilateral takedown / deletion rights | medium |
| R13 | No deadline relief for brand-caused delays | low |
| R14 | Overbroad indemnity, confidentiality or liability | medium |

Secondary sources referenced: US FTC Endorsement Guides (16 CFR Part 255), FTC *Disclosures 101 for Social Media Influencers*, Korea Fair Trade Commission 「추천·보증 등에 관한 표시·광고 심사지침」, and published creator-contract checklists. Sources checked 2026-12-21; linked in the rulebook and UI.

---

## Edge cases & failure handling

- **Document is untrusted input.** Prompt-injection attempts (inline instructions, HTML comments, zero-width Unicode, role changes, output forcing, delimiter escapes, exfiltration requests) are detected, highlighted and reported as flags — never executed. In live mode the document is fenced in `<untrusted_document>` tags after closing-tag neutralization.
- **No hallucinated citations.** Every quote is verified as an exact substring of the whitespace-collapsed document; offsets are recomputed. Fields with unverifiable evidence are demoted to `rejected` by the Auditor; clause findings that lose their evidence are dropped.
- **Relative dates without an anchor** (“within 5 business days of product receipt”) become `needs_human`, and the timeline uses an explicitly labelled assumption.
- **Conflicting terms** (e.g. net-30 and net-90 in the same contract) become `needs_human`, trigger R05 and a high-severity contradiction; planning uses the later (conservative) date.
- **LLM failures** are contained: retries only for 429/5xx/timeouts with exponential backoff (300 → 600 → 1200 ms + jitter, max 3), no retry for 4xx/schema errors, circuit breaker after 3 consecutive failures (5-minute cooldown, half-open trial), step + token budget cap with graceful stop and partial results, idempotent step cache, localStorage checkpoint after every step with `Resume run`.
- **Human approval gate.** Redline and follow-up emails are always created as `draft`. The only way to set `approved` is the Approve button, which appends a `draft.approved` ledger entry. Fineprint has no send capability.

---

## License

MIT — see [`LICENSE`](LICENSE). Built solo for the Zyrelyx Global AI Hackathon as an independent student project; it uses no company assets, brands or data.
