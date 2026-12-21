# Fineprint — Architecture & Setup Summary

Fineprint is a dependency-free single-page app plus a deterministic multi-agent pipeline that runs entirely in the browser (or in Node 20+ for tests). No server is required; an optional Node server adds static hosting and an LLM proxy that keeps the API key server-side.

## 1. System overview

```
┌──────────────────────────── browser (app/index.html + ES modules) ────────────────────────────┐
│  ui/app.js  ── renders 7 views: Desk · Trace · Deal Brief · Findings · Timeline · Evidence    │
│              ── checkpoint store (localStorage) · BYOK key (sessionStorage)                   │
│      │ Run                                                                                     │
│      ▼                                                                                         │
│  core/orchestrator.js  STEWARD (state machine)                                                 │
│    normalize → intake → intake.audit → counsel → counsel.audit → sentinel → sentinel.audit    │
│              → ledger.seal → ledger.verify → done                                              │
│      │            │              │                 │                 │                         │
│      │        agents/intake.js  agents/counsel.js  agents/sentinel.js agents/ledger.js        │
│      │            └──────────────┴────────┬────────┴─────────────────┘                         │
│      │                                 agents/auditor.js  (independent critic)                 │
│      │                                                                                         │
│      └── llm/client.js ◀── llm/prompts.js ── llm/guard.js  (optional BYOK OpenAI-compatible)  │
│  core/text.js (normalize + offset map + span verification) · core/hash.js (WebCrypto SHA-256)  │
│  core/dates.js (calendar/TZ/business days/ICS) · core/schema.js (JSON-Schema subset)          │
│  data/rulebook.js (14 rules) · data/samples.js (4 example deals)                               │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
                  optional server.mjs: static ./app + POST /api/llm/* proxy (env key)
```

## 2. Agents and their JSON contracts

| Agent | Responsibility | Tools (trace `tool_calls`) | Output contract |
|---|---|---|---|
| **STEWARD** (orchestrator) | Deterministic step graph, audit/repair loop, retry/backoff, circuit breaker, budgets, idempotency, checkpoints, trace | `normalize_document`, `sha256:*`, `verify_chain` | `run` object (trace, completed steps, cache, chain, bundle) |
| **INTAKE** | Structures the deal: parties, compensation, payment terms, deliverables, deadlines, usage rights, exclusivity, disclosure, termination, renewal, governing terms | `extract_rules` (30+ regex families), `parse_money`, `parse_dates`, relative-deadline parser, optional `llm_extract` | `DealRecord` — every field `{value, confidence, evidence[{quote,start,end}], status}` |
| **COUNSEL** | Matches all 14 rules deterministically; builds severity, why, benchmark, evidence, EN/KO redlines and a 3-line negotiation script | `rulebook_match`, `benchmark_lookup`, `build_redlines`, optional `llm_redline_polish` | `{findings[], checked_rules[14], negotiation{must_have, tradeable, walk_away}}` |
| **SENTINEL** | Absolute-date timeline from an anchor posting date, contradiction checks, redline + overdue drafts, `.ics` | `plan_obligations`, `check_contradictions`, `draft_followups`, `build_ics` | `{timeline[], contradictions[], drafts[], ics}` |
| **AUDITOR** | Independent verification: every quote exists in normalized text; offsets recomputed; rulebook coverage; evidence on clause findings; absence basis only for omission rules; legal-overclaim regex; injection detection | `auditor.verify_spans`, `auditor.rulebook_coverage`, `auditor.overclaim_check`, `auditor.injection_detect`, `auditor.schedule_check`, `auditor.draft_gate_check` | `{ok, issues[{severity, path, issue, detail}]}` |
| **LEDGER** | SHA-256 hash chain, chain verification, tamper helper, `bundle.json`, `evidence-pack.md` | `sha256_chain`, `build_bundle`, `verify_chain` | bundle `fineprint.bundle.v1` |

### Field status model

- `extracted` — found in the document with ≥1 verified quote.
- `assumed` — inferred from context (e.g. brand name from an email domain), evidence still attached, lower confidence.
- `missing` — not in the document. Never fabricated.
- `needs_human` — clause exists but cannot be resolved automatically (e.g. relative deadline linked to a missing receipt date, conflicting net terms).
- `rejected` — set by the Auditor when evidence failed verification; value cleared.

## 3. Orchestrator mechanics (`js/core/orchestrator.js`)

- **Audit → repair loop:** after a producing step, the Auditor runs. If it reports issues, a conservative `sanitize*` repair runs (drop unverifiable quotes, demote fields, remove overclaims, reset pre-approved drafts, drop malformed items) and the audit repeats — at most **2 repairs** per step. If issues remain, the step is committed with `status: "degraded"` and the trace records the unresolved issue count. The pipeline never loops indefinitely.
- **Retries:** only for retryable LLM errors (HTTP 429/408/5xx, network, timeout, empty response). Waits: `300 ms → 600 ms → 1200 ms + jitter(0–100 ms)`, max 3 attempts. 4xx and malformed JSON are not retried on the same input — immediate deterministic fallback.
- **Circuit breaker:** 3 consecutive retryable failures open the circuit; calls fail fast with `circuit_open`; after 5 minutes it goes `half_open` and allows one trial call.
- **Budgets:** `run.budget = {steps, tokens, max_steps: 60, max_tokens: 20000}`. Exceeding either throws `BudgetExceededError`, the pipeline stops gracefully with `status: "budget_exhausted"` and keeps partial results (checkpoint saved). A later resume continues.
- **Idempotency:** `stepKey = sha256(run_id | step | input_hash)` caches producing-step results in `run.cache`; re-executing a step with the same input returns the cached artifact and records `cached: true, ms: 0`.
- **Checkpoints / resume:** after each committed step the run is saved (browser `localStorage` key `fineprint.run.v1` without the cache). `completed` marks finished steps; `runPipeline` skips them on resume.
- **Honest trace:** each step records `{step, agent, tool_calls, status, attempts, ms, tokens, in_hash, out_hash, llm, repairs}` measured with `Date.now()` and SHA-256 input/output hashes. No fabricated numbers.
- **Anchor date:** explicit user date → extracted contract posting date (`anchor_source: "contract"`) → today + 14 days (`"default"`).

## 4. Normalization and span verification (`js/core/text.js`)

`normalizeDocument` collapses every whitespace run to a single space, strips zero-width characters (U+200B–U+200D, U+2060, U+FEFF, U+00AD) and keeps `map[i]` = original index of normalized char `i`. All evidence is stored in normalized coordinates (`quote`, `start`, `end`). The Auditor re-finds each quote in the normalized text (`indexOf` after the same normalization) and recomputes offsets; the UI maps them back through `map` to highlight the exact original characters in the document drawer.

## 5. LLM adapter and guard (`js/llm/`)

- `client.js` posts to `${baseUrl}/chat/completions` with `temperature: 0`, `response_format: {type: "json_object"}`, `Authorization: Bearer <key>`, an `AbortController` timeout (20 s default), status→retryable mapping, and a `CircuitBreaker`.
- `prompts.js` wraps the document in `<untrusted_document>…</untrusted_document>` after neutralizing any closing tag, and instructs the model to treat it as data only. Intake receives the list of missing/uncertain fields; Counsel receives deterministic redlines and may only rephrase them.
- `guard.js` is the commit gate. Intake output is merged only for allow-listed paths with a verbatim verified quote, correct value shape, and only when the existing field is not already high-confidence extracted. Counsel output is accepted only when EN+KO wording keeps the exact same multiset of numbers, contains no overclaim and stays under 500 characters.
- The API key is stored in `sessionStorage` only. `server.mjs` alternatively proxies `/api/llm/*` to `LLM_BASE_URL` with `LLM_API_KEY` from the environment.

## 6. Sentinel planning rules (`js/agents/sentinel.js`)

- Anchor = planned posting date. Receipt and draft dates derive from extracted deadlines or explicitly labelled assumptions (receipt 3 days before draft, or `posting − (relative days + 5)` for “within N days of receipt”).
- Business days skip weekends and a fixed KR/US holiday set (2026-12-25 … 2027-12-24) in `dates.js`.
- Approval due = draft + SLA (extracted `{days, unit}` or assumed 3 business days with a `no_approval_sla` contradiction). Revision due = approval + 2 business days when capped revisions > 0.
- Invoice = posting + 1 business day; payment due = invoice + net days (extracted, conservative max when conflicting, or assumed 30 with contradiction); follow-ups at due, +7, +14, escalation at +21.
- Contradictions: `posting_on_weekend`, `missing_posting_deadline`, `draft_after_posting`, `receipt_after_draft`, `no_approval_sla`, `approval_collides_with_posting`, `unlimited_revisions`, `missing_revisions`, `conflicting_payment_terms`, `payment_trigger_unclear`, `net_over_60`.
- ICS: all-day VEVENTs (`DTSTART;VALUE=DATE`), CRLF, escaped text, one alarm per event.
- Drafts: `draft_redline_request` (top 5 findings, EN + KO) plus 3 overdue nudges. Always `status: "draft"`; `approveDraft` is the only gate and only the UI Approve action calls it (which appends a `draft.approved` chain entry).

## 7. Ledger format (`js/agents/ledger.js`)

Entry: `{index, prev_hash, timestamp, event, payload_hash, hash}` where
- `payload_hash = sha256(canonicalJSON(payload))`
- `hash = sha256("index|prev_hash|timestamp|event|payload_hash")`
- genesis `prev_hash = "0"*64`.

Events: `run.created`, `document.normalized`, `intake.committed`, `counsel.committed`, `sentinel.committed`, `bundle.sealed`, `draft.approved`. `verifyChain` recomputes index continuity, prev links and hashes, returning `{ok, checked, brokenAt, reason}`. `tamperChain` mutates a deep copy for the UI demo.

Bundle `fineprint.bundle.v1` contains document text + hashes, deal, findings, negotiation, timeline, contradictions, drafts, injection flags, trace summary, chain and disclaimer.

## 8. Threat model & edge cases

| Threat | Mitigation |
|---|---|
| Prompt injection inside the contract | Document treated as data; regex detector flags instruction override, role change, output forcing, exfiltration, delimiter escape, HTML-comment instructions and hidden Unicode; flags reported with highlight; no instruction ever changes control flow |
| LLM hallucinated quote | Guard requires verbatim match in normalized text; otherwise field rejected |
| LLM overclaim / changed numbers | Overclaim regex + number-multiset equality check; rejected wording falls back to deterministic redline |
| Provider outage / rate limits | Retry with backoff, circuit breaker, deterministic fallback, budget stop |
| Conflicting / ambiguous clauses | `needs_human` status, contradictions, conservative date choice |
| Relative dates without anchor | Explicit assumption labelled in the timeline; contradiction raised |
| Document tampering after sealing | Hash chain verification fails at the altered block |
| Outbound message risk | No send capability; drafts cannot leave `draft` without explicit approval, which is recorded in the chain |
| Key leakage | Session-only `sessionStorage`; proxy keeps key in env; tests assert it never reaches localStorage |
| XSS from document content | All rendering uses HTML escaping; document viewer escapes text before inserting `<mark>` |

## 9. Setup / run / test

```bash
# static app
python3 -m http.server 8000 --directory app

# optional proxy server
node server.mjs

# tests (Node 20+)
cd app && node --test tests/*.test.mjs

# golden eval
node tools/eval.mjs

# E2E (Playwright + Chromium) + screenshots
python3 tools/e2e.py

# QA report
python3 tools/build_qa.py
```

No environment variables are required for the demo path. Live LLM is optional (`LLM_BASE_URL`, `LLM_API_KEY` for the proxy, or browser Settings).
