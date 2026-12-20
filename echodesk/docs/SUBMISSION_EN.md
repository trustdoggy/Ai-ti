# EchoDesk — ContextCon submission copy (English)

Use these blocks for the HackerEarth submission form (Submit Now → select Theme 02) and the GitHub
repository description. Replace the bracketed placeholders with the final URLs.

## Form fields

- **Theme:** 02 · Agentic support — **Never Solve It Twice**
- **Project name:** EchoDesk
- **Tagline:** Support agents that never solve the same issue twice.
- **Team:** solo (1 member)
- **Demo link:** [https://<your-account>.github.io/<repo>/ — the static demo in `docs/index.html`]
- **Repository URL:** [https://github.com/<your-account>/<repo>]
- **Video URL (under 5 minutes):** [public video link — upload `media/echodesk-demo.mp4` (3:58, 1080p; AI-generated English narration + burned-in English captions)]
- **Presentation:** `docs/EchoDesk_ContextCon_pitch_deck.pptx` (8 slides) — also attached to the HackerEarth draft
- **Source code archive:** `downloads/echodesk-contextcon-source.zip` (this repository without `media/`)
- **Architecture diagram:** `docs/architecture.png`
- **Documentation (optional):** README.md (architecture, Meko usage, metrics) + results/report.md

### Short description (≈120 words)

EchoDesk is a multi-agent support desk built on Meko. Triage calls `context_search` before solving. If an
approved shared learning matches the ticket, the resolver applies that fix in one turn and cites the
learning ID in its decision trace. If nothing matches, the resolver drafts from the knowledge base and
escalates to an L2 human — and only after a person approves does the escalation agent keep the fix as a
learning (`memory_add` → `memory_promote`). A knowledge agent replays the weak search with
`selflearning_verify` to prove the gap closed. On a 48-ticket synthetic benchmark (12 issue families × 4
paraphrased variants, including Korean), EchoDesk uses 51% fewer tokens and 75% fewer human escalations
than the same agents without shared memory, reusing a learning on all 36 repeats with equal answer quality.

### Long description (≈330 words)

Support teams handle the same problem again and again: an AI agent resolves an issue, and the fix dies in
that one conversation. The next agent, or the same agent in a new session, works it out from scratch — in
another channel, another language, with a slightly different answer. EchoDesk solves this with collective
memory on Meko's context engine.

Four agents share one Meko datapack (`support-agents`):

- **triage-agent** classifies the ticket and calls `context_search` *before* solving. It reuses only a
  shared, approved learning whose relevance is above the threshold (0.60).
- **resolver-agent** on reuse fetches the full learning with `memory_get_by_id` and applies the approved
  fix in one turn. On a new issue it calls `knowledgebase_search`, drafts a proposed fix from the support
  handbook and escalates.
- **escalation-agent** is the human-in-the-loop gate. When an L2 reviewer approves (optionally editing
  the steps), it calls `memory_add` with the approved steps, aliases and root cause, then `memory_promote`
  to move the learning into the shared collective memory. A rejected review stores nothing.
- **knowledge-agent** closes the self-learning loop with `selflearning_verify`, replaying the weak search
  that triggered the investigation and recording the improvement.

Every turn is saved as a Meko conversation message with `reasoning` and `plan` — Meko's decision traces —
and its cost is attributed with `track_token_usage`. Reports are stored with `artifact_put`. The same
ticket/review/trace tables can live in the datapack's Postgres endpoint (YugabyteDB YSQL); SQLite is used
for the offline demo.

We evaluated on 48 synthetic tickets: 12 issue families × 4 variants (original email, chat paraphrase, a
second customer's email, Korean chat), processed round-robin so repeats arrive after the first fix. Against
a baseline with no shared memory (top-5 KB articles stuffed into every prompt, every ticket escalated),
EchoDesk + Meko used **51.3% fewer tokens** (62,077 vs 127,572), **75% fewer human escalations**
(12 vs 48), and reused a learning on **all 36 repeats** (first-time tickets 1,893 tokens / 3 steps /
1 escalation → repeats 1,093 tokens / 2 steps / 0 escalations), with **equal quality** (1.0 vs 1.0 on a
key-fix-term rubric) and 0 misroutes. 37 automated tests cover the offline Meko-compatible engine, a
spec-faithful fake Meko Cloud MCP endpoint (SSE, session, auth headers, quota errors) with the full pipeline
running over the cloud client, the human-in-the-loop flow, the evaluation and the web API.

### Theme deliverable checklist (Never Solve It Twice → expected outcomes)

| Theme asks for | EchoDesk |
| --- | --- |
| Support agent system (single or multi-agent) connected to Meko | 4 agents + Meko client (MCP); runs on Meko Cloud or the offline LocalMeko engine |
| Synthetic ticket set of 30+ tickets including repeated issues | 48 tickets, 12 families × 4 variants (email / chat / second customer / Korean) in `echo_desk/tickets.py` |
| Comparison of first-time vs repeat resolution: time, tokens, steps | `results/report.md`: 1,893 → 1,093 tokens (−42.2%), 3 → 2 steps (−33.3%), 1 → 0 escalations; baseline on repeats 2,661 tokens / 3 steps / 1 escalation |
| Demo showing an agent reusing a fix another agent learned | T-1001 escalation-agent learning → T-1013 triage + resolver reuse (`docs/index.html` walkthrough; `python -m echo_desk.cli demo`) |
| Human-in-the-loop: only approved fixes saved to memory | Review queue in `serve` UI / CLI `demo --interactive`; reject path stores nothing (tested) |
| Meko at the core: `context_search`, `memory_add`, knowledge base, conversations, learnings, traces | All used (README §3 table, static demo "How Meko is used") |

### Judging criteria mapping

| Criterion (weight) | How EchoDesk addresses it |
| --- | --- |
| **Use of Meko (30%)** | All context parts: conversations + decision traces (`conversation_add_message` with `reasoning`/`plan`), private → shared memory (`memory_add` + `memory_promote`), knowledge base (`knowledgebase_upload_document`/`knowledgebase_search`), artifacts (`artifact_put`), self-learning (`selflearning_status`/`shortfalls`/`verify`), token accounting (`track_token_usage`), datapack management; optional datapack Postgres endpoint (YSQL) for structured data |
| **Impact & usefulness (25%)** | Universal support problem (context silos, repeated tickets); any support team; works across channels and languages (Korean tickets matched to English learnings); human oversight baked in |
| **Technical execution (20%)** | Working demo (static + live UI), clean stdlib Python package, 37 tests incl. fake MCP Cloud server, full pipeline over the cloud client, reproducible eval, MIT license, zero required dependencies |
| **Innovation (15%)** | "Recall before solving → human-approved promotion → verify the gap closed" loop; learnings carry aliases + approved steps and are cited in traces; first-time vs repeat measurement with a no-memory baseline |
| **Presentation (10%)** | Static interactive walkthrough (`docs/index.html`), 3:58 demo video with English captions, architecture diagram (`docs/architecture.png`), pitch deck, README with verified contest facts, report and per-ticket CSV |

## Repository description (GitHub "About")

> EchoDesk — support agents that never solve the same issue twice. Multi-agent support desk on Yugabyte
> Meko: `context_search` before solving, L2-approved shared learnings (`memory_add` → `memory_promote`),
> decision traces, and a self-learning verify loop. ContextCon 2027 · Theme 02 · MIT.

## Facts for judges (short)

- **Run offline, no account:** `python3 -m echo_desk.cli demo` · `python3 -m echo_desk.cli eval` ·
  `python3 -m echo_desk.cli serve` · `python3 -m unittest discover -s tests -t .` (37 tests)
- **Run on Meko Cloud:** `ECHODESK_MEKO_MODE=cloud MEKO_API_KEY=mko_tkn_... python3 -m echo_desk.cli cloud-smoke`
- **Numbers:** 48 tickets; 62,077 vs 127,572 tokens; 12 vs 48 escalations; 36/36 repeats reused;
  quality 1.0 vs 1.0; 51.3% / 75% / −42.2% / −58.9% as above.
- **All data is synthetic** (fictional SaaS "Lumina", synthetic customers and tickets). No personal data.
- **License:** MIT.
