"""EchoDesk multi-agent pipeline (theme 02 — "Never Solve It Twice").

Agents and what they do with Meko:

* **triage-agent**  — classifies the ticket, then calls ``context_search`` BEFORE solving.
  If a shared approved learning matches above the reuse threshold, the ticket goes
  straight to reuse; otherwise it goes to investigation.
* **resolver-agent** — on reuse: fetches the full learning (``memory_get_by_id``) and
  applies the approved fix in one turn. On investigation: calls ``knowledgebase_search``
  and drafts a proposed fix from the KB, flagged pending L2 confirmation.
* **escalation-agent** — the human-in-the-loop step. After an L2 reviewer approves,
  it calls ``memory_add`` (private) + ``memory_promote`` (shared knowledge layer) so the
  verified fix becomes a durable learning every agent can recall.
* **knowledge-agent** — closes the self-learning loop: ``selflearning_verify`` replays the
  weak search that triggered the investigation and reports whether the match improved.

Every agent turn is saved as a Meko conversation message with ``reasoning`` and ``plan``
(so Meko's decision traces show why), and token usage is recorded with
``track_token_usage``. A local trace ledger mirrors the events for the UI.
"""

from __future__ import annotations

import json
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Callable

from .kb import all_kb_documents
from .llm import LLMRequest, LLMResult, Reasoner, Timed, count_tokens
from .meko import (
    ContextResult,
    Hit,
    MekoClient,
    MekoError,
    MekoToolError,
    normalize_context,
    normalize_record,
    normalize_results,
)
from .models import ReviewItem, Ticket, TicketOutcome, TraceEvent
from .store import Store
from .tickets import build_categories, quality_rubric, scripted_l2_review

DATAPACK_NAME = "support-agents"
TRIAGE = "triage-agent"
RESOLVER = "resolver-agent"
ESCALATION = "escalation-agent"
KNOWLEDGE = "knowledge-agent"


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _first(record: dict[str, Any], *keys: str) -> str:
    for key in keys:
        value = record.get(key)
        if isinstance(value, (str, int)) and str(value):
            return str(value)
    for container in ("memory", "conversation", "review", "data", "result"):
        inner = record.get(container)
        if isinstance(inner, dict):
            found = _first(inner, *keys)
            if found:
                return found
    return ""


@dataclass
class PipelineConfig:
    reuse_threshold: float = 0.60
    context_limit: int = 8
    kb_search_limit: int = 5


@dataclass
class ReviewDecision:
    approved: bool
    steps: list[str] = field(default_factory=list)
    title: str = ""
    aliases: list[str] = field(default_factory=list)
    root_cause: str = ""
    note: str = ""
    reviewer: str = "L2 Support Lead"


class ScriptedReviewer:
    """Deterministic stand-in for the human L2 reviewer used by the eval harness
    and the scripted demo. It confirms the dataset's verified fix (ground truth)."""

    name = "L2 Support Lead (scripted)"

    def __call__(self, ticket: Ticket, item: ReviewItem) -> ReviewDecision:
        data = scripted_l2_review(ticket)
        return ReviewDecision(
            approved=True,
            steps=data["steps"],
            title=data["title"],
            aliases=data["aliases"],
            root_cause=data["root_cause"],
            note=data["note"],
            reviewer=self.name,
        )


ReviewerFn = Callable[[Ticket, ReviewItem], ReviewDecision]


@dataclass
class _TicketRun:
    ticket: Ticket
    seq: int = 0
    llm_calls: int = 0
    tool_calls: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    latency_ms: float = 0.0
    escalations: int = 0
    events: list[TraceEvent] = field(default_factory=list)

    def next_seq(self) -> int:
        self.seq += 1
        return self.seq

    @property
    def total_tokens(self) -> int:
        return self.input_tokens + self.output_tokens


@dataclass
class _PendingReview:
    ticket: Ticket
    run: _TicketRun
    review: ReviewItem
    ctx: ContextResult


# ---------------------------------------------------------------------------
# Prompt builders (module level so the baseline arm uses identical prompts)
# ---------------------------------------------------------------------------


def build_classify_request(ticket: Ticket) -> LLMRequest:
    categories = build_categories()
    names = ", ".join(c["category"] for c in categories)
    system = (
        "You are the Triage Agent of EchoDesk, a support team that never solves the same issue twice. "
        "Classify the ticket into exactly one category. "
        'Return strict JSON: {"category": "<one category>", "confidence": <0-1>, "reasoning": "<one sentence>"}.'
    )
    user = (
        f"Ticket {ticket.id} | channel={ticket.channel} | language={ticket.language}\n"
        f"Subject: {ticket.subject}\n\n{ticket.body}\n\nCategories: {names}"
    )
    return LLMRequest(
        messages=[{"role": "system", "content": system}, {"role": "user", "content": user}],
        task={"kind": "classify", "ticket_text": f"{ticket.subject} {ticket.body}", "categories": categories},
    )


def build_resolve_request(ticket: Ticket, blocks: list[dict[str, Any]], heading: str, reuse_threshold: float) -> LLMRequest:
    system = (
        "You are the Resolver Agent of EchoDesk. Solve the customer's issue using ONLY the context below. "
        "If an approved shared learning matches, reuse its approved fix and cite the learning ID. "
        "Otherwise draft a proposed fix from the knowledge base and escalate to L2 for confirmation. "
        'Return strict JSON: {"confidence": <0-1>, "escalated": <bool>, "reused": <bool>, '
        '"resolution": "<customer-ready resolution>", "steps": ["..."], "reasoning": "<one sentence>"}.'
    )
    blocks_text = "\n\n".join(
        f"[{i + 1}] source={b['source']} id={b.get('id', '')} score={b.get('score', 0)}\n{b.get('text', '')}"
        for i, b in enumerate(blocks)
    )
    user = (
        f"Ticket {ticket.id} | channel={ticket.channel} | language={ticket.language}\n"
        f"Subject: {ticket.subject}\n\n{ticket.body}\n\n{heading}\n{blocks_text}"
    )
    return LLMRequest(
        messages=[{"role": "system", "content": system}, {"role": "user", "content": user}],
        task={"kind": "resolve", "context_blocks": blocks, "reuse_threshold": reuse_threshold},
    )


def build_review_request(ticket: Ticket, decision: ReviewDecision, approved_steps: list[str]) -> LLMRequest:
    numbered = "\n".join(f"{i}. {s}" for i, s in enumerate(approved_steps, 1))
    system = (
        "You are the Escalation Agent of EchoDesk. L2 has reviewed a proposed fix. "
        "Write a one-sentence reviewer note for the decision trace and the learning record. "
        'Return strict JSON: {"text": "<one sentence>"}.'
    )
    user = f"Ticket {ticket.id}\nSubject: {ticket.subject}\nL2 approved fix:\n{numbered}\nReviewer: {decision.reviewer}\nNote: {decision.note}"
    return LLMRequest(
        messages=[{"role": "system", "content": system}, {"role": "user", "content": user}],
        task={"kind": "review_note", "note": decision.note or "Approved by L2."},
    )


class EchoDeskPipeline:
    def __init__(
        self,
        meko: MekoClient,
        datapack_id: str,
        store: Store,
        reasoner: Reasoner,
        config: PipelineConfig | None = None,
    ) -> None:
        self.meko = meko
        self.datapack_id = datapack_id
        self.store = store
        self.reasoner = reasoner
        self.config = config or PipelineConfig()
        self._pending: dict[str, _PendingReview] = {}

    # ------------------------------------------------------------------ setup
    @classmethod
    def bootstrap(
        cls,
        meko: MekoClient,
        store: Store,
        reasoner: Reasoner,
        datapack_name: str = DATAPACK_NAME,
        config: PipelineConfig | None = None,
        seed_kb: bool = True,
    ) -> "EchoDeskPipeline":
        """Create (or reuse) the datapack and upload the synthetic support handbook."""
        created = normalize_record(meko.datapack_create(datapack_name, "EchoDesk shared support context: learnings, handbook, traces"))
        dp_id = _first(created, "datapack_id", "id")
        if not dp_id:
            listed = meko.datapack_list(query=datapack_name)
            items = listed.get("datapacks") or listed.get("results") or []
            for item in items:
                if isinstance(item, dict) and item.get("name") == datapack_name:
                    dp_id = str(item.get("datapack_id") or item.get("id") or "")
                    break
        if not dp_id:
            raise MekoToolError("Could not create or find the Meko datapack")
        pipeline = cls(meko=meko, datapack_id=dp_id, store=store, reasoner=reasoner, config=config)
        if seed_kb:
            pipeline.seed_knowledge()
        return pipeline

    def seed_knowledge(self) -> list[dict[str, Any]]:
        results = []
        for filename, text in all_kb_documents():
            res = normalize_record(self.meko.knowledgebase_upload_document(filename, text.encode("utf-8"), self.datapack_id))
            results.append({"filename": filename, **res})
        return results

    # ------------------------------------------------------------------ helpers
    def _conversation(self, agent_id: str, ticket: Ticket, purpose: str) -> str:
        rec = normalize_record(
            self.meko.conversation_create(
                agent_id=agent_id,
                session_id=f"{ticket.id}:{purpose}",
                datapack_id=self.datapack_id,
                title=f"{purpose} · {ticket.id} · {ticket.subject[:70]}",
                metadata={"ticket_id": ticket.id, "agent_id": agent_id, "purpose": purpose},
            )
        )
        conv_id = _first(rec, "conversation_id", "id")
        if not conv_id:
            raise MekoToolError(f"conversation_create returned no conversation_id: {rec}")
        return conv_id

    def _record_turn(
        self,
        run: _TicketRun,
        agent_id: str,
        conversation_id: str,
        input_text: str,
        output_text: str,
        reasoning: str,
        plan: list[str],
        metadata: dict[str, Any],
        llm: LLMResult | None,
        action: str,
        summary: str,
        tool_calls: list[dict[str, Any]],
        details: dict[str, Any] | None = None,
        latency_ms: float = 0.0,
    ) -> TraceEvent:
        seq = run.next_seq()
        seed = f"{run.ticket.id}:{agent_id}:{seq}:{action}"
        msg = normalize_record(
            self.meko.conversation_add_message(
                conversation_id=conversation_id,
                datapack_id=self.datapack_id,
                input=input_text,
                output=output_text,
                agent_id=agent_id,
                reasoning=reasoning,
                plan=plan,
                metadata={"ticket_id": run.ticket.id, "action": action, **metadata},
                seed=seed,
            )
        )
        message_id = _first(msg, "message_id", "id")
        if llm is not None:
            run.llm_calls += 1
            run.input_tokens += llm.input_tokens
            run.output_tokens += llm.output_tokens
            try:
                self.meko.track_token_usage(
                    conversation_id=conversation_id,
                    datapack_id=self.datapack_id,
                    input_tokens=llm.input_tokens,
                    output_tokens=llm.output_tokens,
                    total_tokens=llm.total_tokens,
                    model=llm.model,
                    name=action,
                    message_id=message_id,
                )
            except MekoError:
                pass  # usage accounting must not break ticket handling
        run.latency_ms += latency_ms
        evt = TraceEvent(
            ticket_id=run.ticket.id,
            seq=seq,
            agent=agent_id,
            action=action,
            summary=summary,
            tool_calls=tool_calls,
            input_tokens=llm.input_tokens if llm else 0,
            output_tokens=llm.output_tokens if llm else 0,
            latency_ms=round(latency_ms, 3),
            details=details or {},
        )
        try:
            self.store.add_trace(evt)
        except Exception:  # pragma: no cover - trace persistence is best effort
            pass
        run.events.append(evt)
        return evt

    # ------------------------------------------------------------------ prompt builders
    def _classify_request(self, ticket: Ticket) -> LLMRequest:
        return build_classify_request(ticket)

    def _resolve_request(self, ticket: Ticket, blocks: list[dict[str, Any]], heading: str) -> LLMRequest:
        return build_resolve_request(ticket, blocks, heading, self.config.reuse_threshold)

    def _review_request(self, ticket: Ticket, decision: ReviewDecision, approved_steps: list[str]) -> LLMRequest:
        return build_review_request(ticket, decision, approved_steps)

    # ------------------------------------------------------------------ context blocks
    @staticmethod
    def _block_from_hit(hit: Hit) -> dict[str, Any]:
        return {"source": hit.source, "id": hit.id, "text": hit.text, "score": hit.score, "metadata": hit.metadata or {}}

    def _context_blocks(self, ctx: ContextResult, kb_hits: list[Hit]) -> list[dict[str, Any]]:
        blocks: list[dict[str, Any]] = []
        seen: set[str] = set()

        def add(block: dict[str, Any]) -> None:
            key = block.get("id") or block.get("text", "")[:80]
            if key in seen:
                return
            seen.add(key)
            blocks.append(block)

        for hit in ctx.memory[:3]:
            if hit.score >= 0.15 or (hit.metadata or {}).get("kind") == "learning":
                add(self._block_from_hit(hit))
        for hit in ctx.knowledge_base[:3]:
            if hit.score >= 0.15:
                add(self._block_from_hit(hit))
        for hit in kb_hits[:3]:
            if hit.score >= 0.15:
                add(self._block_from_hit(hit))
        for hit in ctx.conversation[:2]:
            if hit.score >= 0.25:
                add(self._block_from_hit(hit))
        return blocks

    # ------------------------------------------------------------------ public API
    def handle_ticket(self, ticket: Ticket, reviewer: ReviewerFn | None = None) -> TicketOutcome:
        """Run triage -> resolve (reuse or investigate) -> [L2 review] -> [learn]."""
        run = _TicketRun(ticket=ticket)
        ticket.status = "open"
        self.store.save_ticket(ticket)
        # The triage agent searches with the issue summary (subject line); the body stays
        # in the prompt. A concise query is what a careful agent would send to search.
        query = ticket.subject.strip() or ticket.body[:160]

        # ---------------- 1. Triage: classify + recall before solving ----------------
        triage_conv = self._conversation(TRIAGE, ticket, "triage")
        with Timed() as classify_timer:
            cls_llm = self.reasoner.complete(self._classify_request(ticket))
        cls = cls_llm.json()
        category = str(cls.get("category") or "General")

        with Timed() as search_timer:
            raw_ctx = self.meko.context_search(
                query=query,
                datapack_id=self.datapack_id,
                agent_id=TRIAGE,
                conversation_id=triage_conv,
                limit=self.config.context_limit,
            )
        run.tool_calls += 1
        ctx = normalize_context(raw_ctx, query=query)
        best_learning = ctx.best_learning(self.config.reuse_threshold)
        decision = "reuse" if best_learning is not None else "investigate"
        recap = (
            f"Classified as {category} ({cls.get('confidence', '?')}). "
            f"context_search -> shared-memory match {ctx.memory_score:.2f}, overall {ctx.score:.2f} ({ctx.band}); "
            + (f"shared learning {best_learning.id} matched at {best_learning.score:.2f} >= {self.config.reuse_threshold} -> reuse." if best_learning else f"no approved learning >= {self.config.reuse_threshold} -> investigate.")
        )
        self._record_turn(
            run,
            agent_id=TRIAGE,
            conversation_id=triage_conv,
            input_text=f"[{ticket.id}] {ticket.subject}\n{ticket.body}",
            output_text=json.dumps(
                {
                    "category": category,
                    "decision": decision,
                    "match_score": ctx.score,
                    "match_band": ctx.band,
                    "learning_match_score": best_learning.score if best_learning else ctx.memory_score,
                    "learning_id": best_learning.id if best_learning else "",
                    "agent_hint": ctx.agent_hint,
                },
                ensure_ascii=False,
            ),
            reasoning=recap,
            plan=["classify", "context_search", "route:reuse" if decision == "reuse" else "route:investigate"],
            metadata={
                "category": category,
                "decision": decision,
                "match_score": ctx.score,
                "match_band": ctx.band,
                "learning_match_score": best_learning.score if best_learning else ctx.memory_score,
                "learning_id": best_learning.id if best_learning else "",
            },
            llm=cls_llm,
            action="triage",
            summary=recap,
            tool_calls=[
                {
                    "tool": "context_search",
                    "args": {"query": query[:200], "datapack_id": self.datapack_id, "agent_id": TRIAGE, "limit": self.config.context_limit},
                    "result": {
                        "match_quality": {"band": ctx.band, "score": ctx.score},
                        "memory": len(ctx.memory),
                        "knowledge_base": len(ctx.knowledge_base),
                        "conversation": len(ctx.conversation),
                        "log_id": ctx.log_id,
                    },
                }
            ],
            details={
                "classification": cls,
                "context_search": ctx.as_dict(),
                "threshold": self.config.reuse_threshold,
                "decision": decision,
            },
            latency_ms=classify_timer.ms + search_timer.ms,
        )

        # ---------------- 2a. Reuse path ----------------
        if best_learning is not None:
            return self._resolve_reuse(ticket, run, best_learning)

        # ---------------- 2b. Investigate path ----------------
        return self._investigate(ticket, run, ctx, query, reviewer)

    # ------------------------------------------------------------------ reuse
    def _resolve_reuse(self, ticket: Ticket, run: _TicketRun, learning: Hit) -> TicketOutcome:
        learning_text = learning.text
        try:
            with Timed() as get_timer:
                rec = normalize_record(self.meko.memory_get_by_id(learning.id, self.datapack_id, agent_id=RESOLVER))
            text = rec.get("text") or ""
            if text:
                learning_text = text
            run.tool_calls += 1
            get_ms = get_timer.ms
        except MekoError:
            get_ms = 0.0
        blocks = [
            {
                "source": "memory",
                "id": learning.id,
                "text": learning_text,
                "score": learning.score,
                "metadata": {**(learning.metadata or {}), "learning_id": learning.id},
            }
        ]
        resolver_conv = self._conversation(RESOLVER, ticket, "resolve")
        request = self._resolve_request(
            ticket, blocks, "Verified learning recalled from shared memory (Meko context_search -> memory bucket):"
        )
        with Timed() as resolve_timer:
            llm = self.reasoner.complete(request)
        parsed = llm.json()
        resolution = str(parsed.get("resolution") or "")
        steps = parsed.get("steps") or []
        reasoning = str(parsed.get("reasoning") or "Reused an approved learning from shared memory.")
        confidence = parsed.get("confidence", learning.score)
        summary = f"Reused shared learning {learning.id} (score {learning.score:.2f}) in one turn; no escalation."

        self._record_turn(
            run,
            agent_id=RESOLVER,
            conversation_id=resolver_conv,
            input_text=f"[{ticket.id}] {ticket.subject}\n{ticket.body}",
            output_text=json.dumps(
                {"resolution": resolution, "steps": steps, "reused_learning_id": learning.id, "confidence": confidence},
                ensure_ascii=False,
            ),
            reasoning=reasoning,
            plan=["recall_learning", "apply_approved_fix", "reply"],
            metadata={"ticket_id": ticket.id, "reused_learning_id": learning.id, "match_score": learning.score, "category": "reuse"},
            llm=llm,
            action="resolve_reuse",
            summary=summary,
            tool_calls=[
                {"tool": "memory_get_by_id", "args": {"memory_id": learning.id, "datapack_id": self.datapack_id}, "result": {"found": True}}
            ],
            details={
                "learning_id": learning.id,
                "learning_score": learning.score,
                "learning_metadata": learning.metadata or {},
                "steps": steps,
                "confidence": confidence,
                "resolution": resolution,
            },
            latency_ms=resolve_timer.ms + get_ms,
        )

        ticket.status = "resolved"
        ticket.resolution = resolution
        ticket.reused_learning_id = learning.id
        ticket.first_time = False
        self.store.update_ticket(ticket.id, status="resolved", resolution=resolution, reused_learning_id=learning.id, first_time=False)
        quality = quality_rubric(resolution, ticket.family_id) if ticket.family_id else (1.0 if steps else 0.5)
        return self._outcome(run, ticket, resolved=True, reused=True, quality=quality, learning_id=learning.id, stage="repeat")

    # ------------------------------------------------------------------ investigate
    def _investigate(self, ticket: Ticket, run: _TicketRun, ctx: ContextResult, query: str, reviewer: ReviewerFn | None) -> TicketOutcome:
        resolver_conv = self._conversation(RESOLVER, ticket, "resolve")
        with Timed() as kb_timer:
            raw_kb = self.meko.knowledgebase_search(
                query=query,
                datapack_id=self.datapack_id,
                agent_id=RESOLVER,
                conversation_id=resolver_conv,
                limit=self.config.kb_search_limit,
            )
        run.tool_calls += 1
        kb_hits = normalize_results(raw_kb, "knowledge_base")
        blocks = self._context_blocks(ctx, kb_hits)
        request = self._resolve_request(
            ticket, blocks, "Retrieved context (Meko context_search + knowledgebase_search):"
        )
        with Timed() as resolve_timer:
            llm = self.reasoner.complete(request)
        parsed = llm.json()
        draft_resolution = str(parsed.get("resolution") or "")
        draft_steps = parsed.get("steps") or []
        reasoning = str(parsed.get("reasoning") or "No verified learning matched; drafted from the KB and escalated.")
        summary = (
            f"No verified learning matched (best {ctx.score:.2f}). Drafted a proposed fix from "
            f"{len([b for b in blocks if b['source'] == 'knowledge_base'])} KB context blocks and escalated to L2."
        )
        self._record_turn(
            run,
            agent_id=RESOLVER,
            conversation_id=resolver_conv,
            input_text=f"[{ticket.id}] {ticket.subject}\n{ticket.body}",
            output_text=json.dumps({"resolution": draft_resolution, "steps": draft_steps, "confidence": parsed.get("confidence")}, ensure_ascii=False),
            reasoning=reasoning,
            plan=["search_knowledge_base", "draft_from_kb", "escalate_to_l2"],
            metadata={"ticket_id": ticket.id, "escalated": True, "draft_confidence": parsed.get("confidence")},
            llm=llm,
            action="resolve_investigate",
            summary=summary,
            tool_calls=[
                {
                    "tool": "knowledgebase_search",
                    "args": {"query": query[:200], "datapack_id": self.datapack_id, "limit": self.config.kb_search_limit},
                    "result": {"hits": len(kb_hits), "top": [{"id": h.id, "filename": (h.metadata or {}).get("filename", ""), "score": h.score} for h in kb_hits[:3]]},
                }
            ],
            details={
                "context_blocks": [{"source": b["source"], "id": b["id"], "score": b["score"]} for b in blocks],
                "kb_hits": [h.as_dict() for h in kb_hits],
                "draft_steps": draft_steps,
                "draft_resolution": draft_resolution,
                "confidence": parsed.get("confidence"),
            },
            latency_ms=kb_timer.ms + resolve_timer.ms,
        )

        # ------------- Escalation: build the L2 review request -------------
        l2_reference = scripted_l2_review(ticket)
        review = ReviewItem(
            review_id="rev_" + uuid.uuid4().hex[:12],
            ticket_id=ticket.id,
            subject=ticket.subject,
            draft_resolution=draft_resolution,
            draft_steps=list(draft_steps),
            kb_docs=[b["id"] for b in blocks if b["source"] == "knowledge_base" and b.get("id")],
            created_at=_now(),
            l2_reference=l2_reference,
        )
        run.escalations += 1
        self.store.add_review(review)
        self.store.update_ticket(ticket.id, status="pending_review")
        ticket.status = "pending_review"
        event = TraceEvent(
            ticket_id=ticket.id,
            seq=run.next_seq(),
            agent=ESCALATION,
            action="request_review",
            summary=f"Escalated to L2 human review ({review.review_id}); no learning is stored until a human approves.",
            tool_calls=[],
            details={"review_id": review.review_id, "draft_steps": draft_steps, "kb_docs": review.kb_docs},
        )
        self.store.add_trace(event)
        run.events.append(event)

        pending = _PendingReview(ticket=ticket, run=run, review=review, ctx=ctx)
        if reviewer is None:
            self._pending[review.review_id] = pending
            return self._outcome(run, ticket, resolved=False, reused=False, quality=0.0, learning_id="", review_id=review.review_id, stage="first_time")
        decision = reviewer(ticket, review)
        return self._apply_decision(pending, decision)

    # ------------------------------------------------------------------ review decision
    def resolve_review(
        self,
        review_id: str,
        decision: str,
        decided_by: str = "Support lead",
        steps: list[str] | None = None,
        note: str = "",
    ) -> TicketOutcome:
        """Complete a pending review from the live UI/API with a human decision."""
        pending = self._pending.pop(review_id, None)
        if pending is None:
            raise KeyError(f"No pending review: {review_id}")
        ref = pending.review.l2_reference or {}
        if decision == "approve":
            approved = [s for s in (steps or ref.get("steps") or pending.review.draft_steps) if str(s).strip()]
            dec = ReviewDecision(
                approved=True,
                steps=approved,
                title=str(ref.get("title") or pending.ticket.subject),
                aliases=list(ref.get("aliases") or []),
                root_cause=str(ref.get("root_cause") or ""),
                note=note or "Approved by L2 after review.",
                reviewer=decided_by,
            )
        else:
            dec = ReviewDecision(approved=False, note=note or "Rejected by L2.", reviewer=decided_by)
        return self._apply_decision(pending, dec)

    def pending_reviews(self) -> list[str]:
        return list(self._pending.keys())

    def _apply_decision(self, pending: _PendingReview, decision: ReviewDecision) -> TicketOutcome:
        if not decision.approved:
            self.store.decide_review(pending.review.review_id, "reject", decision.reviewer, [], decision.note)
            pending.ticket.status = "open"
            self.store.update_ticket(pending.ticket.id, status="open")
            event = TraceEvent(
                ticket_id=pending.ticket.id,
                seq=pending.run.next_seq(),
                agent=ESCALATION,
                action="review_rejected",
                summary=f"L2 rejected the proposed fix ({pending.review.review_id}); nothing was saved to shared memory.",
                details={"review_id": pending.review.review_id, "note": decision.note},
            )
            self.store.add_trace(event)
            pending.run.events.append(event)
            return self._outcome(pending.run, pending.ticket, resolved=False, reused=False, quality=0.0, learning_id="", review_id=pending.review.review_id, stage="first_time")
        return self._finish_approved(pending, decision)

    def _finish_approved(self, pending: _PendingReview, decision: ReviewDecision) -> TicketOutcome:
        ticket, run, review, ctx = pending.ticket, pending.run, pending.review, pending.ctx
        approved_steps = [str(s).strip() for s in decision.steps if str(s).strip()]
        if not approved_steps:
            approved_steps = list(review.draft_steps)
        self.store.decide_review(review.review_id, "approve", decision.reviewer, approved_steps, decision.note)
        esc_conv = self._conversation(ESCALATION, ticket, "escalation")

        with Timed() as review_timer:
            note_llm = self.reasoner.complete(self._review_request(ticket, decision, approved_steps))
        note_text = str(note_llm.json().get("text") or decision.note or "Approved by L2.")

        title = decision.title or ticket.subject
        aliases = list(decision.aliases or [])
        root_cause = decision.root_cause or ""
        learning_text = self._learning_text(title, ticket, approved_steps, aliases, root_cause, decision, note_text)

        metadata = {
            "kind": "learning",
            "status": "approved",
            "family_id": ticket.family_id,
            "issue_signature": title.lower(),
            "aliases": aliases,
            "ticket_id": ticket.id,
            "review_id": review.review_id,
            "approved_by": decision.reviewer,
            "steps": approved_steps,
            "root_cause": root_cause,
        }
        with Timed() as mem_timer:
            added = normalize_record(
                self.meko.memory_add(
                    text=learning_text,
                    datapack_id=self.datapack_id,
                    agent_id=ESCALATION,
                    conversation_id=esc_conv,
                    run_id=review.review_id,
                    metadata=metadata,
                )
            )
            memory_id = _first(added, "memory_id", "id")
            if not memory_id:
                # Fallback: look it up by its unique title line.
                found = normalize_results(self.meko.memory_search(query=title, datapack_id=self.datapack_id, agent_id=ESCALATION, limit=3), "memory")
                for h in found:
                    if (h.metadata or {}).get("kind") == "learning" and h.text == learning_text:
                        memory_id = h.id
                        break
            if not memory_id:
                raise MekoToolError("memory_add returned no memory_id")
            run.tool_calls += 1
            promoted = normalize_record(
                self.meko.memory_promote(
                    memory_ids=[memory_id], datapack_id=self.datapack_id, agent_id=ESCALATION, conversation_id=esc_conv
                )
            )
            run.tool_calls += 1

        numbered = "\n".join(f"{i}. {s}" for i, s in enumerate(approved_steps, 1))
        resolution = f"{title} — approved fix (learning {memory_id}):\n{numbered}"

        esc_summary = (
            f"L2 approved ({decision.reviewer}). Saved learning {memory_id} with memory_add and promoted it "
            f"to the shared knowledge layer with memory_promote -> every agent can recall it."
        )
        self._record_turn(
            run,
            agent_id=ESCALATION,
            conversation_id=esc_conv,
            input_text=f"[{ticket.id}] L2 review {review.review_id} approved by {decision.reviewer}.\nNote: {decision.note}",
            output_text=json.dumps({"memory_id": memory_id, "promoted": True, "title": title, "steps": approved_steps}, ensure_ascii=False),
            reasoning=f"{note_text} Promoted to shared memory so the next agent reuses it instead of re-diagnosing.",
            plan=["memory_add", "memory_promote", "notify_knowledge_agent"],
            metadata={"ticket_id": ticket.id, "memory_id": memory_id, "review_id": review.review_id, "approved_steps": approved_steps, "promoted": True},
            llm=note_llm,
            action="save_learning",
            summary=esc_summary,
            tool_calls=[
                {"tool": "memory_add", "args": {"agent_id": ESCALATION, "metadata": {k: metadata[k] for k in ("kind", "status", "aliases", "ticket_id")}}, "result": {"memory_id": memory_id}},
                {"tool": "memory_promote", "args": {"memory_ids": [memory_id], "datapack_id": self.datapack_id}, "result": promoted},
            ],
            details={
                "review_id": review.review_id,
                "memory_id": memory_id,
                "learning_text": learning_text,
                "approved_steps": approved_steps,
                "approved_by": decision.reviewer,
                "promote_result": promoted,
            },
            latency_ms=review_timer.ms + mem_timer.ms,
        )

        # ------------- Knowledge agent: verify that the weak search is now fixed -------------
        self._verify_gap(ticket, run, ctx)

        ticket.status = "resolved"
        ticket.resolution = resolution
        ticket.reused_learning_id = ""
        ticket.first_time = True
        self.store.update_ticket(ticket.id, status="resolved", resolution=resolution, reused_learning_id="", first_time=True)
        quality = quality_rubric(resolution, ticket.family_id) if ticket.family_id else (1.0 if approved_steps else 0.5)
        return self._outcome(run, ticket, resolved=True, reused=False, quality=quality, learning_id=memory_id, review_id=review.review_id, stage="first_time")

    @staticmethod
    def _learning_text(
        title: str,
        ticket: Ticket,
        approved_steps: list[str],
        aliases: list[str],
        root_cause: str,
        decision: ReviewDecision,
        note_text: str,
    ) -> str:
        lines = [f"[Learning] {title}", f"Issue signature: {title.lower()}"]
        if aliases:
            lines.append("Aliases: " + ", ".join(aliases))
        if root_cause:
            lines.append(f"Root cause: {root_cause}")
        lines.append("Approved fix:")
        for i, step in enumerate(approved_steps, 1):
            lines.append(f"{i}. {step}")
        lines.append(
            f"Verification: approved by {decision.reviewer} on ticket {ticket.id} ({decision.note or note_text}); status approved."
        )
        return "\n".join(lines)

    def _verify_gap(self, ticket: Ticket, run: _TicketRun, ctx: ContextResult) -> dict[str, Any] | None:
        """selflearning_verify: replay the weak search that triggered the investigation."""
        try:
            log_id = ctx.log_id
            if not log_id and hasattr(self.meko, "selflearning_shortfalls"):
                sf = normalize_record(self.meko.selflearning_shortfalls("add_context", self.datapack_id))
                items = sf.get("shortfalls") or sf.get("results") or sf.get("searches") or []
                for item in items:
                    if isinstance(item, dict) and str(item.get("query", "")).strip() == ctx.query.strip():
                        log_id = str(item.get("log_id") or item.get("id") or "")
                        break
            if not log_id:
                return None
            with Timed() as timer:
                result = normalize_record(self.meko.selflearning_verify(self.datapack_id, log_id))
            run.tool_calls += 1
            outcome = str(result.get("outcome") or "unknown")
            before = result.get("before", "?")
            after = result.get("after", "?")
            summary = f"selflearning_verify replay of search {log_id}: {outcome} ({before} -> {after})."
            event = TraceEvent(
                ticket_id=ticket.id,
                seq=run.next_seq(),
                agent=KNOWLEDGE,
                action="verify_gap",
                summary=summary,
                tool_calls=[{"tool": "selflearning_verify", "args": {"datapack_id": self.datapack_id, "log_id": log_id}, "result": result}],
                latency_ms=round(timer.ms, 3),
                details={"log_id": log_id, "verify": result, "query": ctx.query},
            )
            self.store.add_trace(event)
            run.events.append(event)
            run.latency_ms += timer.ms
            return result
        except MekoError:
            return None

    # ------------------------------------------------------------------ artifact helper
    def publish_report(self, filename: str, content: bytes, content_type: str = "text/markdown", agent_id: str = KNOWLEDGE) -> dict[str, Any]:
        return normalize_record(
            self.meko.artifact_put(filename, content, content_type, self.datapack_id, agent_id=agent_id)
        )

    # ------------------------------------------------------------------ outcome
    @staticmethod
    def _outcome(
        run: _TicketRun,
        ticket: Ticket,
        *,
        resolved: bool,
        reused: bool,
        quality: float,
        learning_id: str,
        review_id: str = "",
        stage: str,
    ) -> TicketOutcome:
        return TicketOutcome(
            ticket_id=ticket.id,
            family_id=ticket.family_id,
            arm="meko",
            stage=stage,
            resolved=resolved,
            reused=reused,
            quality=round(quality, 3),
            steps=run.llm_calls,
            tool_calls=run.tool_calls,
            input_tokens=run.input_tokens,
            output_tokens=run.output_tokens,
            total_tokens=run.total_tokens,
            escalations=run.escalations,
            latency_ms=round(run.latency_ms, 3),
            learning_id=learning_id,
            review_id=review_id,
            events=list(run.events),
        )
