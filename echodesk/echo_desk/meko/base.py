"""Meko client interface and response normalisation.

EchoDesk talks to Meko through the MCP tools documented at
https://docs.mekodata.ai/reference/mcp-server/ . Two implementations share the
same interface:

* ``CloudMekoClient``  — Meko Cloud (https://mcp.mekodata.ai/mcp) with a
  personal API key (``mko_tkn_...``).
* ``LocalMeko``        — an offline, SQLite-backed engine that implements the
  same tool contract for development, tests and judge demos without an account.

The normalisers below make the agent code tolerant of small shape differences
between the local engine and Meko Cloud responses.
"""

from __future__ import annotations

import json
from typing import Any

from ..models import ContextResult, Hit


class MekoError(RuntimeError):
    """Base error for Meko calls."""


class MekoToolError(MekoError):
    """A Meko MCP tool returned an error result."""


class MekoQuotaError(MekoError):
    """The Free tier limit for a meter was reached (``free_tier_limit_reached``)."""

    def __init__(self, message: str, metric_name: str = "") -> None:
        super().__init__(message)
        self.metric_name = metric_name


class MekoClient:
    """Interface shared by CloudMekoClient and LocalMeko. Method names mirror the
    Meko MCP tools; arguments use the documented MCP argument names."""

    mode: str = "base"

    # -- datapacks ---------------------------------------------------------
    def datapack_create(self, name: str, description: str = "") -> dict[str, Any]:  # pragma: no cover
        raise NotImplementedError

    def datapack_list(self, query: str = "", limit: int = 50) -> dict[str, Any]:  # pragma: no cover
        raise NotImplementedError

    def datapack_describe(self, datapack_id: str) -> dict[str, Any]:  # pragma: no cover
        raise NotImplementedError

    # -- context -----------------------------------------------------------
    def context_search(
        self,
        query: str,
        datapack_id: str,
        agent_id: str = "",
        conversation_id: str = "",
        limit: int = 10,
        force_source: str = "auto",
    ) -> dict[str, Any]:  # pragma: no cover
        raise NotImplementedError

    # -- memory ------------------------------------------------------------
    def memory_add(
        self,
        text: str,
        datapack_id: str,
        agent_id: str = "",
        conversation_id: str = "",
        run_id: str = "",
        metadata: dict[str, Any] | None = None,
    ) -> dict[str, Any]:  # pragma: no cover
        raise NotImplementedError

    def memory_search(
        self,
        query: str,
        datapack_id: str,
        agent_id: str = "",
        conversation_id: str = "",
        limit: int = 10,
    ) -> dict[str, Any]:  # pragma: no cover
        raise NotImplementedError

    def memory_get_by_id(self, memory_id: str, datapack_id: str, agent_id: str = "") -> dict[str, Any]:  # pragma: no cover
        raise NotImplementedError

    def memory_promote(
        self, memory_ids: list[str], datapack_id: str, agent_id: str = "", conversation_id: str = ""
    ) -> dict[str, Any]:  # pragma: no cover
        raise NotImplementedError

    # -- knowledge base ------------------------------------------------------
    def knowledgebase_search(
        self, query: str, datapack_id: str, agent_id: str = "", conversation_id: str = "", limit: int = 5
    ) -> dict[str, Any]:  # pragma: no cover
        raise NotImplementedError

    def knowledgebase_upload_document(
        self,
        filename: str,
        content: bytes,
        datapack_id: str,
        conversation_id: str = "",
    ) -> dict[str, Any]:  # pragma: no cover
        raise NotImplementedError

    def knowledgebase_document_status(self, document_key: str, datapack_id: str, conversation_id: str = "") -> dict[str, Any]:  # pragma: no cover
        raise NotImplementedError

    # -- conversations -------------------------------------------------------
    def conversation_create(
        self,
        agent_id: str,
        session_id: str,
        datapack_id: str,
        title: str = "",
        metadata: dict[str, Any] | None = None,
    ) -> dict[str, Any]:  # pragma: no cover
        raise NotImplementedError

    def conversation_add_message(
        self,
        conversation_id: str,
        datapack_id: str,
        input: str,
        output: str,
        agent_id: str = "",
        reasoning: str = "",
        plan: list[str] | None = None,
        metadata: dict[str, Any] | None = None,
        seed: str = "",
    ) -> dict[str, Any]:  # pragma: no cover
        raise NotImplementedError

    def conversation_get(
        self, conversation_id: str, datapack_id: str, agent_id: str = "", include_messages: bool = True
    ) -> dict[str, Any]:  # pragma: no cover
        raise NotImplementedError

    def conversation_list(self, datapack_id: str, agent_id: str = "", limit: int = 20) -> dict[str, Any]:  # pragma: no cover
        raise NotImplementedError

    def track_token_usage(
        self,
        conversation_id: str,
        datapack_id: str,
        input_tokens: int,
        output_tokens: int,
        total_tokens: int,
        model: str = "",
        name: str = "",
        message_id: str = "",
    ) -> dict[str, Any]:  # pragma: no cover
        raise NotImplementedError

    # -- artifacts -----------------------------------------------------------
    def artifact_put(
        self,
        filename: str,
        content: bytes,
        content_type: str,
        datapack_id: str,
        agent_id: str = "",
        conversation_id: str = "",
    ) -> dict[str, Any]:  # pragma: no cover
        raise NotImplementedError

    def artifact_get(self, content_hash: str, datapack_id: str, agent_id: str = "") -> dict[str, Any]:  # pragma: no cover
        raise NotImplementedError

    # -- self-learning -------------------------------------------------------
    def selflearning_status(self, datapack_id: str, last: int = 14) -> dict[str, Any]:  # pragma: no cover
        raise NotImplementedError

    def selflearning_shortfalls(self, todo_id: str, datapack_id: str, last: int = 14) -> dict[str, Any]:  # pragma: no cover
        raise NotImplementedError

    def selflearning_verify(self, datapack_id: str, log_id: str = "") -> dict[str, Any]:  # pragma: no cover
        raise NotImplementedError

    def health(self) -> dict[str, Any]:  # pragma: no cover
        raise NotImplementedError


# ---------------------------------------------------------------------------
# Normalisation helpers
# ---------------------------------------------------------------------------


def _maybe_json(value: Any) -> Any:
    if isinstance(value, str):
        s = value.strip()
        if s[:1] in "{[":
            try:
                return json.loads(s)
            except json.JSONDecodeError:
                return value
    return value


def _unwrap(payload: Any) -> dict[str, Any]:
    """Return a dict payload, unwrapping common envelopes such as {"data": {...}}."""
    payload = _maybe_json(payload)
    if isinstance(payload, list):
        return {"results": payload}
    if not isinstance(payload, dict):
        return {"text": str(payload)}
    for key in ("data", "result"):
        inner = payload.get(key)
        if isinstance(inner, dict) and not any(k in payload for k in ("results", "memory", "knowledge_base", "conversation")):
            merged = dict(payload)
            merged.pop(key, None)
            merged.update(inner)
            return merged
    return payload


def _to_hit(raw: Any, source: str) -> Hit | None:
    raw = _maybe_json(raw)
    if isinstance(raw, str):
        return Hit(source=source, text=raw, score=0.0)
    if not isinstance(raw, dict):
        return None
    text = (
        raw.get("text")
        or raw.get("content")
        or raw.get("snippet")
        or raw.get("chunk")
        or raw.get("memory")
        or raw.get("message")
        or ""
    )
    if isinstance(text, (dict, list)):
        text = json.dumps(text, ensure_ascii=False)
    score_raw = raw.get("score", raw.get("relevance", raw.get("similarity", raw.get("similarity_score", 0.0))))
    try:
        score = float(score_raw)
    except (TypeError, ValueError):
        score = 0.0
    if score > 1.0:  # some backends return 0-100
        score = score / 100.0
    meta = raw.get("metadata") or {}
    if isinstance(meta, str):
        meta = _maybe_json(meta)
        if not isinstance(meta, dict):
            meta = {}
    ident = str(
        raw.get("memory_id")
        or raw.get("document_id")
        or raw.get("conversation_id")
        or raw.get("id")
        or ""
    )
    return Hit(source=source, text=str(text), score=round(score, 3), id=ident, metadata=meta, agent_id=str(raw.get("agent_id") or ""))


def _bucket_results(bucket: Any) -> list[Any]:
    bucket = _maybe_json(bucket)
    if bucket is None:
        return []
    if isinstance(bucket, list):
        return bucket
    if isinstance(bucket, dict):
        for key in ("results", "hits", "items", "matches", "memories", "documents", "conversations"):
            value = bucket.get(key)
            if isinstance(value, list):
                return value
    return []


def normalize_results(payload: Any, source: str = "memory") -> list[Hit]:
    payload = _unwrap(payload)
    raws: list[Any] = []
    for key in ("results", "hits", "items", "matches", "memories", "documents", "conversations"):
        if isinstance(payload.get(key), list):
            raws = payload[key]
            break
    if not raws and isinstance(payload.get("max_score"), (int, float)) and not raws:
        return []
    hits = [h for h in (_to_hit(r, source) for r in raws) if h is not None]
    return hits


def normalize_context(payload: Any, query: str = "") -> ContextResult:
    payload = _unwrap(payload)
    memory_raw = payload.get("memory") or payload.get("memories") or []
    kb_raw = payload.get("knowledge_base") or payload.get("knowledge") or payload.get("knowledgebase") or []
    conv_raw = payload.get("conversation") or payload.get("conversations") or []

    def hits(raw: Any, source: str) -> list[Hit]:
        out = []
        for item in _bucket_results(raw):
            h = _to_hit(item, source)
            if h is not None:
                out.append(h)
        return sorted(out, key=lambda h: h.score, reverse=True)

    memory = hits(memory_raw, "memory")
    kb = hits(kb_raw, "knowledge_base")
    conv = hits(conv_raw, "conversation")
    all_hits = memory + kb + conv
    best = max((h.score for h in all_hits), default=0.0)

    mq = payload.get("match_quality")
    score = best
    band = ""
    if isinstance(mq, dict):
        try:
            score = float(mq.get("score", mq.get("overall", best)))
        except (TypeError, ValueError):
            score = best
        band = str(mq.get("band", ""))
    elif isinstance(mq, str):
        band = mq
    if not band:
        band = "high" if score >= 0.72 else ("mid" if score >= 0.45 else "low")
    if score == 0.0 and best:
        score = best
    hint = str(payload.get("agent_hint") or "")
    if not hint:
        if band == "high":
            hint = "Strong match: check the top memory hit before re-diagnosing."
        elif band == "mid":
            hint = "Partial match: combine the hits with the knowledge base."
        else:
            hint = "Weak match: knowledge may be missing. Consider capturing a new learning after verification."
    log_id = str(payload.get("log_id") or payload.get("search_log_id") or "")
    memory_best = max((h.score for h in memory), default=0.0)
    lm = payload.get("learning_match")
    if isinstance(lm, dict):
        try:
            memory_best = max(memory_best, float(lm.get("score", 0.0)))
        except (TypeError, ValueError):
            pass
    return ContextResult(
        query=str(payload.get("query") or query),
        score=round(score, 3),
        band=band,
        agent_hint=hint,
        memory=memory,
        knowledge_base=kb,
        conversation=conv,
        log_id=log_id,
        memory_score=round(memory_best, 3),
        raw=payload,
    )


def normalize_record(payload: Any) -> dict[str, Any]:
    """Unwrap a single-record response such as {"memory_id": ...} or {"data": {...}}."""
    payload = _maybe_json(payload)
    if isinstance(payload, dict):
        return _unwrap(payload)
    return {"text": str(payload)}


def first_id(record: dict[str, Any], *keys: str) -> str:
    for key in keys:
        value = record.get(key)
        if isinstance(value, (str, int)) and str(value):
            return str(value)
        if isinstance(value, dict):
            nested = first_id(value, *keys)
            if nested:
                return nested
    return ""
