"""EchoDesk command line.

  python -m echo_desk.cli demo            # scripted 2-ticket walkthrough + summary (offline)
  python -m echo_desk.cli demo --interactive   # you are the L2 reviewer: approve in the terminal
  python -m echo_desk.cli eval            # run the 48-ticket evaluation and write results/
  python -m echo_desk.cli serve           # live local web UI on http://127.0.0.1:8000
  python -m echo_desk.cli ask --subject "..." --body "..."
  python -m echo_desk.cli seed            # create the datapack and upload the KB (uses MEKO_API_KEY in cloud mode)
  python -m echo_desk.cli status
  python -m echo_desk.cli cloud-smoke     # verify a real Meko Cloud connection end-to-end
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from typing import Any

from .agents import (
    DATAPACK_NAME,
    EchoDeskPipeline,
    PipelineConfig,
    ReviewDecision,
    ScriptedReviewer,
)
from .eval import run_eval
from .llm import default_reasoner
from .meko import LocalMeko, MekoError, get_meko_client, normalize_results
from .models import Ticket
from .store import SQLiteStore, get_store
from .tickets import generate_tickets, scripted_l2_review


def _print_outcome(outcome: Any) -> None:
    print(f"\n=== {outcome.ticket_id} · {outcome.family_id or 'ad-hoc'} · stage={outcome.stage} · resolved={outcome.resolved} reused={outcome.reused} ===")
    for evt in outcome.events:
        print(f"  [{evt.seq}] {evt.agent:17s} {evt.action:20s} tokens={evt.input_tokens}+{evt.output_tokens}")
        print(f"       {evt.summary}")
        for tc in evt.tool_calls:
            print(f"       -> {tc.get('tool')}({json.dumps(tc.get('args', {}), ensure_ascii=False)[:140]})")
        if evt.action == "resolve_reuse":
            print("       RESOLUTION:", (evt.details.get("resolution") or "").replace("\n", "\n         ")[:600])
        if evt.action == "save_learning":
            print("       LEARNING:", (evt.details.get("learning_text") or "").replace("\n", "\n         ")[:900])
    print(
        f"  totals: tokens={outcome.total_tokens} steps={outcome.steps} tool_calls={outcome.tool_calls} "
        f"escalations={outcome.escalations} quality={outcome.quality} learning={outcome.learning_id or '-'}"
    )


def cmd_demo(args: argparse.Namespace) -> int:
    reasoner = default_reasoner()
    meko = LocalMeko(":memory:")
    store = SQLiteStore(":memory:")
    pipeline = EchoDeskPipeline.bootstrap(meko, store, reasoner)
    tickets = generate_tickets()
    by_id = {t.id: t for t in tickets}
    first, repeat = by_id["T-1001"], by_id["T-1013"]

    print(f"EchoDesk demo · engine={reasoner.model} · datapack={pipeline.datapack_id} ({DATAPACK_NAME})")
    print(f"KB documents seeded: {len(meko.knowledgebase_search('payments', pipeline.datapack_id).get('results', []))}+ searchable · 48 synthetic tickets")

    if args.interactive:
        out1 = pipeline.handle_ticket(first, reviewer=None)
        _print_outcome(out1)
        pending = pipeline.pending_reviews()
        if pending:
            rid = pending[-1]
            review = store.get_review(rid)
            print("\n--- L2 review queue ---")
            print(f"review_id: {review.review_id} · ticket {review.ticket_id} · {review.subject}")
            print("Draft from resolver:\n" + (review.draft_resolution or "")[:600])
            ref = review.l2_reference or {}
            print("\nL2 reference (verified fix to confirm):")
            for i, s in enumerate(ref.get("steps", review.draft_steps), 1):
                print(f"  {i}. {s}")
            answer = input("\nApprove this fix and promote it to shared memory? [y/N] ").strip().lower()
            if answer == "y":
                out1b = pipeline.resolve_review(rid, "approve", decided_by="Kyle (L2 reviewer)", steps=ref.get("steps"), note="Approved interactively in the CLI demo.")
                _print_outcome(out1b)
            else:
                out1b = pipeline.resolve_review(rid, "reject", decided_by="Kyle (L2 reviewer)", note="Rejected in the CLI demo.")
                _print_outcome(out1b)
                print("\nNo learning was stored; the repeat ticket will be investigated again.")
        out2 = pipeline.handle_ticket(repeat, reviewer=None)
        _print_outcome(out2)
        if pipeline.pending_reviews():
            print("\n(T-1013 could not reuse a learning because the review was rejected.)")
    else:
        reviewer = ScriptedReviewer()
        out1 = pipeline.handle_ticket(first, reviewer=reviewer)
        _print_outcome(out1)
        out2 = pipeline.handle_ticket(repeat, reviewer=reviewer)
        _print_outcome(out2)

    status = meko.selflearning_status(pipeline.datapack_id)
    print("\n--- self-learning status (Meko selflearning_status) ---")
    print(json.dumps(status, ensure_ascii=False, indent=2))
    print("\nRun `python -m echo_desk.cli eval` for the 48-ticket comparison, or `serve` for the web UI.")
    return 0


def cmd_eval(args: argparse.Namespace) -> int:
    result = run_eval(reasoner=default_reasoner())
    m = result["summary"]["meko"]
    b = result["summary"]["baseline"]
    c = result["summary"]["comparison"]
    print("EchoDesk evaluation — 48 tickets (12 families x 4 variants)\n")
    print(f"{'metric':32s} {'Meko':>12s} {'Baseline':>12s}")
    for key in ("total_tokens", "avg_tokens", "avg_steps", "avg_tool_calls", "escalations", "reused", "avg_quality", "correct"):
        print(f"{key:32s} {str(m['overall'][key]):>12s} {str(b['overall'][key]):>12s}")
    print()
    for stage in ("first_time", "repeat"):
        ms, bs = m["by_stage"][stage], b["by_stage"][stage]
        print(f"[{stage}] tickets={ms['tickets']}  avg_tokens: meko {ms['avg_tokens']} vs baseline {bs['avg_tokens']}  avg_steps: {ms['avg_steps']} vs {bs['avg_steps']}  escalations: {ms['escalations']} vs {bs['escalations']}  reused: {ms['reused']}")
    print("\nReductions (Meko vs baseline):", json.dumps({k: v for k, v in c.items() if isinstance(v, (int, float))}, ensure_ascii=False))
    print("Meko repeat vs first-time:", json.dumps(c["meko_repeat_vs_first_time"], ensure_ascii=False))
    print("Meko repeat vs baseline repeat:", json.dumps(c["meko_repeat_vs_baseline_repeat"], ensure_ascii=False))
    print(f"\nWrote: results/eval_results.json, results/eval_summary.csv, results/per_ticket.csv, results/report.md, docs/data.json")
    return 0


def cmd_serve(args: argparse.Namespace) -> int:
    from .server import serve

    serve(host=args.host, port=args.port)
    return 0


def cmd_seed(args: argparse.Namespace) -> int:
    meko = get_meko_client()
    store = get_store()
    reasoner = default_reasoner()
    pipeline = EchoDeskPipeline.bootstrap(meko, store, reasoner, seed_kb=True)
    dp = meko.datapack_describe(pipeline.datapack_id)
    print(json.dumps({"mode": meko.mode, "datapack_id": pipeline.datapack_id, "datapack": dp}, ensure_ascii=False, indent=2, default=str))
    return 0


def cmd_status(args: argparse.Namespace) -> int:
    meko = get_meko_client()
    print(json.dumps(meko.health(), ensure_ascii=False, indent=2, default=str))
    if hasattr(meko, "datapack_list"):
        try:
            listed = meko.datapack_list(query=DATAPACK_NAME)
            print(json.dumps(listed, ensure_ascii=False, indent=2, default=str)[:2000])
        except MekoError as exc:
            print("datapack_list failed:", exc)
    return 0


def cmd_ask(args: argparse.Namespace) -> int:
    meko = get_meko_client()
    store = get_store()
    reasoner = default_reasoner()
    pipeline = EchoDeskPipeline.bootstrap(meko, store, reasoner, seed_kb=args.seed_kb)
    ticket = Ticket(
        id=f"T-{int(time.time()) % 1000000}",
        channel=args.channel,
        customer=args.customer,
        subject=args.subject,
        body=args.body,
        created_at=time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        status="open",
    )
    reviewer = ScriptedReviewer() if args.auto_approve or ticket.family_id else None
    outcome = pipeline.handle_ticket(ticket, reviewer=reviewer)
    _print_outcome(outcome)
    if pipeline.pending_reviews():
        rid = pipeline.pending_reviews()[-1]
        review = store.get_review(rid)
        print("\nPending L2 review:", rid)
        print("Draft:\n", review.draft_resolution)
        ref = review.l2_reference or {}
        if ref.get("steps"):
            print("\nL2 reference steps:")
            for i, s in enumerate(ref["steps"], 1):
                print(f"  {i}. {s}")
        print(f"\nApprove from the live UI (`serve`) or via API: POST /api/reviews/{rid}/decide")
    return 0


def cmd_cloud_smoke(args: argparse.Namespace) -> int:
    """End-to-end check against a real Meko Cloud datapack (needs MEKO_API_KEY)."""
    os.environ["ECHODESK_MEKO_MODE"] = "cloud"
    if not os.environ.get("MEKO_API_KEY"):
        print("MEKO_API_KEY is not set. Create a free Meko account (no card) at https://cloud.mekodata.ai/signup,")
        print("generate an API key under Settings -> API Keys (starts with mko_tkn_), and export MEKO_API_KEY.")
        return 2
    meko = get_meko_client(mode="cloud")
    store = SQLiteStore(":memory:")
    reasoner = default_reasoner()
    print("Meko Cloud health:", json.dumps(meko.health(), ensure_ascii=False))
    pipeline = EchoDeskPipeline.bootstrap(meko, store, reasoner, seed_kb=True)
    print("datapack:", pipeline.datapack_id, json.dumps(meko.datapack_describe(pipeline.datapack_id), ensure_ascii=False, default=str)[:600])
    tickets = generate_tickets()
    by_id = {t.id: t for t in tickets}
    reviewer = ScriptedReviewer()
    for tid in ("T-1001", "T-1013"):
        outcome = pipeline.handle_ticket(by_id[tid], reviewer=reviewer)
        _print_outcome(outcome)
    print("\nselflearning_status:", json.dumps(meko.selflearning_status(pipeline.datapack_id), ensure_ascii=False, default=str)[:800])
    print("\nCloud smoke finished. Check the Meko portal for the datapack traces, promoted learning and token usage.")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="echodesk", description="EchoDesk — support agents that never solve the same issue twice (built on Meko)")
    sub = parser.add_subparsers(dest="command", required=True)

    p_demo = sub.add_parser("demo", help="Scripted walkthrough: first-time issue -> L2 review -> shared learning -> repeat ticket reused")
    p_demo.add_argument("--interactive", action="store_true", help="Approve or reject the L2 review yourself in the terminal")
    p_demo.set_defaults(func=cmd_demo)

    p_eval = sub.add_parser("eval", help="Run the 48-ticket evaluation (Meko vs no-shared-memory baseline)")
    p_eval.set_defaults(func=cmd_eval)

    p_serve = sub.add_parser("serve", help="Start the live local web UI")
    p_serve.add_argument("--host", default="127.0.0.1")
    p_serve.add_argument("--port", type=int, default=8000)
    p_serve.set_defaults(func=cmd_serve)

    p_seed = sub.add_parser("seed", help="Create the datapack and upload the knowledge base to the configured Meko")
    p_seed.set_defaults(func=cmd_seed)

    p_status = sub.add_parser("status", help="Show the configured Meko connection and datapacks")
    p_status.set_defaults(func=cmd_status)

    p_ask = sub.add_parser("ask", help="Handle an ad-hoc ticket")
    p_ask.add_argument("--subject", required=True)
    p_ask.add_argument("--body", required=True)
    p_ask.add_argument("--channel", default="email")
    p_ask.add_argument("--customer", default="Customer")
    p_ask.add_argument("--auto-approve", action="store_true")
    p_ask.add_argument("--seed-kb", action="store_true")
    p_ask.set_defaults(func=cmd_ask)

    p_smoke = sub.add_parser("cloud-smoke", help="Verify a real Meko Cloud connection end-to-end (needs MEKO_API_KEY)")
    p_smoke.set_defaults(func=cmd_cloud_smoke)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return int(args.func(args) or 0)


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
