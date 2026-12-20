"""Reasoners (LLM adapters) and the token counter.

EchoDesk works with **no external LLM** by default: ``DeterministicReasoner`` is
a deterministic, offline stand-in that reads the same context blocks an LLM
would receive and returns structured JSON. The prompt text is assembled for
real and counted at every step, so the baseline (context stuffing) vs Meko
(compact retrieved context) token comparison is produced from actual prompt
contents. Set ``ECHODESK_LLM_BASE_URL`` + ``ECHODESK_LLM_API_KEY`` +
``ECHODESK_LLM_MODEL`` to route the exact same requests to any
OpenAI-compatible chat model; the provider's ``usage`` numbers are then used.
"""

from __future__ import annotations

import json
import os
import re
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from typing import Any, Protocol

# ---------------------------------------------------------------------------
# Token counter
# ---------------------------------------------------------------------------

# English word-ish tokens, numbers, Hangul syllables runs, CJK chars, punctuation.
# This is a deterministic estimate (not a provider tokenizer): about 1 token
# per English word/punctuation and 1 token per Hangul syllable, which is a
# conservative upper bound for modern BPE tokenizers. The *same* counter is
# applied to both evaluation arms, and Cloud LLM mode replaces these numbers
# with the provider's real `usage` totals.
_TOKEN_RE = re.compile(r"[A-Za-z0-9_]+|[가-힣]|[^\sA-Za-z0-9_]")


def count_tokens(text: str) -> int:
    if not text:
        return 0
    return len(_TOKEN_RE.findall(text))


# ---------------------------------------------------------------------------
# Requests / results
# ---------------------------------------------------------------------------


@dataclass
class LLMRequest:
    """A request to a reasoner.

    ``messages`` is the real chat prompt (used for token accounting and for a
    real LLM). ``task`` carries the structured context for the offline
    deterministic reasoner.
    """

    messages: list[dict[str, str]]
    task: dict[str, Any] = field(default_factory=dict)

    def prompt_text(self) -> str:
        return "\n".join(f"[{m.get('role', 'user')}] {m.get('content', '')}" for m in self.messages)


@dataclass
class LLMResult:
    text: str
    input_tokens: int
    output_tokens: int
    model: str = "deterministic-offline"

    @property
    def total_tokens(self) -> int:
        return self.input_tokens + self.output_tokens

    def json(self) -> dict[str, Any]:
        return parse_json_block(self.text)


class Reasoner(Protocol):
    model: str

    def complete(self, request: LLMRequest) -> LLMResult:  # pragma: no cover - protocol
        ...


def parse_json_block(text: str) -> dict[str, Any]:
    """Pull the first JSON object out of a model response (tolerates prose/fences)."""
    if not text:
        return {}
    text = text.strip()
    try:
        obj = json.loads(text)
        if isinstance(obj, dict):
            return obj
    except json.JSONDecodeError:
        pass
    fenced = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, re.S)
    if fenced:
        try:
            obj = json.loads(fenced.group(1))
            if isinstance(obj, dict):
                return obj
        except json.JSONDecodeError:
            pass
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end > start:
        try:
            obj = json.loads(text[start : end + 1])
            if isinstance(obj, dict):
                return obj
        except json.JSONDecodeError:
            pass
    return {}


# ---------------------------------------------------------------------------
# Deterministic offline reasoner
# ---------------------------------------------------------------------------


def _extract_fix_steps(learning_text: str) -> list[str]:
    """Parse the numbered steps under an 'Approved fix:' heading."""
    steps: list[str] = []
    lines = learning_text.splitlines()
    capture = False
    for line in lines:
        stripped = line.strip()
        if stripped.lower().startswith("approved fix"):
            capture = True
            continue
        if capture:
            if not stripped:
                if steps:
                    break
                continue
            m = re.match(r"^(?:\d+[.)]|-)\s+(.*)$", stripped)
            if m:
                steps.append(m.group(1).strip())
            elif stripped.lower().startswith("verification") or stripped.lower().startswith("aliases"):
                break
    return steps


def _extract_runbook_steps(kb_text: str) -> list[str]:
    steps: list[str] = []
    lines = kb_text.splitlines()
    capture = False
    for line in lines:
        stripped = line.strip()
        lower = stripped.lower()
        if lower.startswith("l1 runbook") or lower.startswith("resolution steps") or lower.startswith("diagnostic checklist"):
            capture = True
            continue
        if capture:
            if not stripped:
                if steps:
                    capture = False
                continue
            if stripped.startswith("#"):
                capture = False
                continue
            m = re.match(r"^(?:\d+[.)]|-|\*)\s+(.*)$", stripped)
            if m:
                steps.append(m.group(1).strip())
    return steps


class DeterministicReasoner:
    """Offline stand-in for an LLM: deterministic outputs derived from the context
    blocks in the request. Used for tests, the eval harness, and the demo when no
    model key is configured."""

    model = "deterministic-offline"

    # ---- entry point -----------------------------------------------------
    def complete(self, request: LLMRequest) -> LLMResult:
        kind = request.task.get("kind", "generic")
        input_tokens = count_tokens(request.prompt_text())
        if kind == "classify":
            payload = self._classify(request.task)
        elif kind == "resolve":
            payload = self._resolve(request.task)
        elif kind == "review_note":
            payload = self._review_note(request.task)
        else:
            payload = {"text": request.task.get("echo", "")}
        text = json.dumps(payload, ensure_ascii=False)
        return LLMResult(text=text, input_tokens=input_tokens, output_tokens=count_tokens(text), model=self.model)

    # ---- task handlers ----------------------------------------------------
    def _classify(self, task: dict[str, Any]) -> dict[str, Any]:
        ticket_text = (task.get("ticket_text") or "").lower()
        best_cat, best_hits = "General", 0
        for cat in task.get("categories", []):
            hits = 0
            for phrase in cat.get("phrases", []):
                p = phrase.lower()
                if p and p in ticket_text:
                    hits += 1 + len(p.split()) * 0.1
            if hits > best_hits:
                best_cat, best_hits = cat.get("category", "General"), hits
        confidence = 0.86 if best_hits >= 2 else (0.74 if best_hits >= 1 else 0.4)
        return {
            "category": best_cat,
            "confidence": confidence,
            "reasoning": f"The ticket mentions {best_hits:.1f} weighted classifier phrases for '{best_cat}'.",
        }

    def _resolve(self, task: dict[str, Any]) -> dict[str, Any]:
        blocks = task.get("context_blocks", [])
        reuse_threshold = float(task.get("reuse_threshold", 0.72))
        learning_blocks = [
            b
            for b in blocks
            if b.get("source") == "memory"
            and (b.get("metadata") or {}).get("kind") == "learning"
            and (b.get("metadata") or {}).get("status") == "approved"
            and float(b.get("score", 0)) >= reuse_threshold
        ]
        if learning_blocks:
            top = max(learning_blocks, key=lambda b: float(b.get("score", 0)))
            steps = _extract_fix_steps(top.get("text", ""))
            if steps:
                learning_id = (top.get("metadata") or {}).get("learning_id") or top.get("id", "")
                numbered = "\n".join(f"{i}. {s}" for i, s in enumerate(steps, 1))
                resolution = (
                    f"Reused approved learning {learning_id} from shared memory "
                    f"(relevance {float(top.get('score', 0)):.2f}).\n{numbered}"
                )
                return {
                    "confidence": round(max(0.8, float(top.get("score", 0))), 2),
                    "escalated": False,
                    "reused": True,
                    "learning_id": learning_id,
                    "source": f"learning:{learning_id}",
                    "resolution": resolution,
                    "steps": steps,
                    "reasoning": "A verified fix for this issue was found in shared memory; no re-diagnosis needed.",
                }
        # No reusable learning -> draft from the knowledge base, pending L2 review.
        kb_blocks = sorted(
            [b for b in blocks if b.get("source") == "knowledge_base"], key=lambda b: float(b.get("score", 0)), reverse=True
        )
        steps: list[str] = []
        sources: list[str] = []
        for b in kb_blocks[:3]:
            extracted = _extract_runbook_steps(b.get("text", ""))
            if extracted:
                sources.append(b.get("id", ""))
                for s in extracted:
                    if s not in steps:
                        steps.append(s)
            if len(steps) >= 5:
                break
        steps = steps[:5]
        if not steps:
            steps = [
                "Reproduce the issue and collect the account, timestamp and error code.",
                "Escalate to L2 with the reproduction details.",
            ]
        numbered = "\n".join(f"{i}. {s}" for i, s in enumerate(steps, 1))
        resolution = (
            "Proposed fix (pending L2 verification), drafted from the knowledge base:\n"
            f"{numbered}\nL2 confirmation needed before this is stored as a learning."
        )
        return {
            "confidence": 0.55,
            "escalated": True,
            "reused": False,
            "learning_id": "",
            "source": ", ".join(s for s in sources if s) or "escalation-template",
            "resolution": resolution,
            "steps": steps,
            "reasoning": "No verified learning matched; drafted from KB runbook and escalated for human confirmation.",
        }

    def _review_note(self, task: dict[str, Any]) -> dict[str, Any]:
        return {"text": task.get("note", "Approved by reviewer.")}


# ---------------------------------------------------------------------------
# OpenAI-compatible reasoner (optional)
# ---------------------------------------------------------------------------


class OpenAICompatibleReasoner:
    """Calls any OpenAI-compatible ``/chat/completions`` endpoint with the
    standard library (urllib). Token counts come from the provider's ``usage``.
    """

    def __init__(
        self,
        base_url: str,
        api_key: str,
        model: str,
        timeout: float = 60.0,
        temperature: float = 0.0,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.model = model
        self.timeout = timeout
        self.temperature = temperature

    @classmethod
    def from_env(cls) -> "OpenAICompatibleReasoner | None":
        base_url = os.environ.get("ECHODESK_LLM_BASE_URL", "").strip()
        api_key = os.environ.get("ECHODESK_LLM_API_KEY", "").strip()
        model = os.environ.get("ECHODESK_LLM_MODEL", "").strip()
        if not (base_url and api_key and model):
            return None
        return cls(base_url=base_url, api_key=api_key, model=model)

    def complete(self, request: LLMRequest) -> LLMResult:
        url = f"{self.base_url}/chat/completions"
        body = json.dumps(
            {
                "model": self.model,
                "messages": request.messages,
                "temperature": self.temperature,
            }
        ).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=body,
            method="POST",
            headers={
                "Authorization": f"Bearer {self.api_key}",
                "Content-Type": "application/json",
                "User-Agent": "echodesk/0.1",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:  # pragma: no cover - network path
            detail = exc.read().decode("utf-8", "replace")[:400]
            raise RuntimeError(f"LLM request failed: HTTP {exc.code}: {detail}") from exc
        text = ""
        try:
            text = payload["choices"][0]["message"]["content"] or ""
        except (KeyError, IndexError, TypeError):
            text = ""
        usage = payload.get("usage") or {}
        input_tokens = int(usage.get("prompt_tokens") or count_tokens(request.prompt_text()))
        output_tokens = int(usage.get("completion_tokens") or count_tokens(text))
        return LLMResult(text=text, input_tokens=input_tokens, output_tokens=output_tokens, model=self.model)


def default_reasoner() -> Reasoner:
    """A real LLM if one is configured in the environment, else the offline reasoner."""
    return OpenAICompatibleReasoner.from_env() or DeterministicReasoner()


class Timed:
    """Tiny helper to measure a block's wall-clock time in ms."""

    def __enter__(self) -> "Timed":
        self.start = time.perf_counter()
        self.ms = 0.0
        return self

    def __exit__(self, *exc: Any) -> None:
        self.ms = (time.perf_counter() - self.start) * 1000.0
