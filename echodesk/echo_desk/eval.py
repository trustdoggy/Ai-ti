"""Evaluation harness: Meko arm vs. no-shared-memory baseline on 48 tickets.

Both arms use the same deterministic reasoner, the same prompts and the same
synthetic ticket set (12 families x 4 paraphrased variants). The baseline arm
runs the classic approach: no shared memory, and every ticket is handled from
scratch with the top-5 knowledge-base articles stuffed into the prompt. The Meko
arm searches collective memory first (context_search), reuses approved learnings,
and only escalates genuinely new issues.

Outputs
  results/eval_results.json   full results + per-ticket rows
  results/per_ticket.csv      one row per ticket per arm
  results/eval_summary.csv    metric table
  results/report.md           human-readable report
  docs/data.json              data behind the static demo page (docs/index.html)
"""

from __future__ import annotations

import csv
import json
import os
from dataclasses import asdict
from datetime import datetime, timezone
from typing import Any

from .agents import (
    DATAPACK_NAME,
    EchoDeskPipeline,
    PipelineConfig,
    ReviewDecision,
    ScriptedReviewer,
    _TicketRun,
    build_classify_request,
    build_resolve_request,
    build_review_request,
)
from .kb import all_kb_documents
from .llm import DeterministicReasoner, Reasoner, Timed
from .meko import LocalMeko, normalize_results, relevance
from .models import Ticket, TicketOutcome
from .store import SQLiteStore
from .tickets import FAMILIES, generate_tickets, quality_rubric, scripted_l2_review

STUFFED_DOCS = 5
PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


# ---------------------------------------------------------------------------
# Baseline arm (no shared memory, context stuffing)
# ---------------------------------------------------------------------------


def evaluate_baseline(
    tickets: list[Ticket],
    reasoner: Reasoner,
    kb_docs: dict[str, str] | None = None,
    stuffed_docs: int = STUFFED_DOCS,
) -> list[TicketOutcome]:
    kb_docs = kb_docs or dict(all_kb_documents())
    reviewer = ScriptedReviewer()
    outcomes: list[TicketOutcome] = []
    for ticket in tickets:
        run = _TicketRun(ticket=ticket)
        query = f"{ticket.subject} {ticket.body}"

        # 1. classify (identical prompt to the Meko arm's triage turn)
        with Timed() as t:
            cls_llm = reasoner.complete(build_classify_request(ticket))
        cls = cls_llm.json()
        run.llm_calls += 1
        run.input_tokens += cls_llm.input_tokens
        run.output_tokens += cls_llm.output_tokens
        run.latency_ms += t.ms

        # 2. retrieve the top-N KB articles and stuff their full text into the prompt
        scored = sorted(
            ((relevance(query, text), name, text) for name, text in kb_docs.items()),
            key=lambda item: item[0],
            reverse=True,
        )
        top = scored[:stuffed_docs]
        blocks = [
            {"source": "knowledge_base", "id": name, "text": text, "score": score, "metadata": {"filename": name}}
            for score, name, text in top
        ]
        request = build_resolve_request(
            ticket,
            blocks,
            "Knowledge-base articles selected for this ticket (full text stuffed into the prompt; no shared memory):",
            0.72,
        )
        with Timed() as t:
            llm = reasoner.complete(request)
        parsed = llm.json()
        run.llm_calls += 1
        run.input_tokens += llm.input_tokens
        run.output_tokens += llm.output_tokens
        run.latency_ms += t.ms

        # 3. escalate to L2 (every ticket is "new" without shared memory) and send the verified fix
        decision: ReviewDecision = reviewer(ticket, None)  # type: ignore[arg-type]
        approved_steps = list(decision.steps)
        with Timed() as t:
            note_llm = reasoner.complete(build_review_request(ticket, decision, approved_steps))
        run.llm_calls += 1
        run.input_tokens += note_llm.input_tokens
        run.output_tokens += note_llm.output_tokens
        run.latency_ms += t.ms
        run.escalations += 1
        numbered = "\n".join(f"{i}. {s}" for i, s in enumerate(approved_steps, 1))
        resolution = f"{decision.title} — L2 approved fix:\n{numbered}"
        quality = quality_rubric(resolution, ticket.family_id)
        outcomes.append(
            TicketOutcome(
                ticket_id=ticket.id,
                family_id=ticket.family_id,
                arm="baseline",
                stage="first_time" if ticket.variant == 0 else "repeat",
                resolved=True,
                reused=False,
                quality=quality,
                steps=run.llm_calls,
                tool_calls=0,
                input_tokens=run.input_tokens,
                output_tokens=run.output_tokens,
                total_tokens=run.total_tokens,
                escalations=run.escalations,
                latency_ms=round(run.latency_ms, 3),
                learning_id="",
                review_id="",
                events=[],
            )
        )
    return outcomes


# ---------------------------------------------------------------------------
# Meko arm
# ---------------------------------------------------------------------------


def evaluate_meko(
    tickets: list[Ticket],
    reasoner: Reasoner,
    pipeline: EchoDeskPipeline | None = None,
    auto_approve: bool = True,
) -> tuple[list[TicketOutcome], EchoDeskPipeline]:
    if pipeline is None:
        meko = LocalMeko(":memory:")
        store = SQLiteStore(":memory:")
        pipeline = EchoDeskPipeline.bootstrap(meko, store, reasoner)
    reviewer = ScriptedReviewer() if auto_approve else None
    outcomes: list[TicketOutcome] = []
    for ticket in tickets:
        outcomes.append(pipeline.handle_ticket(ticket, reviewer=reviewer))
    return outcomes, pipeline


# ---------------------------------------------------------------------------
# Metrics
# ---------------------------------------------------------------------------


def _agg(rows: list[TicketOutcome]) -> dict[str, Any]:
    n = len(rows)
    if n == 0:
        return {
            "tickets": 0, "resolved": 0, "correct": 0, "avg_quality": 0.0, "total_tokens": 0,
            "avg_tokens": 0.0, "avg_input_tokens": 0.0, "avg_output_tokens": 0.0, "total_steps": 0,
            "avg_steps": 0.0, "avg_tool_calls": 0.0, "escalations": 0, "escalation_rate": 0.0,
            "reused": 0, "reuse_rate": 0.0, "total_latency_ms": 0.0, "avg_latency_ms": 0.0,
        }
    total_tokens = sum(r.total_tokens for r in rows)
    total_steps = sum(r.steps for r in rows)
    escalations = sum(r.escalations for r in rows)
    reused = sum(1 for r in rows if r.reused)
    resolved = sum(1 for r in rows if r.resolved)
    correct = sum(1 for r in rows if r.correct)
    return {
        "tickets": n,
        "resolved": resolved,
        "correct": correct,
        "avg_quality": round(sum(r.quality for r in rows) / n, 3),
        "total_tokens": total_tokens,
        "avg_tokens": round(total_tokens / n, 1),
        "avg_input_tokens": round(sum(r.input_tokens for r in rows) / n, 1),
        "avg_output_tokens": round(sum(r.output_tokens for r in rows) / n, 1),
        "total_steps": total_steps,
        "avg_steps": round(total_steps / n, 2),
        "avg_tool_calls": round(sum(r.tool_calls for r in rows) / n, 2),
        "escalations": escalations,
        "escalation_rate": round(escalations / n, 3),
        "reused": reused,
        "reuse_rate": round(reused / n, 3),
        "total_latency_ms": round(sum(r.latency_ms for r in rows), 2),
        "avg_latency_ms": round(sum(r.latency_ms for r in rows) / n, 2),
    }


def summarize(outcomes: list[TicketOutcome]) -> dict[str, Any]:
    overall = _agg(outcomes)
    by_stage = {
        "first_time": _agg([o for o in outcomes if o.stage == "first_time"]),
        "repeat": _agg([o for o in outcomes if o.stage == "repeat"]),
    }
    by_arm = {"overall": overall, "by_stage": by_stage}
    return by_arm


def _pct_reduction(base: float, new: float) -> float | None:
    if base <= 0:
        return None
    return round((1 - new / base) * 100, 1)


def compare(meko_summary: dict[str, Any], baseline_summary: dict[str, Any]) -> dict[str, Any]:
    m = meko_summary["overall"]
    b = baseline_summary["overall"]
    mf, mr = meko_summary["by_stage"]["first_time"], meko_summary["by_stage"]["repeat"]
    bf, br = baseline_summary["by_stage"]["first_time"], baseline_summary["by_stage"]["repeat"]
    return {
        "total_token_reduction_pct": _pct_reduction(b["total_tokens"], m["total_tokens"]),
        "avg_token_reduction_pct": _pct_reduction(b["avg_tokens"], m["avg_tokens"]),
        "avg_step_reduction_pct": _pct_reduction(b["avg_steps"], m["avg_steps"]),
        "escalation_reduction_pct": _pct_reduction(b["escalations"], m["escalations"]),
        "quality": {"meko_avg_quality": m["avg_quality"], "baseline_avg_quality": b["avg_quality"]},
        "meko_repeat_vs_first_time": {
            "token_reduction_pct": _pct_reduction(mf["avg_tokens"], mr["avg_tokens"]),
            "step_reduction_pct": _pct_reduction(mf["avg_steps"], mr["avg_steps"]),
            "escalation_reduction_pct": _pct_reduction(mf["escalations"], mr["escalations"]),
        },
        "meko_repeat_vs_baseline_repeat": {
            "token_reduction_pct": _pct_reduction(br["avg_tokens"], mr["avg_tokens"]),
            "step_reduction_pct": _pct_reduction(br["avg_steps"], mr["avg_steps"]),
            "escalation_reduction_pct": _pct_reduction(br["escalations"], mr["escalations"]),
        },
        "baseline_repeat_vs_first_time": {
            "token_reduction_pct": _pct_reduction(bf["avg_tokens"], br["avg_tokens"]),
            "step_reduction_pct": _pct_reduction(bf["avg_steps"], br["avg_steps"]),
        },
    }


# ---------------------------------------------------------------------------
# Output writers
# ---------------------------------------------------------------------------


def _per_ticket_row(o: TicketOutcome) -> dict[str, Any]:
    return {
        "arm": o.arm,
        "ticket_id": o.ticket_id,
        "family_id": o.family_id,
        "stage": o.stage,
        "reused": o.reused,
        "resolved": o.resolved,
        "correct": o.correct,
        "quality": o.quality,
        "steps": o.steps,
        "tool_calls": o.tool_calls,
        "input_tokens": o.input_tokens,
        "output_tokens": o.output_tokens,
        "total_tokens": o.total_tokens,
        "escalations": o.escalations,
        "latency_ms": o.latency_ms,
        "learning_id": o.learning_id,
        "review_id": o.review_id,
    }


def _compact_trace(outcome: TicketOutcome, ticket: Ticket, max_text: int = 500) -> dict[str, Any]:
    """Strip a ticket's trace down to what the static demo page displays."""
    events = []
    for evt in outcome.events:
        details = json.loads(json.dumps(evt.details, ensure_ascii=False, default=str))
        ctx = details.get("context_search")
        if isinstance(ctx, dict):
            for bucket in ("memory", "knowledge_base", "conversation"):
                for hit in ctx.get(bucket, [])[:4]:
                    if isinstance(hit.get("text"), str):
                        hit["text"] = hit["text"][:max_text]
        events.append(
            {
                "seq": evt.seq,
                "agent": evt.agent,
                "action": evt.action,
                "summary": evt.summary,
                "input_tokens": evt.input_tokens,
                "output_tokens": evt.output_tokens,
                "latency_ms": evt.latency_ms,
                "tool_calls": evt.tool_calls,
                "details": details,
            }
        )
    return {
        "ticket": ticket.as_dict(),
        "outcome": _per_ticket_row(outcome),
        "events": events,
    }


def _learnings_from_meko(meko: LocalMeko, datapack_id: str) -> list[dict[str, Any]]:
    hits = normalize_results(
        meko.memory_search(query="Learning approved fix", datapack_id=datapack_id, agent_id="", limit=100),
        "memory",
    )
    out: list[dict[str, Any]] = []
    for h in hits:
        meta = h.metadata or {}
        if meta.get("kind") != "learning":
            continue
        out.append(
            {
                "memory_id": h.id,
                "title": meta.get("issue_signature") or (h.text.splitlines()[0] if h.text else ""),
                "text": h.text,
                "aliases": meta.get("aliases", []),
                "ticket_id": meta.get("ticket_id", ""),
                "approved_by": meta.get("approved_by", ""),
                "promoted": h.metadata.get("promoted", True),
                "score": h.score,
            }
        )
    return out


def build_docs_payload(
    tickets_meko: list[Ticket],
    meko_outcomes: list[TicketOutcome],
    baseline_outcomes: list[TicketOutcome],
    meko_summary: dict[str, Any],
    baseline_summary: dict[str, Any],
    comparison: dict[str, Any],
    pipeline: EchoDeskPipeline,
    meko: LocalMeko,
    first_id: str = "T-1001",
    repeat_id: str = "T-1013",
) -> dict[str, Any]:
    by_id = {t.id: t for t in tickets_meko}
    out_by_id = {o.ticket_id: o for o in meko_outcomes}
    demo: dict[str, Any] = {}
    for key, tid in (("first_time", first_id), ("repeat", repeat_id)):
        if tid in out_by_id:
            demo[key] = _compact_trace(out_by_id[tid], by_id[tid])
    reviews = pipeline.store.list_reviews()
    payload = {
        "meta": {
            "project": "EchoDesk — Never Solve It Twice",
            "theme": "02 · Agentic support — Never Solve It Twice",
            "event": "ContextCon: Remember Everything (Yugabyte / Meko on HackerEarth)",
            "prize_pool_usd": 10000,
            "deadline_kst": "2027-01-18 16:59",
            "generated_at": _now(),
            "engine": "LocalMeko (offline Meko-compatible engine)" if meko.mode == "local" else "Meko Cloud",
            "datapack": DATAPACK_NAME,
            "tickets": len(tickets_meko),
            "families": len(FAMILIES),
            "reuse_threshold": pipeline.config.reuse_threshold,
            "stuffed_docs_baseline": STUFFED_DOCS,
        },
        "summary": {"meko": meko_summary, "baseline": baseline_summary, "comparison": comparison},
        "demo": demo,
        "learnings": _learnings_from_meko(meko, pipeline.datapack_id),
        "reviews": [r.as_dict() for r in reviews],
        "selflearning": _safe_selflearning_status(meko, pipeline.datapack_id),
        "families": [
            {
                "family_id": f.family_id,
                "category": f.category,
                "title": f.title,
                "kb_doc": f.kb_doc,
                "tickets": [t.id for t in tickets_meko if t.family_id == f.family_id],
            }
            for f in FAMILIES
        ],
        "kb_docs": [
            {"filename": name, "chars": len(text), "words": len(text.split())} for name, text in all_kb_documents()
        ],
        "per_ticket": [_per_ticket_row(o) for o in meko_outcomes] + [_per_ticket_row(o) for o in baseline_outcomes],
    }
    return payload


def _safe_selflearning_status(meko: LocalMeko, datapack_id: str) -> dict[str, Any]:
    try:
        return meko.selflearning_status(datapack_id)
    except Exception:  # pragma: no cover
        return {}


def _safe_datapack_describe(meko: LocalMeko, datapack_id: str) -> dict[str, Any]:
    try:
        d = meko.datapack_describe(datapack_id)
        return {k: d.get(k) for k in ("name", "memory_count", "collective_memory_count", "knowledge_count", "conversation_count", "token_usage_events", "artifact_count") if k in d}
    except Exception:  # pragma: no cover
        return {}


def _write_csv(path: str, rows: list[dict[str, Any]], fieldnames: list[str]) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(fh, fieldnames=fieldnames)
        writer.writeheader()
        for row in rows:
            writer.writerow({k: row.get(k, "") for k in fieldnames})


def _render_report(result: dict[str, Any]) -> str:
    m = result["summary"]["meko"]
    b = result["summary"]["baseline"]
    c = result["summary"]["comparison"]
    mo, bo = m["overall"], b["overall"]
    mf, mr = m["by_stage"]["first_time"], m["by_stage"]["repeat"]
    bf, br = b["by_stage"]["first_time"], b["by_stage"]["repeat"]
    lines: list[str] = []
    lines.append("# EchoDesk evaluation report")
    lines.append("")
    lines.append(f"Generated: {result['generated_at']} · Engine: {result['config']['engine']} · Tickets: {result['config']['tickets']} ({result['config']['families']} families x 4 variants)")
    lines.append("")
    lines.append("Both arms use the same deterministic offline reasoner, the same prompts, and the same 48 synthetic tickets.")
    lines.append("The baseline uses no shared memory and stuffs the top-5 knowledge-base articles into every prompt. The Meko arm calls `context_search` before solving, reuses approved shared learnings, and only escalates genuinely new issues.")
    lines.append("")
    lines.append("## Overall")
    lines.append("")
    lines.append("| Metric | EchoDesk + Meko | Baseline (no shared memory) | Change |")
    lines.append("| --- | ---: | ---: | ---: |")
    lines.append(f"| Tickets | {mo['tickets']} | {bo['tickets']} | |")
    lines.append(f"| Resolved | {mo['resolved']} | {bo['resolved']} | |")
    lines.append(f"| Correct (quality >= 0.8) | {mo['correct']} | {bo['correct']} | |")
    lines.append(f"| Avg quality score | {mo['avg_quality']} | {bo['avg_quality']} | |")
    lines.append(f"| Total tokens | {mo['total_tokens']:,} | {bo['total_tokens']:,} | {_pct(c['total_token_reduction_pct'])} |")
    lines.append(f"| Avg tokens / ticket | {mo['avg_tokens']} | {bo['avg_tokens']} | {_pct(c['avg_token_reduction_pct'])} |")
    lines.append(f"| Avg steps / ticket | {mo['avg_steps']} | {bo['avg_steps']} | {_pct(c['avg_step_reduction_pct'])} |")
    lines.append(f"| Avg retrieval tool calls / ticket | {mo['avg_tool_calls']} | {bo['avg_tool_calls']} | |")
    lines.append(f"| Escalations to a human (L2) | {mo['escalations']} | {bo['escalations']} | {_pct(c['escalation_reduction_pct'])} |")
    lines.append(f"| Reused shared learnings | {mo['reused']} ({mo['reuse_rate'] * 100:.1f}%) | 0 | |")
    lines.append("")
    lines.append("## First-time vs repeat resolution (Meko arm)")
    lines.append("")
    lines.append("| Metric | First-time (ticket 1 of each family) | Repeat (paraphrased / Korean variants) | Repeat vs first-time |")
    lines.append("| --- | ---: | ---: | ---: |")
    lines.append(f"| Tickets | {mf['tickets']} | {mr['tickets']} | |")
    lines.append(f"| Avg tokens / ticket | {mf['avg_tokens']} | {mr['avg_tokens']} | {_pct(c['meko_repeat_vs_first_time']['token_reduction_pct'])} |")
    lines.append(f"| Avg steps / ticket | {mf['avg_steps']} | {mr['avg_steps']} | {_pct(c['meko_repeat_vs_first_time']['step_reduction_pct'])} |")
    lines.append(f"| Escalations | {mf['escalations']} | {mr['escalations']} | {_pct(c['meko_repeat_vs_first_time']['escalation_reduction_pct'])} |")
    lines.append(f"| Reused learnings | {mf['reused']} | {mr['reused']} | |")
    lines.append(f"| Avg quality | {mf['avg_quality']} | {mr['avg_quality']} | |")
    lines.append("")
    lines.append("## Repeat tickets: Meko vs baseline (same paraphrased / Korean tickets)")
    lines.append("")
    lines.append("| Metric | EchoDesk + Meko (repeat) | Baseline (repeat) | Change |")
    lines.append("| --- | ---: | ---: | ---: |")
    lines.append(f"| Avg tokens / ticket | {mr['avg_tokens']} | {br['avg_tokens']} | {_pct(c['meko_repeat_vs_baseline_repeat']['token_reduction_pct'])} |")
    lines.append(f"| Avg steps / ticket | {mr['avg_steps']} | {br['avg_steps']} | {_pct(c['meko_repeat_vs_baseline_repeat']['step_reduction_pct'])} |")
    lines.append(f"| Escalations | {mr['escalations']} | {br['escalations']} | {_pct(c['meko_repeat_vs_baseline_repeat']['escalation_reduction_pct'])} |")
    lines.append(f"| Avg quality | {mr['avg_quality']} | {br['avg_quality']} | |")
    lines.append("")
    lines.append("## Baseline repeats vs first-time (no memory = no improvement)")
    lines.append("")
    lines.append(f"- Baseline repeat tokens vs baseline first-time tokens: {_pct(c['baseline_repeat_vs_first_time']['token_reduction_pct'])}")
    lines.append(f"- Baseline repeat steps vs baseline first-time steps: {_pct(c['baseline_repeat_vs_first_time']['step_reduction_pct'])}")
    lines.append("")
    lines.append("## Notes on the numbers")
    lines.append("")
    lines.append("- Tokens are counted with the same deterministic estimate in both arms (about 1 token per English word/punctuation and per Hangul syllable); when an OpenAI-compatible model is configured (`ECHODESK_LLM_BASE_URL`, `ECHODESK_LLM_API_KEY`, `ECHODESK_LLM_MODEL`), the provider's `usage` numbers replace the estimate.")
    lines.append("- Time: in the offline engine, wall-clock time is dominated by local SQLite retrieval (tens of milliseconds per ticket) rather than model calls, so it is not a meaningful speed comparison. `latency_ms` is still recorded per ticket (and is real model latency when an LLM endpoint is configured). The meaningful work/time proxies here are agent turns (`steps`), retrieval tool calls and tokens.")
    lines.append("- Quality is a rubric over each family's key fix terms in the final resolution text (0-1). Both arms reach the same quality because the human-approved fix is used in both.")
    lines.append("- `steps` = agent turns with a reasoning-model call; `tool_calls` = Meko retrieval/memory tool calls (context_search, knowledgebase_search, memory_get_by_id, memory_add, memory_promote, selflearning_verify).")
    lines.append("")
    return "\n".join(lines)


def _pct(value: float | None) -> str:
    if value is None:
        return "n/a"
    return f"{value}%"


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------


def run_eval(
    out_dir: str | None = None,
    docs_data_path: str | None = None,
    reasoner: Reasoner | None = None,
    write_files: bool = True,
) -> dict[str, Any]:
    out_dir = out_dir or os.path.join(PROJECT_ROOT, "results")
    docs_data_path = docs_data_path or os.path.join(PROJECT_ROOT, "docs", "data.json")
    reasoner = reasoner or DeterministicReasoner()

    baseline_outcomes = evaluate_baseline(generate_tickets(), reasoner)

    meko = LocalMeko(":memory:")
    store = SQLiteStore(":memory:")
    pipeline = EchoDeskPipeline.bootstrap(meko, store, reasoner)
    meko_tickets = generate_tickets()
    meko_outcomes, pipeline = evaluate_meko(meko_tickets, reasoner, pipeline=pipeline)

    meko_summary = summarize(meko_outcomes)
    baseline_summary = summarize(baseline_outcomes)
    comparison = compare(meko_summary, baseline_summary)

    result = {
        "generated_at": _now(),
        "config": {
            "engine": "LocalMeko (offline Meko-compatible engine)",
            "tickets": len(meko_tickets),
            "families": len(FAMILIES),
            "baseline_stuffed_docs": STUFFED_DOCS,
            "reuse_threshold": pipeline.config.reuse_threshold,
            "datapack": DATAPACK_NAME,
        },
        "summary": {"meko": meko_summary, "baseline": baseline_summary, "comparison": comparison},
        "per_ticket": [_per_ticket_row(o) for o in meko_outcomes] + [_per_ticket_row(o) for o in baseline_outcomes],
    }

    # Store the generated report and learnings as Meko artifacts (artifact_put)
    learnings_export = _learnings_from_meko(meko, pipeline.datapack_id)
    artifacts: list[dict[str, Any]] = []
    try:
        report_bytes = _render_report(result).encode("utf-8")
        art1 = pipeline.publish_report("resolution_report.md", report_bytes, "text/markdown")
        artifacts.append({"filename": "resolution_report.md", "content_hash": art1.get("content_hash", ""), "size": len(report_bytes)})
        export_bytes = json.dumps(learnings_export, ensure_ascii=False, indent=2).encode("utf-8")
        art2 = pipeline.publish_report("learnings_export.json", export_bytes, "application/json")
        artifacts.append({"filename": "learnings_export.json", "content_hash": art2.get("content_hash", ""), "size": len(export_bytes)})
    except Exception:  # pragma: no cover - artifact publishing is best effort
        pass
    result["config"]["artifacts"] = artifacts

    if write_files:
        os.makedirs(out_dir, exist_ok=True)
        with open(os.path.join(out_dir, "eval_results.json"), "w", encoding="utf-8") as fh:
            json.dump(result, fh, ensure_ascii=False, indent=2)
        rows = result["per_ticket"]
        fields = list(rows[0].keys())
        _write_csv(os.path.join(out_dir, "per_ticket.csv"), rows, fields)
        summary_rows = []
        for metric in (
            "tickets", "resolved", "correct", "avg_quality", "total_tokens", "avg_tokens",
            "avg_steps", "avg_tool_calls", "escalations", "avg_latency_ms",
        ):
            summary_rows.append({"metric": metric, "meko": meko_summary["overall"][metric], "baseline": baseline_summary["overall"][metric]})
        for stage in ("first_time", "repeat"):
            for metric in ("tickets", "avg_quality", "avg_tokens", "avg_steps", "escalations", "reused"):
                summary_rows.append(
                    {
                        "metric": f"{stage}.{metric}",
                        "meko": meko_summary["by_stage"][stage][metric],
                        "baseline": baseline_summary["by_stage"][stage][metric],
                    }
                )
        _write_csv(os.path.join(out_dir, "eval_summary.csv"), summary_rows, ["metric", "meko", "baseline"])
        with open(os.path.join(out_dir, "report.md"), "w", encoding="utf-8") as fh:
            fh.write(_render_report(result))

        payload = build_docs_payload(
            meko_tickets, meko_outcomes, baseline_outcomes, meko_summary, baseline_summary, comparison, pipeline, meko
        )
        payload["meta"]["artifacts"] = artifacts
        payload["meta"]["datapack_counts"] = _safe_datapack_describe(meko, pipeline.datapack_id)
        os.makedirs(os.path.dirname(docs_data_path), exist_ok=True)
        with open(docs_data_path, "w", encoding="utf-8") as fh:
            json.dump(payload, fh, ensure_ascii=False, indent=1)

    result["_pipeline"] = pipeline  # handy for tests; not serialized
    result["_meko_outcomes"] = meko_outcomes
    result["_baseline_outcomes"] = baseline_outcomes
    return result


if __name__ == "__main__":  # pragma: no cover
    res = run_eval()
    mo = res["summary"]["meko"]["overall"]
    bo = res["summary"]["baseline"]["overall"]
    c = res["summary"]["comparison"]
    print(f"Meko:     {mo['total_tokens']} tokens, avg steps {mo['avg_steps']}, escalations {mo['escalations']}, quality {mo['avg_quality']}")
    print(f"Baseline: {bo['total_tokens']} tokens, avg steps {bo['avg_steps']}, escalations {bo['escalations']}, quality {bo['avg_quality']}")
    print(f"Reduction: tokens {c['total_token_reduction_pct']}%, steps {c['avg_step_reduction_pct']}%, escalations {c['escalation_reduction_pct']}%")
    print(f"Repeat vs first-time: tokens {c['meko_repeat_vs_first_time']['token_reduction_pct']}%, steps {c['meko_repeat_vs_first_time']['step_reduction_pct']}%")
