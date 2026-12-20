# EchoDesk — demo video script (target 4:15, hard limit 5:00)

ContextCon submission requires a **recorded demo video walkthrough, under 5 minutes**. Record your own
screen + voice (English recommended; captions in English). No third-party music or marks. 1080p.
Show **real running output** — the static demo page (`docs/index.html`, hosted on GitHub Pages) or the
live UI (`python -m echo_desk.cli serve` → http://127.0.0.1:8000). The numbers below match
`results/eval_results.json` (re-run `python -m echo_desk.cli eval` first so the page is fresh).

| Time | On screen | Say / show |
| --- | --- | --- |
| **0:00–0:20** | Static demo page, hero section. | "Support teams solve the same problems again and again. A fix resolved in one conversation dies there — the next agent starts from zero. EchoDesk is a multi-agent support desk built on Meko, Yugabyte's context engine, where one agent's fix becomes every agent's answer." |
| **0:20–0:40** | Scroll through the three cards ("Recall before solving / Learn from people / Prove it"). | "Three rules: search collective memory before solving; only a human-approved fix is shared; and the self-learning loop proves the weak search is now fixed. Every step runs on Meko's MCP tools." |
| **0:40–1:00** | Click **Run T-1001**. Show ticket card (email, Marta, Poland: EU checkout fails with 3DS timeout) and the triage event. | "Ticket T-1001 is the first report of this issue. Triage classifies it as Payments and calls `context_search` before diagnosing. Shared-memory match: zero — no learning exists yet. Overall context is high because the handbook has a runbook, but no *approved learning* matched, so it investigates." |
| **1:00–1:25** | Scroll the retrieved context grid (memory / knowledge base / conversations, scores). Show resolver event. | "Here is the retrieval behind the decision: Meko `context_search` searched memory, the knowledge base and past conversations in one call. The resolver calls `knowledgebase_search`, drafts a proposed fix from the L1 runbook and — because this is new — escalates to L2." |
| **1:25–1:50** | Show the **L2 review queue** card, then click **Approve as L2 & promote learning**. | "Nothing is shared until a person approves. I'm the L2 specialist: I confirm the verified fix. The escalation agent calls `memory_add` with the approved steps, aliases, root cause and approver, then `memory_promote` to move it into shared collective memory." |
| **1:50–2:10** | Show the learning card and **verify_gap** event. | "The knowledge agent closes the loop: `selflearning_verify` replays the weak search that started the investigation — improved, from 0.0 to 1.0. The learning is now a shared memory any agent can recall." |
| **2:10–2:40** | Click **Run T-1013**. Show the ticket ("3DS challenge timing out for EU cards", chat, different customer) and the triage event (shared-memory match 0.88 → reuse). | "The next day, a different customer on chat describes the same problem in different words. Triage calls `context_search` before solving — and this time the shared-memory match is 0.88. Above the 0.60 threshold, so: reuse." |
| **2:40–3:00** | Show the resolver event and the resolution box. | "The resolver fetches the full learning with `memory_get_by_id` and applies the approved fix in one turn. No re-diagnosis, no escalation, and the decision trace cites the learning ID — and the agent's reasoning and plan are saved in Meko." |
| **3:00–3:25** | Scroll to **Results** KPIs and charts. | "Across 48 tickets — 12 issue families, each repeated four times as email, chat, a different customer and Korean — EchoDesk uses 51 percent fewer tokens than the same agents without shared memory, takes 75 percent fewer human escalations, and reuses a learning on all 36 repeats: 36 of 36. Quality stays equal, because both arms use the human-approved fix." |
| **3:25–3:45** | Show the first-time vs repeat tables. | "Breaking it down: first-time tickets average 1,893 tokens and three steps with one escalation. Repeats average 1,093 tokens and two steps, zero escalations — 42 percent fewer tokens than first-time, and 59 percent fewer than the baseline on the same repeat tickets. Without memory, the baseline gets no better on repeats at all." |
| **3:45–4:05** | Scroll to **How EchoDesk uses Meko** and **Architecture**. | "Every part of Meko is used: context search, memory add and promote, knowledge base, conversations as decision traces, token tracking, artifacts, and the self-learning status, shortfalls and verify tools. Structured tickets and reviews can live in the datapack's own Postgres endpoint. 37 tests cover the local engine, a spec-faithful fake Meko Cloud MCP endpoint, and the full pipeline." |
| **4:05–4:15** | Static page footer / README on GitHub. | "EchoDesk: never solve the same issue twice. All code is MIT-licensed; the repo has setup steps and a cloud smoke test with a free Meko API key. Thanks!" |

## Checklist before recording

1. `python3 -m echo_desk.cli eval` (refreshes `docs/data.json` and `results/`).
2. Open `docs/index.html` via GitHub Pages (or `python3 -m http.server` inside `docs/`).
3. If you want to show a real Meko Cloud trace: get a free Meko API key, run
   `python3 -m echo_desk.cli cloud-smoke`, and screen-record the Meko portal trace view
   (datapack `support-agents` → Conversations / Traces). Add that shot after 0:40 if you have it.
4. Keep under 5:00 (aim for 4:15). Upload as **public** (e.g. YouTube unlisted is not "public" — check
   the submission form wording; a public YouTube/Drive link is safest).
5. Put the URL into the submission form's **Video URL** field.

## Fallback narration (45 seconds) if you need a shorter cut

"Support teams re-solve the same issue every day because each agent starts from zero. EchoDesk, built on
Meko's context engine, searches shared memory before solving. A new issue is escalated to an L2 human;
only after approval does the escalation agent save it with memory_add and promote it with memory_promote
as a shared learning. The next ticket — even paraphrased or in Korean — matches that learning and is
resolved in one turn with a full decision trace. On 48 tickets, EchoDesk uses 51 percent fewer tokens and
75 percent fewer human escalations, reusing a learning on all 36 repeats, with equal quality. 37 tests,
MIT license, and a free Meko cloud smoke test are in the repository."
