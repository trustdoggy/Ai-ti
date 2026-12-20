"""Live local web UI for EchoDesk (Python standard library only).

    python -m echo_desk.cli serve          # http://127.0.0.1:8000

GET  /                       live UI (web/index.html)
GET  /api/state              tickets, reviews, traces, learnings, self-learning status
POST /api/reset              reset the demo workspace (local mode) and reseed KB + tickets
POST /api/tickets/<id>/handle   run triage -> resolve (reuse or investigate) for one ticket
POST /api/reviews/<id>/decide   {"decision": "approve"|"reject", "decided_by": "...", "note": "...", "steps": [...]}
GET  /api/eval               summary from results/eval_results.json (if present)
"""

from __future__ import annotations

import json
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import urlparse

from .agents import DATAPACK_NAME, EchoDeskPipeline, PipelineConfig
from .eval import PROJECT_ROOT, _per_ticket_row, _safe_selflearning_status
from .llm import default_reasoner
from .meko import LocalMeko, MekoError, get_meko_client, normalize_results
from .models import Ticket, TicketOutcome
from .store import get_store
from .tickets import generate_tickets


class AppState:
    def __init__(self) -> None:
        self.lock = threading.RLock()
        self.meko = get_meko_client()
        self.store = get_store()
        self.reasoner = default_reasoner()
        self.pipeline: EchoDeskPipeline | None = None
        self.tickets: dict[str, Ticket] = {}
        self.reset()

    def reset(self) -> None:
        with self.lock:
            if isinstance(self.meko, LocalMeko):
                self.meko.reset()
            self.store.clear()
            self.pipeline = EchoDeskPipeline.bootstrap(self.meko, self.store, self.reasoner, seed_kb=True)
            self.tickets = {}
            for t in generate_tickets():
                self.tickets[t.id] = t
                self.store.save_ticket(t)

    # ---- views -----------------------------------------------------------
    def _outcome_json(self, o: TicketOutcome) -> dict[str, Any]:
        d = _per_ticket_row(o)
        d["events"] = [
            {
                "seq": e.seq, "agent": e.agent, "action": e.action, "summary": e.summary,
                "input_tokens": e.input_tokens, "output_tokens": e.output_tokens,
                "latency_ms": e.latency_ms, "tool_calls": e.tool_calls,
            }
            for e in o.events
        ]
        return d

    def _learnings(self) -> list[dict[str, Any]]:
        assert self.pipeline is not None
        try:
            hits = normalize_results(self.meko.memory_search(query="Learning approved fix", datapack_id=self.pipeline.datapack_id, agent_id="", limit=100), "memory")
        except MekoError:
            return []
        out = []
        for h in hits:
            meta = h.metadata or {}
            if meta.get("kind") != "learning":
                continue
            out.append({"memory_id": h.id, "title": meta.get("issue_signature", ""), "text": h.text, "aliases": meta.get("aliases", []), "ticket_id": meta.get("ticket_id", ""), "approved_by": meta.get("approved_by", "")})
        return out

    def state(self) -> dict[str, Any]:
        assert self.pipeline is not None
        with self.lock:
            tickets = [t.as_dict() for t in self.store.list_tickets()]
            reviews = [r.as_dict() for r in self.store.list_reviews()]
            trace_rows = self.store.list_traces()
            # Stored trace details for the UI (long text is capped for display)
            out_traces: dict[str, list[dict[str, Any]]] = {}
            for evt in trace_rows:
                details = evt.details or {}
                ctx = details.get("context_search")
                if isinstance(ctx, dict):
                    for bucket in ("memory", "knowledge_base", "conversation"):
                        for hit in ctx.get(bucket, [])[:4]:
                            if isinstance(hit.get("text"), str):
                                hit["text"] = hit["text"][:500]
                for key in ("learning_text",):
                    if isinstance(details.get(key), str):
                        details[key] = details[key][:1200]
                out_traces.setdefault(evt.ticket_id, []).append(
                    {
                        "seq": evt.seq, "agent": evt.agent, "action": evt.action, "summary": evt.summary,
                        "input_tokens": evt.input_tokens, "output_tokens": evt.output_tokens,
                        "latency_ms": evt.latency_ms, "tool_calls": evt.tool_calls, "details": details,
                    }
                )
            summary = {
                "tickets": len(tickets),
                "resolved": sum(1 for t in self.store.list_tickets() if t.status == "resolved"),
                "pending_review": sum(1 for t in self.store.list_tickets() if t.status == "pending_review"),
                "open": sum(1 for t in self.store.list_tickets() if t.status == "open"),
                "learnings": len(self._learnings()),
                "reviews_pending": sum(1 for r in self.store.list_reviews() if r.status == "pending"),
                "reviews_approved": sum(1 for r in self.store.list_reviews() if r.status == "approved"),
            }
            eval_summary = None
            eval_path = os.path.join(PROJECT_ROOT, "results", "eval_results.json")
            if os.path.exists(eval_path):
                try:
                    with open(eval_path, "r", encoding="utf-8") as fh:
                        eval_summary = json.load(fh).get("summary")
                except (OSError, json.JSONDecodeError):
                    eval_summary = None
            return {
                "meta": {
                    "datapack_id": self.pipeline.datapack_id,
                    "datapack": DATAPACK_NAME,
                    "meko_mode": self.meko.mode,
                    "reasoner": getattr(self.reasoner, "model", "unknown"),
                    "reuse_threshold": self.pipeline.config.reuse_threshold,
                },
                "summary": summary,
                "tickets": tickets,
                "reviews": reviews,
                "traces": out_traces,
                "learnings": self._learnings(),
                "selflearning": _safe_selflearning_status(self.meko, self.pipeline.datapack_id),
                "eval": eval_summary,
            }

    # ---- actions ---------------------------------------------------------
    def handle_ticket(self, ticket_id: str) -> dict[str, Any]:
        assert self.pipeline is not None
        with self.lock:
            ticket = self.store.get_ticket(ticket_id)
            if ticket is None:
                raise KeyError(f"ticket not found: {ticket_id}")
            if ticket.status == "resolved":
                return {"skipped": True, "reason": "already resolved", "ticket": ticket.as_dict()}
            if ticket.status == "pending_review":
                pending = [r for r in self.store.list_reviews("pending") if r.ticket_id == ticket_id]
                return {"skipped": True, "reason": "awaiting L2 review", "review_id": pending[0].review_id if pending else ""}
            outcome = self.pipeline.handle_ticket(ticket, reviewer=None)
            return {"skipped": False, "outcome": self._outcome_json(outcome), "pending_reviews": self.pipeline.pending_reviews()}

    def decide_review(self, review_id: str, decision: str, decided_by: str, steps: list[str] | None, note: str) -> dict[str, Any]:
        assert self.pipeline is not None
        with self.lock:
            if review_id not in self.pipeline.pending_reviews():
                raise KeyError(f"review is not pending in this session: {review_id}")
            outcome = self.pipeline.resolve_review(review_id, decision, decided_by=decided_by or "Support lead", steps=steps, note=note)
            return {"outcome": self._outcome_json(outcome)}


class Handler(BaseHTTPRequestHandler):
    server_version = "EchoDesk/0.1"

    @property
    def app(self) -> AppState:
        return self.server.app  # type: ignore[attr-defined]

    def log_message(self, fmt: str, *args: Any) -> None:  # quieter logs
        if "/api/" in (args[0] if args else ""):
            super().log_message(fmt, *args)

    # ---- responses -------------------------------------------------------
    def _send(self, status: int, body: bytes, content_type: str) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _json(self, status: int, payload: Any) -> None:
        self._send(status, json.dumps(payload, ensure_ascii=False, default=str).encode("utf-8"), "application/json; charset=utf-8")

    def _read_json(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            return {}

    # ---- routes ----------------------------------------------------------
    def do_GET(self) -> None:  # noqa: N802
        path = urlparse(self.path).path
        if path in ("/", "/index.html"):
            file_path = os.path.join(PROJECT_ROOT, "web", "index.html")
            if not os.path.exists(file_path):
                self._json(404, {"error": "web/index.html not found"})
                return
            with open(file_path, "rb") as fh:
                self._send(200, fh.read(), "text/html; charset=utf-8")
            return
        if path == "/api/state":
            try:
                self._json(200, self.app.state())
            except Exception as exc:  # pragma: no cover - defensive
                self._json(500, {"error": str(exc)})
            return
        if path == "/api/eval":
            eval_path = os.path.join(PROJECT_ROOT, "results", "eval_results.json")
            if not os.path.exists(eval_path):
                self._json(404, {"error": "run `python -m echo_desk.cli eval` first"})
                return
            with open(eval_path, "r", encoding="utf-8") as fh:
                self._json(200, json.load(fh)["summary"])
            return
        if path == "/favicon.ico":
            self._send(204, b"", "image/x-icon")
            return
        self._json(404, {"error": "not found"})

    def do_POST(self) -> None:  # noqa: N802
        path = urlparse(self.path).path
        try:
            if path == "/api/reset":
                with self.app.lock:
                    self.app.reset()
                self._json(200, {"ok": True, "state": self.app.state()})
                return
            if path.startswith("/api/tickets/") and path.endswith("/handle"):
                ticket_id = path[len("/api/tickets/") : -len("/handle")].strip("/")
                self._json(200, self.app.handle_ticket(ticket_id))
                return
            if path.startswith("/api/reviews/") and path.endswith("/decide"):
                review_id = path[len("/api/reviews/") : -len("/decide")].strip("/")
                body = self._read_json()
                decision = str(body.get("decision") or "approve")
                result = self.app.decide_review(
                    review_id,
                    decision,
                    str(body.get("decided_by") or "Support lead"),
                    body.get("steps") if isinstance(body.get("steps"), list) else None,
                    str(body.get("note") or ""),
                )
                self._json(200, result)
                return
            self._json(404, {"error": "not found"})
        except KeyError as exc:
            self._json(404, {"error": str(exc)})
        except MekoError as exc:
            self._json(502, {"error": f"Meko error: {exc}"})
        except Exception as exc:  # pragma: no cover - defensive
            self._json(500, {"error": f"{type(exc).__name__}: {exc}"})


def make_server(host: str = "127.0.0.1", port: int = 8000, app: AppState | None = None) -> ThreadingHTTPServer:
    server = ThreadingHTTPServer((host, port), Handler)
    server.app = app or AppState()  # type: ignore[attr-defined]
    return server


def serve(host: str = "127.0.0.1", port: int = 8000) -> None:
    server = make_server(host, port)
    mode = server.app.meko.mode  # type: ignore[attr-defined]
    print(f"EchoDesk live UI on http://{host}:{port}  (meko mode: {mode})")
    print("Demo flow: Reset -> Handle T-1001 -> review appears -> Approve -> Handle T-1013 (reuse) -> open a ticket to see its trace.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping.")
    finally:
        server.server_close()


if __name__ == "__main__":  # pragma: no cover
    serve()
