# EchoDesk — support agents that never solve the same issue twice

**ContextCon: Remember Everything** (Yugabyte / Meko on HackerEarth) · **Theme 02 — Agentic support: Never Solve It Twice**
Prize pool **$10,000** · submissions close **2027-01-17 23:59 PT = 2027-01-18 16:59 KST (07:59 UTC)** · 100% online · solo builders welcome · free to enter.

EchoDesk is a multi-agent support desk built on **Meko**, Yugabyte's self-learning context engine.
Every issue resolved by a human becomes a **shared learning** in the Meko datapack. The next agent — in
another session, another agent process, another channel or another language — calls `context_search`
before solving, finds the approved learning, and applies the fix in one turn. Nothing is shared until
an L2 human approves it, and every decision leaves a Meko decision trace.

- **Live demo (GitHub Pages, zero setup):** <https://trustdoggy.github.io/Ai-ti/echodesk/> — same files as [`docs/index.html`](docs/index.html) (reads `docs/data.json`)
- **Demo video (3:58, under 5 minutes):** <https://youtu.be/ozBBaHagYAY>
- **Public source:** <https://github.com/trustdoggy/Ai-ti/tree/gh-pages/echodesk>
- **Live local UI:** `python -m echo_desk.cli serve` → http://127.0.0.1:8000
- **Demo video script (under 5 minutes):** [`docs/DEMO_SCRIPT.md`](docs/DEMO_SCRIPT.md)
- **Submission copy (English):** [`docs/SUBMISSION_EN.md`](docs/SUBMISSION_EN.md)
- **License:** MIT ([`LICENSE`](LICENSE)) · **Tests:** 37 passing (`python -m unittest discover -s tests -t .`)
- **Dependencies:** none for the default path (Python 3.10+ standard library only). `psycopg` is optional for the Meko datapack Postgres endpoint.

---

## 1. Verification of the contest (official pages, checked 2026-12-19)

| Question | Answer | Evidence |
| --- | --- | --- |
| Official page | HackerEarth landing → challenge page | <https://www.hackerearth.com/lp/challenges/contextcon> and <https://www.hackerearth.com/community/challenges/hackathon/contextcon-remember-everything/> (hosted by **YugabyteDB**, presented by Yugabyte) |
| South Korea eligible? | **Yes.** "Developers from anywhere in the world, aged 18 or older. Students, professionals and indie builders are all welcome." No excluded-country list on the challenge page. | Landing FAQ "Who can participate?" |
| Free? | **Yes.** "Does it cost anything? No. The hackathon is free to enter, and you can start on Meko for free." Meko Free plan is $0, no credit card: 5 datapacks, 500 conversation turns, 5,000 memory adds, 500 searches of each type, 5M Workbench tokens, 50 MB storage — a one-time allowance that does not renew (mekodata.ai/pricing; the docs page lists higher figures: 10 datapacks / 1,000 turns / 10,000 adds / 1,000 searches / 10M tokens — either way this project fits comfortably). Additional credits on request via the ContextCon Discord; open-source Meko (Apache-2.0) can also be self-hosted for free. | Landing FAQ "Does it cost anything?"; <https://mekodata.ai/pricing/>; <https://docs.mekodata.ai/reference/mcp-server/#usage-quotas> |
| Offline attendance? | **None.** "Yes. ContextCon is fully virtual, so you can build and submit from anywhere." Final Demo Day is online too. | Landing FAQ "Is the hackathon online?"; timeline |
| Solo allowed? | **Yes.** Teams of 1–4: "Build solo or in a team of up to four people." | Landing FAQ "How big can my team be?"; challenge page "Team size: 1 - 4" |
| Deadline | **2027-01-17 11:59 PM PT** = **2027-01-18 16:59 KST** (07:59 UTC) | Landing timeline "Submissions due · Jan 17, 2027 · 11:59 PM PT"; challenge page shows Nov 7, 2026 – Jan 18, 2027 (Asia/Seoul) |
| Prizes | **$10,000** total: Grand $4,000 · Runner-up $2,500 · Second runner-up $1,500 · Best use of shared memory $1,000 · People's choice $1,000 | Landing "Prizes"; challenge page "Prizes" |
| Judging | Use of Meko 30% · Impact & usefulness 25% · Technical execution 20% · Innovation 15% · Presentation 10% | Challenge page "Judging Criteria" |
| What to submit | Pick 1 of 8 themes · demo video URL (< 5 min) · presentation (upload) · working demo link · public GitHub repository with setup instructions · documentation (optional) | Challenge page "Submission Guide"; landing "Your submission checklist" |
| Registration asks for | Name, email, company, LinkedIn profile, GitHub profile (HackerEarth account needed) | Landing "To register you'll need" |
| Not stated on the page | No separate official rules document or prize-payment method is published on the challenge page (checked 2026-12-19). | — |

**Theme choice:** 02 **Never Solve It Twice** — the best fit for a solo builder: a real, universal problem
(support teams re-solving the same issue), explicit deliverables (a support agent system, 30+ synthetic
tickets with repeats, first-time vs repeat comparison, a demo of an agent reusing another agent's fix,
human-in-the-loop learning) and every judging criterion — including "Best use of shared memory".

---

## 2. What EchoDesk does

```
T-1001 (email)                         T-1013 (chat, 2 days later, paraphrased)
"EU checkout fails with 3DS timeout"   "3DS challenge timing out for EU cards"
        │                                         │
        ▼                                         ▼
 triage-agent  ── context_search ──▶  0.00 memory match, KB matches
   no approved learning ≥ 0.60 → investigate
        │
        ▼
 resolver-agent ── knowledgebase_search ─▶ drafts a fix from the KB, escalates
        │
        ▼
 escalation-agent ── L2 human review ─▶ APPROVED
        │  memory_add  (private learning: approved steps + aliases + root cause)
        │  memory_promote (→ shared collective memory)
        ▼
 knowledge-agent ── selflearning_verify ─▶ replay of the weak search: improved (0.00 → 1.00)
                                                  │
                                                  ▼
                                     triage-agent ── context_search ──▶ 0.88 match, learning mem_… ≥ 0.60 → reuse
                                                  │
                                                  ▼
                                     resolver-agent ── memory_get_by_id ─▶ applies the approved fix in 1 turn
                                                                            0 escalations, no re-diagnosis
```

- **triage-agent** — classifies the ticket, then calls `context_search` *before* solving. It reuses only a
  shared, **approved** learning above the threshold (`0.60` in this build).
- **resolver-agent** — on reuse: `memory_get_by_id` → applies the approved fix and cites the learning ID.
  On investigation: `knowledgebase_search` → drafts a proposed fix from the handbook and escalates.
- **escalation-agent** — the human-in-the-loop gate. After an L2 reviewer approves (optionally editing the
  steps), it calls `memory_add` then `memory_promote` with metadata
  (`kind=learning, status=approved, aliases, steps, approved_by, ticket_id`). A rejected review stores nothing.
- **knowledge-agent** — calls `selflearning_verify` to replay the weak search that triggered the
  investigation and records whether the match improved after the learning was promoted.

Every agent turn is saved with Meko `conversation_add_message` (`reasoning` + `plan` + metadata) and its
cost is recorded with `track_token_usage`, so the Meko portal shows a decision trace for each ticket:
what was retrieved, which learning was used, what the agent was thinking and what it cost.

---

## 3. Quick start (no account, no dependencies)

```bash
cd work/contextcon            # or the repository root
python3 --version             # 3.10+

# 1) Scripted walkthrough: T-1001 first-time → L2 review → learning promoted → T-1013 reused
python3 -m echo_desk.cli demo

# 2) You are the L2 reviewer (approve/reject in the terminal)
python3 -m echo_desk.cli demo --interactive

# 3) 48-ticket evaluation: EchoDesk + Meko vs no-shared-memory baseline
python3 -m echo_desk.cli eval
# → results/eval_results.json, results/eval_summary.csv, results/per_ticket.csv, results/report.md, docs/data.json

# 4) Live local web UI (human-in-the-loop Review queue + decision traces)
python3 -m echo_desk.cli serve      # http://127.0.0.1:8000

# 5) Tests (offline; includes a spec-faithful fake Meko Cloud MCP server)
python3 -m unittest discover -s tests -t .
```

Default engine: **LocalMeko** — an offline SQLite engine that implements the documented Meko MCP tool
contract (`context_search`, `memory_add`, `memory_search`, `memory_get_by_id`, `memory_promote`,
`knowledgebase_search`, `knowledgebase_upload_document`, `conversation_*`, `track_token_usage`,
`artifact_put/get`, `selflearning_*`, `datapack_*`) so the whole product, the tests and the demo run
without an account or network. Default reasoner: **DeterministicReasoner** — an offline, deterministic
stand-in for an LLM that reads the same context blocks an LLM would receive, so prompts are real and
token counts are measured from actual prompt text.

### Static demo page (GitHub Pages)

`docs/index.html` + `docs/data.json` is a self-contained walkthrough (no server): it replays T-1001 →
L2 approval → learning promotion → T-1013 reuse from the real evaluation output, then shows the 48-ticket
results, the Meko tool map and every learning. It is live at
<https://trustdoggy.github.io/Ai-ti/echodesk/> (GitHub Pages, `Ai-ti` repository, `gh-pages` branch, `echodesk/` folder).

### Submission assets

| Asset | Path | Notes |
| --- | --- | --- |
| Demo video (3:58, MP4 1080p) | <https://youtu.be/ozBBaHagYAY> | Under the 5-minute limit. Recorded locally from the real `docs/index.html` output with smooth scrolling and on-screen clicks. English narration is an **AI-generated voice** (Charon); English captions are burned in. Shot list: `docs/DEMO_SCRIPT.md`. The 23MB MP4 and the `media/` build folder are not committed to the public mirror. |
| Architecture diagram (PNG, 2400×1350) | `docs/architecture.png` | Source: `media/architecture.html` (rendered with headless Chromium). |
| Pitch deck (PPTX, 8 slides) | `docs/EchoDesk_ContextCon_pitch_deck.pptx` | Built by `media/build_pptx.py`. |
| Key screenshots | `media/shots/` | Full-page states of the static demo (`full_state0..3.png`) and section captures used in the deck and video. |
| English submission copy | `docs/SUBMISSION_EN.md` | HackerEarth form text, theme checklist, judging mapping. |

---

## 4. Evaluation results (reproducible: `python3 -m echo_desk.cli eval`)

**Dataset:** 48 synthetic tickets = 12 issue families × 4 variants (original email, chat paraphrase,
a second customer's email with different wording, Korean-language chat). Sections: Payments, Billing,
Auth, Data, Email, API, Mobile. Order: round 1 = first encounter of each family (12 tickets), rounds 2–4 =
the paraphrased repeats (36 tickets). The 12 families:

| # | Family | KB article |
| --- | --- | --- |
| 1 | EU checkout fails with 3DS timeout | `kb_psd2_sca_retry.md` |
| 2 | Duplicate card charge for one invoice | `kb_refund_policy.md` |
| 3 | EU 14-day withdrawal refund request | `kb_refund_policy.md` |
| 4 | SAML SSO fails: signature / certificate error | `kb_sso_saml_setup.md` |
| 5 | Entra ID SSO returns "invalid scoped entity" | `kb_sso_saml_setup.md` |
| 6 | Team invitation link expired | `kb_invite_2fa.md` |
| 7 | Lost 2FA device — account recovery | `kb_invite_2fa.md` |
| 8 | CSV import shows garbled characters (encoding) | `kb_export_limits.md` |
| 9 | Export truncated: only 10,000 rows | `kb_export_limits.md` |
| 10 | Notification emails go to spam — DKIM not aligned | `kb_email_delivery.md` |
| 11 | API returns 429 Too Many Requests during burst | `kb_api_rate_limits.md` |
| 12 | Mobile app: edits overwritten after offline sync conflict | `kb_mobile_sync.md` |

**Arms.** Both arms use the same deterministic reasoner, the same prompts and the same tickets.

- **Baseline (no shared memory):** every ticket is handled from scratch; the top-5 knowledge-base
  articles (full text) are stuffed into the resolver prompt; every ticket is escalated to a human.
- **EchoDesk + Meko:** `context_search` before solving, reuse of approved shared learnings, escalation
  only for genuinely new issues; approved fixes are stored and promoted as learnings.

**Headline numbers** (from `results/eval_results.json`, generated by the offline engine):

| Metric | EchoDesk + Meko | Baseline (no shared memory) | Change |
| --- | ---: | ---: | ---: |
| Tickets resolved / correct | 48 / 48 | 48 / 48 | — |
| Avg quality (key fix terms in the resolution, 0–1) | 1.000 | 1.000 | equal |
| **Total tokens** | **62,077** | **127,572** | **−51.3%** |
| Avg tokens / ticket | 1,293.3 | 2,657.8 | −51.3% |
| **Avg steps / ticket** (agent turns with a model call) | **2.25** | **3.00** | **−25.0%** |
| Avg retrieval / memory tool calls / ticket | 2.75 | 0.00 | — |
| **Human escalations (L2)** | **12** | **48** | **−75.0%** |
| Reused shared learnings | 36 (75.0% of all tickets) | 0 | — |

**First-time vs repeat resolution (Meko arm):**

| Metric | First-time (12) | Repeat (36) | Repeat vs first-time |
| --- | ---: | ---: | ---: |
| Avg tokens / ticket | 1,892.7 | 1,093.5 | **−42.2%** |
| Avg steps / ticket | 3.0 | 2.0 | −33.3% |
| Escalations | 12 | 0 | −100% |
| Reused learnings | 0 | 36 | — |
| Avg quality | 1.0 | 1.0 | — |

**Same repeat tickets, Meko vs baseline:** avg tokens 1,093.5 vs 2,661.3 (**−58.9%**), avg steps 2.0 vs 3.0
(−33.3%), escalations 0 vs 36 (−100%), quality 1.0 vs 1.0.
**Baseline on repeats vs its own first-timers:** tokens −0.5% (no improvement without shared memory).

**Self-learning loop in the same run:** 48 `context_search` calls logged — 35 high, 4 mid, 9 low
shared-memory matches; the low/mid first-time searches created an `add_context` to-do, and every
first-time search was replayed with `selflearning_verify` after its learning was promoted
(e.g. `improved: 0.0 → 1.0`). Datapack contents after the run: 12 memories (all 12 promoted to shared),
10 knowledge documents, 108 conversations, 108 token-usage records, 2 artifacts
(`resolution_report.md`, `learnings_export.json`).

### Methodology and honest limits of these numbers

- **Tokens** use a deterministic counter applied identically to both arms (≈1 token per English
  word/punctuation and per Hangul syllable; a conservative estimate). When an OpenAI-compatible model is
  configured, the provider's real `usage` replaces the estimate (see §5). The comparison's point is the
  *difference*: baseline prompts stuff five full KB articles; Meko recomputes only the ticket + the compact
  learning. The context window saved is what the judge can verify from the prompt text in the trace.
- **Steps** = agent turns that call the reasoning model (triage, resolver, escalation note, review note).
  `tool_calls` = Meko retrieval/memory tool calls (`context_search`, `knowledgebase_search`,
  `memory_get_by_id`, `memory_add`, `memory_promote`, `selflearning_verify`).
- **Time:** in the offline engine wall-clock time is dominated by local SQLite retrieval (tens of ms per
  ticket) rather than model calls, so it is not a meaningful speed comparison; `latency_ms` is recorded per
  ticket and becomes real model latency with a configured LLM endpoint.
- **Quality** is a rubric over each family's key fix terms in the final resolution (0–1); the
  human-approved fix is used in both arms, so quality stays equal while work drops.
- **LocalMeko retrieval** is a transparent weighted term-coverage score with light stemming and a small
  support-desk synonym lexicon (so paraphrases and Korean queries meet English learnings offline). Meko
  Cloud replaces this with Meko's own semantic + keyword ranking — the agent code is identical.
- **What is not verified live:** no Meko Cloud account or API key was created while building this
  (registration/final submission were out of scope). The cloud client is implemented against the Meko
  docs and tested against a spec-faithful fake MCP endpoint (`tests/fake_mcp.py`), including
  `Authorization: Bearer …` + `User-Agent` headers, the `Mcp-Session-Id` flow, SSE response parsing,
  tool error and `free_tier_limit_reached` handling, and a full pipeline run over the cloud client.
  Run `python3 -m echo_desk.cli cloud-smoke` with a real key to verify the live connection before submission
  (see §5).

---

## 5. Meko Cloud mode and other adapters

```bash
export ECHODESK_MEKO_MODE=cloud        # explicit; local is the default
export MEKO_API_KEY=mko_tkn_...        # Meko portal → Settings → API Keys (free plan, no card)
# optional:
# export MEKO_MCP_URL=https://mcp.mekodata.ai/mcp     (default)
# export ECHODESK_LLM_BASE_URL=https://api.openai.com/v1
# export ECHODESK_LLM_API_KEY=...  ECHODESK_LLM_MODEL=gpt-...
# export MEKO_PG_DSN=postgresql://db_<datapack>:<pw>@<host>:5433/<account>_<datapack>   (datapack Postgres endpoint)

python3 -m echo_desk.cli cloud-smoke   # health → datapack → upload KB → T-1001 → learning promoted → T-1013 reused
python3 -m echo_desk.cli seed          # only create the datapack + upload the KB to Meko Cloud
python3 -m echo_desk.cli status
```

- **MCP endpoint:** `https://mcp.mekodata.ai/mcp` (Streamable HTTP, JSON-RPC 2.0, JSON or SSE responses).
  Every request sends `Authorization: Bearer <key>` and a `User-Agent` (both required by Meko).
- **Tools called** (argument names follow <https://docs.mekodata.ai/reference/mcp-server/>): `datapack_create`,
  `datapack_list`, `datapack_describe`, `context_search`, `memory_add`, `memory_search`, `memory_get_by_id`,
  `memory_promote`, `knowledgebase_upload_document` (presigned-URL flow), `knowledgebase_document_status`,
  `knowledgebase_search`, `conversation_create`, `conversation_add_message`, `conversation_get`,
  `conversation_list`, `track_token_usage`, `artifact_put`, `artifact_get`, `selflearning_status`,
  `selflearning_shortfalls`, `selflearning_verify`.
- **Free-plan fit:** one datapack (`support-agents`), 10 KB documents, 108 conversation turns, 12 memory
  adds, 48 context searches, 12 knowledge-base searches and 12 verify replays for the full 48-ticket run —
  inside the Free allowance on the pricing page (5 datapacks, 500 turns, 5,000 memory adds, 500 searches
  of each type, 5M Workbench tokens, 50 MB storage; one-time, no card) and on the larger figures in the
  docs (10 datapacks, 1,000 turns, 10,000 adds, 1,000 searches, 10M tokens). If credits run out, request
  more in the ContextCon Discord channel as the challenge page says.
- **Postgres inside the context:** structured tickets, L2 reviews and the trace ledger can live in the
  datapack's own **Postgres endpoint (YugabyteDB YSQL)** instead of SQLite — set `MEKO_PG_DSN`; the schema
  is in [`sql/schema.sql`](sql/schema.sql) (`echodesk` creates the same `ed_tickets`, `ed_reviews`,
  `ed_traces` tables automatically). Requires `pip install 'echodesk[postgres]'` (psycopg).
- **LLM adapter:** `OpenAICompatibleReasoner` posts the same chat prompts to any OpenAI-compatible
  `/chat/completions` endpoint and uses the provider's `usage` for token accounting. With no keys, the
  offline `DeterministicReasoner` is used.
- **Offline/other env vars:** `ECHODESK_DB` (LocalMeko SQLite path, default `~/.echodesk/echodesk.sqlite3`),
  `ECHODESK_STORE_DB` (app store SQLite path, default `~/.echodesk/app.sqlite3`).

---

## 6. Architecture

```
                         ┌──────────────────────────── MCP tools/call (SSE/JSON) ───────────────────────────┐
  tickets / reviews /    │                                                                                  ▼
  trace ledger       ┌───┴─────────────┐   ┌──────────────────────────────┐      ┌──────────────────────────────────┐
  (SQLite or Meko    │  EchoDesk agents │   │  Meko Cloud MCP endpoint       │      │  Meko datapack  support-agents     │
   datapack Postgres │  triage-agent    │──▶│  https://mcp.mekodata.ai/mcp  │─────▶│  Conversations + decision traces   │
   endpoint, YSQL)   │  resolver-agent  │   │  (Authorization: Bearer + UA)  │      │  Memory: private → promoted → shared│
                     │  escalation-agent│   └──────────────────────────────┘      │  Knowledge base: 10 handbook docs  │
                     │  knowledge-agent │                                          │  Artifacts: reports, learnings     │
                     └───────┬──────────┘   ┌──────────────────────────────┐      │  Self-learning: to-dos, replays   │
                             │              │  LocalMeko (offline, SQLite)   │      │  Postgres endpoint (YSQL, optional)│
                             │              │  same tool contract, for tests │      └──────────────────────────────────┘
                             │              │  and the zero-account demo     │
                     ┌───────┴──────────┐   └──────────────────────────────┘
                     │ Reasoner adapter │
                     │ DeterministicReasoner (offline) | OpenAICompatible (any chat model)
                     └──────────────────┘
```

### Project layout

```text
work/contextcon/
├── README.md                     this file
├── LICENSE                       MIT (© 2026 이명호 / Kyle Lee)
├── pyproject.toml                package metadata (no required dependencies)
├── 제출초안.md                    Korean submission draft + verification evidence + remaining user steps
├── docs/
│   ├── index.html                static interactive demo (GitHub Pages ready)
│   ├── data.json                 real output of `python -m echo_desk.cli eval`
│   ├── DEMO_SCRIPT.md            under-5-minute demo video script (shot by shot)
│   └── SUBMISSION_EN.md          English copy for the submission form / repo description
├── echo_desk/
│   ├── models.py                 Ticket, Hit, ContextResult, TraceEvent, ReviewItem, TicketOutcome
│   ├── llm.py                    token counter, DeterministicReasoner, OpenAICompatibleReasoner, prompt helpers
│   ├── kb.py                     10-document synthetic support handbook (Lumina)
│   ├── tickets.py                12 families × 4 variants = 48 tickets + L2 ground-truth reviewer + rubric
│   ├── store.py                  SQLiteStore / PostgresStore: tickets, reviews, trace ledger
│   ├── agents.py                 EchoDeskPipeline (triage → resolver → escalation/human review → knowledge)
│   ├── eval.py                   baseline arm, Meko arm, metrics, report writers, docs/data.json builder
│   ├── server.py                 standard-library live web UI + JSON API
│   ├── cli.py                    demo | eval | serve | ask | seed | status | cloud-smoke
│   └── meko/
│       ├── base.py               MekoClient interface + response normalisers
│       ├── local.py              LocalMeko: SQLite offline engine implementing the Meko tool contract
│       └── cloud.py              CloudMekoClient: MCP Streamable HTTP (JSON-RPC, SSE, session, quota errors)
├── web/index.html                live UI (served by `serve`)
├── sql/schema.sql                Postgres (YSQL) tables for the datapack Postgres endpoint
├── results/                      eval_results.json · eval_summary.csv · per_ticket.csv · report.md
└── tests/                        37 tests (unittest): local engine, fake MCP cloud, pipeline, eval, server, llm, dataset
```

### Tests (`python3 -m unittest discover -s tests -t .` — 37 tests)

| File | What it covers |
| --- | --- |
| `test_local_meko.py` | datapack create/list/describe, KB upload/search, memory visibility & promotion, `context_search` buckets + search log, conversations + seed idempotency, token usage, content-addressed artifacts, `selflearning_verify` improvement, relevance on paraphrase/Korean |
| `test_mcp_cloud.py` | `CloudMekoClient` against a stateful fake MCP server: `initialize` over SSE + `Mcp-Session-Id`, required headers, argument mapping, JSON-RPC error, `isError`, `free_tier_limit_reached` → `MekoQuotaError`, and the **whole pipeline on the cloud client** (T-1001 → learning promoted → T-1013 reused) |
| `test_pipeline.py` | KB seeding, human-in-the-loop first-time flow (nothing stored before approval), approval → `memory_add` + `memory_promote` + `selflearning_verify`, reuse on paraphrase, reject path stores nothing, custom human-edited steps, full 48-ticket run with zero misroutes |
| `test_eval.py` | 48 tickets × 2 arms, stage counts, escalation/reuse counts, token & step reductions, quality equality, per-ticket consistency |
| `test_server.py` | live HTTP API: `/api/state`, handle → pending review → approve → learning → reuse, skip resolved, reset, 404s; index page |
| `test_llm.py` | token counter, JSON parsing, deterministic classify/resolve, review note, OpenAI-compatible env config |
| `test_tickets_kb.py` | dataset shape (12 × 4, Korean variants, ordering), KB coverage, rubric/L2 reviewer |

---

## 7. Submission checklist mapping (ContextCon, Theme 02)

| Requirement | Status | Where |
| --- | --- | --- |
| Theme selected: **02 · Agentic support — Never Solve It Twice** | ✅ | this README; `docs/SUBMISSION_EN.md` |
| Working demo / live demo link | ✅ <https://trustdoggy.github.io/Ai-ti/echodesk/> | `docs/index.html` + `docs/data.json` |
| Public GitHub repository with setup instructions | ✅ <https://github.com/trustdoggy/Ai-ti/tree/gh-pages/echodesk> | this README §3 |
| Recorded demo video, under 5 minutes | ✅ <https://youtu.be/ozBBaHagYAY> (3:58; AI voice Charon + burned-in English captions) | script: `docs/DEMO_SCRIPT.md` |
| Presentation (upload) | ✅ `docs/EchoDesk_ContextCon_pitch_deck.pptx` (8 slides) | — |
| Documentation (optional): architecture, Meko usage, token/relevance metrics | ✅ | README §4–§6; `results/report.md` |
| Required deliverables of the theme: support agent system, 30+ synthetic tickets with repeats, first-time vs repeat comparison (time, tokens, steps), reuse demo, human-in-the-loop | ✅ | `echo_desk/`, `results/`, `docs/index.html` |
| Meko Cloud live run (for screenshots / real traces) | ⏳ `python3 -m echo_desk.cli cloud-smoke` with a free Meko API key | README §5 |

## 8. License

MIT — see [`LICENSE`](LICENSE).
