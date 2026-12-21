# Devpost Submission Copy — Fineprint (English)

**Zyrelyx Global AI Hackathon** · Challenge ID 32231 · solo participant · individual student project

> **Submission status note:** this file is the ready-to-paste submission copy. The working build, live deployment, public source and all documentation are complete. The **technical walkthrough video is not yet recorded** — the shot-by-shot script is in [`DEMO_SCRIPT.md`](DEMO_SCRIPT.md); record it (2–4 min, Public/Unlisted on YouTube) and paste the URL into the Devpost form and into the demo URL field of this file before final submission.

---

## Title

**Fineprint — provenance-locked deal desk for creator sponsorships**

## Tagline (elevator pitch, ≤200 chars)

Paste any brand deal. Five agents read the fine print, tell you what to fix, what to do by when, and seal the proof — before the brand ghosts you.

## Links

- **Live demo:** https://trustdoggy.github.io/Ai-ti/zyrelyx-fineprint/app/
- **Source code (public):** https://github.com/trustdoggy/Ai-ti/tree/gh-pages/zyrelyx-fineprint
- **Architecture & setup summary:** https://github.com/trustdoggy/Ai-ti/blob/gh-pages/zyrelyx-fineprint/docs/ARCHITECTURE.md
- **Demo video (2–4 min, Public/Unlisted):** _to be recorded — see DEMO_SCRIPT.md_
- **Run locally:** `python3 -m http.server 8000 --directory app` → http://127.0.0.1:8000

## Inspiration

I'm a PhD student who started making things with AI — and the moment I posted about it, sponsorship offers started arriving as long email threads with "standard" attachments. The first one I read closely had a perpetual, worldwide license, paid-media rights for free, 12 months of category-wide exclusivity, net-90 payment with no late fee, unlimited revisions, auto-renewal, and a "we can ask you to delete the post anytime" clause — for $1,200. Creators with 10k–200k followers don't have a legal back office, and generic chat assistants will happily summarize a contract *without saying which words they're relying on*. Zyrelyx builds for creator commerce; Fineprint is the back office for the deals those creators sign.

## What it does

Fineprint takes one pasted contract, email thread or brief and runs a five-agent pipeline:

1. **INTAKE — Deal Structurer** builds a structured `DealRecord` (parties, compensation, payment terms, deliverables, deadlines, usage rights, exclusivity, disclosure, termination, renewal, governing terms). **Every field** carries a verbatim quote with character offsets, a confidence score and a status: `extracted`, `assumed`, `missing`, `needs_human`. If the document doesn't say it, it says *missing* — nothing is invented.
2. **COUNSEL — Risk & Redline** evaluates 14 creator-deal rules (R01–R14: perpetual usage, unpriced paid amplification, unlimited secondary use, overbroad exclusivity, net-60/90 or vague/conflicting payment triggers, no late fee, no/low kill fee, unlimited revisions, no approval SLA or late-delay relief, auto-renewal, missing or buried advertising disclosure, unilateral takedown rights, overbroad indemnity). Each finding shows severity, why it matters, a market benchmark, the exact clause, and an English + Korean redline to paste into a reply, plus a three-line negotiation script (must-have / tradeable / walk-away).
3. **SENTINEL — Obligation Planner** turns the terms into absolute dates in your timezone: product receipt → draft → approval SLA → revisions → posting → disclosure check → invoice → payment due → reminders at due, +7, +14 → escalation at +21. It flags contradictions (weekend posting, approval window colliding with posting, net-90, conflicting net terms, missing posting date, impossible schedules). Export `.ics`. Drafts a redline-request email and three overdue follow-ups — **always as `draft`; Fineprint has no send capability; approving records a ledger entry.**
4. **LEDGER — Evidence Sealer** seals the normalized document, deal record, findings, timeline and drafts into a SHA-256 hash chain (WebCrypto). Verify recomputes every link; the tamper demo flips one byte and verification fails at that exact block. Export `bundle.json` and a human-readable `evidence-pack.md`.
5. **AUDITOR — Independent Verifier** checks every quote exists in the whitespace-normalized document (offsets recomputed), enforces rulebook coverage, forbids legal overclaims, detects prompt injection inside the document, and bounces invalid work back to be repaired (up to 2 times, then conservative fallback).

**Demo mode (no key):** the deterministic engine runs everything offline in the browser. **Live LLM mode (BYOK, optional):** any OpenAI-compatible endpoint can enrich extraction and polish redline wording — but only after the guard verifies its quotes exist verbatim, that numbers didn't change and that no overclaim appeared. Failures retry with backoff (429/5xx/timeouts only), trip a circuit breaker, and fall back to deterministic output.

## How we built it

- **Zero-dependency static SPA**: vanilla ES modules + CSS + HTML, no build step, deployed to GitHub Pages so judges can read the source directly.
- **Deterministic multi-agent orchestrator (`STEWARD`)** as an explicit step machine: `normalize → intake → intake.audit → counsel → counsel.audit → sentinel → sentinel.audit → ledger.seal → ledger.verify → done`, with idempotency keys `sha256(run_id|step|input_hash)`, an audit→repair loop capped at 2 repairs with conservative fallback, exponential backoff (300 → 600 → 1200 ms + jitter, max 3) for retryable LLM errors only, a circuit breaker (3 failures → open 5 min → half-open), step/token budgets with graceful stop, localStorage checkpoints after every step with **Resume run**, and an honest trace (measured ms, attempts, repairs, tokens, input/output hashes — no fake metrics).
- **Provenance-locked evidence**: `normalizeDocument` collapses whitespace and strips zero-width characters while keeping an original-offset map; every evidence span is verified by the Auditor before commit; the UI maps spans back to highlight the exact original characters in a document drawer.
- **Untrusted-document security**: regex detectors for instruction override, role change, output forcing, data exfiltration, delimiter escape, HTML-comment instructions and hidden Unicode — reported as flags, never executed. In live mode the document is fenced in `<untrusted_document>` tags after neutralizing closing tags.
- **Creator rulebook** grounded in secondary public sources (US FTC Endorsement Guides 16 CFR Part 255, FTC *Disclosures 101*, Korea Fair Trade Commission 「추천·보증 등에 관한 표시·광고 심사지침」, published creator-contract checklists), with a disclaimer that it is not legal advice.
- **Tests that measure rather than promise**: 167 `node --test` tests (unit, golden, adversarial, chaos), a 12-contract hand-labelled golden set, 8 adversarial documents, 20 LLM chaos scenarios, and a Playwright E2E suite (53 checks, 0 console errors) with screenshots and `qa_report.json`.

## Challenges I ran into

- **Making citations airtight.** Whitespace, newlines and zero-width characters break naive substring matching. I normalized documents while keeping a character map back to the original, then had the Auditor recompute every span. Fields whose quotes cannot be verified are demoted (`rejected`); clause findings that lose their evidence are dropped.
- **Making the LLM an optional guest, not the load-bearing wall.** Deterministic rules must carry the demo without a key, and the LLM must only add value when verifiable. The guard rejects invented quotes, changed numbers, overclaims and attempts to overwrite high-confidence fields — and the chaos suite proves the pipeline still completes under 20 failure modes.
- **Honest date math.** “Within 5 business days of product receipt” has no absolute date. Fineprint marks it `needs_human`, makes the assumption explicit in the timeline, skips weekends and fixed KR/US holidays, and flags collisions like an approval window ending after the posting date.
- **Not letting the UI overstate.** Drafts can only leave `draft` through the Approve button, which appends a `draft.approved` chain entry. Trace timings are real measurements. The golden set is synthetic and the report says so.

## Accomplishments

- Working, live, key-free multi-agent build that runs entirely in the browser.
- 167/167 tests passing; golden set 12/12 exact (fields 96/96, rules TP 46 / FP 0 / FN 0); 8/8 adversarial attacks safely resolved; 20/20 LLM chaos scenarios complete with **0 invalid citations**; E2E 53/53 with 0 console errors.
- A provenance model that structurally limits hallucination: no verified quote, no committed claim.
- A creator-specific rulebook with bilingual redlines and a negotiation script, plus the follow-through: timeline, `.ics`, drafts and tamper-evident evidence.

## What I learned

- Deterministic orchestration plus a strict verification gate is more trustworthy — and more debuggable — than letting a model's prose be the product.
- Boundaries make good features: untrusted-document framing, absence-as-`missing`, human approval gates, and "never send" are design choices that also make a better demo.
- A critic agent that can send work back is only useful if it has hard failure rules and a bounded loop.

## What's next

- More rule packs (music licensing, gaming sponsorships, affiliate programs) and multilingual documents (Korean contracts parsed natively).
- Team workspaces for managers/MCNs with server-side audit logs; optional evidence export to notarization or e-sign services.
- A real-LLM benchmark against human-reviewed contracts to complement the synthetic golden set, and a browser-extension entry point to paste directly from Gmail.

## Built with

HTML5, CSS3, JavaScript (ES Modules, no framework), Web Crypto API (SHA-256), Node.js 20+ (`node --test`), Playwright (E2E, test-only), GitHub Pages, optional OpenAI-compatible Chat Completions API (BYOK: Google AI Studio Gemini / OpenAI / OpenRouter).

## Try it out

1. Open the live demo: https://trustdoggy.github.io/Ai-ti/zyrelyx-fineprint/app/
2. Click **UGC Beauty — risky brand template** → **Run Fineprint**.
3. Walk the tabs: **Trace → Deal Brief (click a citation) → Findings → Timeline (download .ics, approve a draft) → Evidence (Verify integrity, Simulate tampering)**.
4. Try **Gaming gear — balanced sponsorship** (0 findings) and the **Prompt-injection attack** sample.
5. Optional: Settings → Live LLM → enter your own OpenAI-compatible base URL/model/key (kept in sessionStorage only).

## Testing instructions

```bash
cd app && node --test tests/*.test.mjs   # 167 tests
node ../tools/eval.mjs                    # golden evaluation → tools/results/golden_results.json
python3 ../tools/e2e.py                   # Playwright E2E + screenshots
python3 ../tools/build_qa.py              # qa_report.json
```

## Team

Solo participant — individual student project. No company affiliation or company assets are used.

## Disclaimer

Fineprint produces an informational contract review, not legal advice. The hash chain makes after-the-fact edits detectable; it does not by itself create legal effect.
