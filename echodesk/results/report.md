# EchoDesk evaluation report

Generated: 2026-12-20T03:55:13+00:00 · Engine: LocalMeko (offline Meko-compatible engine) · Tickets: 48 (12 families x 4 variants)

Both arms use the same deterministic offline reasoner, the same prompts, and the same 48 synthetic tickets.
The baseline uses no shared memory and stuffs the top-5 knowledge-base articles into every prompt. The Meko arm calls `context_search` before solving, reuses approved shared learnings, and only escalates genuinely new issues.

## Overall

| Metric | EchoDesk + Meko | Baseline (no shared memory) | Change |
| --- | ---: | ---: | ---: |
| Tickets | 48 | 48 | |
| Resolved | 48 | 48 | |
| Correct (quality >= 0.8) | 48 | 48 | |
| Avg quality score | 1.0 | 1.0 | |
| Total tokens | 62,077 | 127,572 | 51.3% |
| Avg tokens / ticket | 1293.3 | 2657.8 | 51.3% |
| Avg steps / ticket | 2.25 | 3.0 | 25.0% |
| Avg retrieval tool calls / ticket | 2.75 | 0.0 | |
| Escalations to a human (L2) | 12 | 48 | 75.0% |
| Reused shared learnings | 36 (75.0%) | 0 | |

## First-time vs repeat resolution (Meko arm)

| Metric | First-time (ticket 1 of each family) | Repeat (paraphrased / Korean variants) | Repeat vs first-time |
| --- | ---: | ---: | ---: |
| Tickets | 12 | 36 | |
| Avg tokens / ticket | 1892.7 | 1093.5 | 42.2% |
| Avg steps / ticket | 3.0 | 2.0 | 33.3% |
| Escalations | 12 | 0 | 100.0% |
| Reused learnings | 0 | 36 | |
| Avg quality | 1.0 | 1.0 | |

## Repeat tickets: Meko vs baseline (same paraphrased / Korean tickets)

| Metric | EchoDesk + Meko (repeat) | Baseline (repeat) | Change |
| --- | ---: | ---: | ---: |
| Avg tokens / ticket | 1093.5 | 2661.3 | 58.9% |
| Avg steps / ticket | 2.0 | 3.0 | 33.3% |
| Escalations | 0 | 36 | 100.0% |
| Avg quality | 1.0 | 1.0 | |

## Baseline repeats vs first-time (no memory = no improvement)

- Baseline repeat tokens vs baseline first-time tokens: -0.5%
- Baseline repeat steps vs baseline first-time steps: 0.0%

## Notes on the numbers

- Tokens are counted with the same deterministic estimate in both arms (about 1 token per English word/punctuation and per Hangul syllable); when an OpenAI-compatible model is configured (`ECHODESK_LLM_BASE_URL`, `ECHODESK_LLM_API_KEY`, `ECHODESK_LLM_MODEL`), the provider's `usage` numbers replace the estimate.
- Time: in the offline engine, wall-clock time is dominated by local SQLite retrieval (tens of milliseconds per ticket) rather than model calls, so it is not a meaningful speed comparison. `latency_ms` is still recorded per ticket (and is real model latency when an LLM endpoint is configured). The meaningful work/time proxies here are agent turns (`steps`), retrieval tool calls and tokens.
- Quality is a rubric over each family's key fix terms in the final resolution text (0-1). Both arms reach the same quality because the human-approved fix is used in both.
- `steps` = agent turns with a reasoning-model call; `tool_calls` = Meko retrieval/memory tool calls (context_search, knowledgebase_search, memory_get_by_id, memory_add, memory_promote, selflearning_verify).
