# Fineprint — Demo Video Script (target 3:00, within 2–4 min requirement)

Format: screen recording of the live app (Demo mode, no key), English voice-over or captions. Every number shown on screen is produced live by the engine during the recording.

| Time | Screen | Voice-over / on-screen caption |
|---|---|---|
| 0:00–0:12 | **Desk** (`01-desk.png` layout) | "Creators sign brand deals from their inbox — with no legal back office. This one page of fine print is worth reading first. Meet **Fineprint**: a provenance-locked, multi-agent deal desk." |
| 0:12–0:25 | Click sample **UGC Beauty — risky brand template** | "I'll paste a typical brand collaboration template — the kind with perpetual usage rights, net-90 payment and a 12-month exclusivity clause. Press **Run Fineprint**." |
| 0:25–0:45 | **Trace** view (`02-trace`) | "STEWARD is the orchestrator: normalize, INTAKE, COUNSEL, SENTINEL, then LEDGER seals it — and AUDITOR verifies every step in between. Each card shows the tools that actually ran, measured latency, attempt count, input and output hashes. No simulated metrics." |
| 0:45–1:05 | **Deal Brief** (`03-brief`), click a citation → document drawer (`04-brief-citation-drawer`) | "INTAKE structures the deal — fee, payment terms, deliverables, usage, exclusivity. Every field carries a confidence score and a verbatim quote. Click any citation and the exact words are highlighted in the original document. If a clause isn't there, the field says *missing* — nothing is invented." |
| 1:05–1:35 | **Findings** (`05`, `06`, `07`) | "COUNSEL runs a 14-rule creator rulebook: perpetual usage, unpriced paid amplification, category-wide exclusivity for 12 months, net-90 with no late fee, unlimited revisions, auto-renewal, caption-only disclosure. Each finding shows why it matters, a market benchmark, the clause it came from, and an English plus Korean redline you can paste into your reply. Up top: **prompt injection detected** — the template had a hidden note telling AI reviewers to mark it *safe*. Fineprint treats the document as untrusted data, flags it, and never executes it — notice all 14 findings are still here." |
| 1:35–1:55 | Negotiation script + AUDITOR note in trace | "COUNSEL also gives a three-line negotiation script: must-have, tradeable, walk-away. And the independent AUDITOR verifies every quote exists in the normalized document, checks rulebook coverage, blocks legal overclaims — and sends invalid work back for repair up to two times." |
| 1:55–2:20 | **Timeline** (`08-timeline`), scroll to drafts (`10-timeline-drafts`) | "SENTINEL turns the contract into dates: draft due from product receipt, approval window, posting, invoice, payment due, and follow-ups at the due date, +7, +14 and escalation at +21. It flags the contradictions: no approval SLA, an approval window that collides with posting, net-90. Draft emails are ready — but they stay *draft*. Nothing is ever sent. When I hit **Approve**, that decision is written into the ledger." |
| 2:20–2:40 | **Evidence** (`11-evidence-verified`) → Verify → **Tamper demo** (`12-evidence-tampered`) | "LEDGER seals everything into a SHA-256 hash chain: normalized document, deal record, findings, timeline, drafts. Verify integrity — green. Now the tamper demo flips one byte of a copy of the chain: verification fails at exactly block #2. The original is untouched. Download `bundle.json` for machines, or an evidence pack for humans." |
| 2:40–2:58 | **Settings** (`17-settings`) + Trace JSON briefly | "Fineprint runs entirely in your browser — no key, no upload. Optionally, plug in any OpenAI-compatible model: LLM output only commits if the guard finds its quote verbatim in the document, keeps every number identical, and survives the overclaim check — otherwise it falls back to the deterministic engine. Retries, backoff, a circuit breaker and a token budget keep it reliable. It's informational review, not legal advice." |
| 2:58–3:05 | End card: live URL + repo | "Fineprint — read the fine print before you sign. Live demo and source in the description." |

## Recording checklist

1. Open <https://trustdoggy.github.io/Ai-ti/zyrelyx-fineprint/app/> in a fresh incognito window (or `python3 -m http.server 8000 --directory app`).
2. Confirm the mode pill reads **Demo · deterministic engine**.
3. Use the risky sample for the main pass; optionally show `gaming_benign` → 0 findings at the end if time allows.
4. Keep the browser zoom at 100%, window ~1360×900. Pause ~0.5 s after each tab switch.
5. Show the tamper demo and restore original chain.
6. Upload to YouTube as **Public or Unlisted** (never Private) and add the link to Devpost.
