"""Data models shared by the EchoDesk pipeline, the Meko adapters and the eval harness."""

from __future__ import annotations

from dataclasses import dataclass, field, asdict
from typing import Any


# ---------------------------------------------------------------------------
# Tickets
# ---------------------------------------------------------------------------


@dataclass
class Ticket:
    id: str
    channel: str  # email | chat | phone
    customer: str
    subject: str
    body: str
    created_at: str = ""
    # Ground truth is used only by the eval harness / scripted reviewer.
    # It is never shown to the agents.
    family_id: str = ""
    variant: int = 0
    language: str = "en"
    status: str = "open"  # open | pending_review | resolved | rejected
    resolution: str = ""
    reused_learning_id: str = ""
    first_time: bool = True

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)


# ---------------------------------------------------------------------------
# Search results (normalised across the local Meko engine and Meko Cloud)
# ---------------------------------------------------------------------------


@dataclass
class Hit:
    source: str  # memory | knowledge_base | conversation
    text: str
    score: float = 0.0
    id: str = ""
    metadata: dict[str, Any] = field(default_factory=dict)
    agent_id: str = ""

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class ContextResult:
    query: str
    score: float = 0.0
    band: str = "low"  # high | mid | low
    agent_hint: str = ""
    memory: list[Hit] = field(default_factory=list)
    knowledge_base: list[Hit] = field(default_factory=list)
    conversation: list[Hit] = field(default_factory=list)
    log_id: str = ""
    memory_score: float = 0.0  # best score in the memory bucket (shared learnings)
    raw: dict[str, Any] = field(default_factory=dict)

    def best_learning(self, min_score: float = 0.0) -> Hit | None:
        """Best shared, approved learning in the memory bucket."""
        for hit in sorted(self.memory, key=lambda h: h.score, reverse=True):
            meta = hit.metadata or {}
            if meta.get("kind") == "learning" and meta.get("status") == "approved":
                if hit.score >= min_score:
                    return hit
        return None

    def as_dict(self) -> dict[str, Any]:
        return {
            "query": self.query,
            "score": self.score,
            "band": self.band,
            "agent_hint": self.agent_hint,
            "memory": [h.as_dict() for h in self.memory],
            "knowledge_base": [h.as_dict() for h in self.knowledge_base],
            "conversation": [h.as_dict() for h in self.conversation],
            "log_id": self.log_id,
            "memory_score": self.memory_score,
        }


# ---------------------------------------------------------------------------
# Traces
# ---------------------------------------------------------------------------


@dataclass
class TraceEvent:
    ticket_id: str
    seq: int
    agent: str
    action: str
    summary: str
    tool_calls: list[dict[str, Any]] = field(default_factory=list)
    input_tokens: int = 0
    output_tokens: int = 0
    latency_ms: float = 0.0
    details: dict[str, Any] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class ReviewItem:
    review_id: str
    ticket_id: str
    subject: str
    draft_resolution: str
    draft_steps: list[str]
    kb_docs: list[str]
    status: str = "pending"  # pending | approved | rejected
    created_at: str = ""
    decided_at: str = ""
    decided_by: str = ""
    approved_steps: list[str] = field(default_factory=list)
    note: str = ""
    # L2 reference the human reviewer can look at (never shown to the agents).
    l2_reference: dict[str, Any] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class TicketOutcome:
    ticket_id: str
    family_id: str
    arm: str  # "meko" | "baseline"
    stage: str  # "first_time" | "repeat"
    resolved: bool
    reused: bool
    quality: float
    steps: int
    tool_calls: int
    input_tokens: int
    output_tokens: int
    total_tokens: int
    escalations: int
    latency_ms: float
    learning_id: str = ""
    review_id: str = ""
    events: list[TraceEvent] = field(default_factory=list)

    @property
    def correct(self) -> bool:
        return self.resolved and self.quality >= 0.8

    def as_dict(self) -> dict[str, Any]:
        d = asdict(self)
        d["correct"] = self.correct
        return d
