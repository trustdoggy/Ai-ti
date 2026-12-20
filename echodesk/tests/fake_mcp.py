"""A spec-faithful fake of the Meko Cloud MCP endpoint for offline tests.

Implements the subset of Meko MCP tools EchoDesk calls, over Streamable HTTP:
initialize (SSE response + Mcp-Session-Id), notifications/initialized (202),
tools/call (JSON-RPC result with a text content block).
"""

from __future__ import annotations

import hashlib
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from echo_desk.meko.local import band_for, relevance


class FakeMekoState:
    def __init__(self) -> None:
        self.lock = threading.RLock()
        self.headers_seen: list[dict[str, str]] = []
        self.calls: list[tuple[str, dict]] = []
        self.datapacks = {"dp_fake_cloud": {"datapack_id": "dp_fake_cloud", "name": "support-agents", "description": ""}}
        self.memories: dict[str, dict] = {}
        self.documents: dict[str, dict] = {}
        self.conversations: dict[str, dict] = {}
        self.messages: list[dict] = []
        self.token_usage: list[dict] = []
        self.artifacts: dict[str, dict] = {}
        self.searches: list[dict] = []
        self._n = 0

    def _id(self, prefix: str) -> str:
        self._n += 1
        return f"{prefix}_{self._n:04d}"

    # ---- tools -----------------------------------------------------------
    def tool(self, name: str, args: dict):
        with self.lock:
            if args.get("query") == "__error__":
                return {"__isError__": "tool failed for __error__"}
            if args.get("query") == "__quota__":
                return {"__isError__": json.dumps({"error": "free_tier_limit_reached", "metric_name": "context_searches"})}
            self.calls.append((name, args))
            handler = getattr(self, "_tool_" + name, None)
            if handler is None:
                return {"__isError__": f"unknown tool {name}"}
            return handler(args)

    def _tool_datapack_create(self, a):
        return {"datapack_id": "dp_fake_cloud", "name": a.get("name"), "created": False}

    def _tool_datapack_list(self, a):
        return {"datapacks": list(self.datapacks.values()), "total": len(self.datapacks)}

    def _tool_datapack_describe(self, a):
        return {"datapack_id": a.get("datapack_id"), "name": "support-agents", "memory_count": len(self.memories)}

    def _tool_knowledgebase_upload_document(self, a):
        doc_id = "doc_" + hashlib.sha1(a.get("filename", "").encode()).hexdigest()[:10]
        if doc_id not in self.documents:
            import base64

            try:
                content = base64.b64decode(a.get("content_head_base64", "")).decode("utf-8", "replace")
            except Exception:
                content = ""
            self.documents[doc_id] = {"document_id": doc_id, "filename": a.get("filename"), "content": content, "text": content}
        return {"already_uploaded": True, "document_id": doc_id, "state": "completed"}

    def _tool_knowledgebase_search(self, a):
        results = []
        for doc in self.documents.values():
            content = doc.get("content") or doc.get("filename", "")
            s = relevance(a.get("query", ""), content)
            if s > 0:
                results.append({"document_id": doc["document_id"], "filename": doc["filename"], "text": content[:600], "score": s, "metadata": {"filename": doc["filename"]}})
        results.sort(key=lambda h: h["score"], reverse=True)
        return {"results": results[: a.get("limit", 5)]}

    def _tool_memory_add(self, a):
        mid = self._id("mem_cloud")
        self.memories[mid] = {"memory_id": mid, "text": a.get("text", ""), "metadata": a.get("metadata") or {}, "agent_id": a.get("agent_id", ""), "promoted": False}
        return {"memory_id": mid}

    def _tool_memory_search(self, a):
        agent = a.get("agent_id", "")
        out = []
        for m in self.memories.values():
            if not (m["promoted"] or m["agent_id"] == agent):
                continue
            searchable = m["text"] + " " + " ".join(m["metadata"].get("aliases", []) if isinstance(m["metadata"], dict) else [])
            s = relevance(a.get("query", ""), searchable)
            if s > 0:
                out.append({"memory_id": m["memory_id"], "text": m["text"], "score": s, "promoted": m["promoted"], "agent_id": m["agent_id"], "metadata": m["metadata"]})
        out.sort(key=lambda h: h["score"], reverse=True)
        return {"results": out[: a.get("limit", 10)]}

    def _tool_memory_get_by_id(self, a):
        m = self.memories.get(a.get("memory_id"))
        if not m:
            return {"__isError__": "memory not found"}
        return {"memory_id": m["memory_id"], "text": m["text"], "metadata": m["metadata"], "promoted": m["promoted"]}

    def _tool_memory_promote(self, a):
        ids = a.get("memory_ids") or []
        for mid in ids:
            if mid in self.memories:
                self.memories[mid]["promoted"] = True
        return {"promoted": ids, "count": len(ids)}

    def _tool_context_search(self, a):
        agent = a.get("agent_id", "")
        mem = self._tool_memory_search({"query": a.get("query"), "agent_id": agent, "limit": a.get("limit", 10)})["results"]
        kb = self._tool_knowledgebase_search({"query": a.get("query"), "limit": 5})["results"]
        conv = []
        for msg in self.messages:
            text = msg.get("input", "") + "\n" + msg.get("output", "")
            s = relevance(a.get("query", ""), text)
            if s > 0:
                conv.append({"conversation_id": msg["conversation_id"], "message_id": msg["message_id"], "agent_id": msg.get("agent_id", ""), "text": text[:400], "score": s})
        conv.sort(key=lambda h: h["score"], reverse=True)
        best = max([h["score"] for h in mem + kb + conv], default=0.0)
        mem_best = max([h["score"] for h in mem], default=0.0)
        log_id = self._id("log_cloud")
        self.searches.append({"log_id": log_id, "query": a.get("query", ""), "score": mem_best, "band": band_for(mem_best)})
        return {
            "query": a.get("query"),
            "log_id": log_id,
            "match_quality": {"band": band_for(best), "score": best},
            "learning_match": {"band": band_for(mem_best), "score": mem_best},
            "agent_hint": "Fake Meko hint",
            "memory": {"status": "ok", "results": mem},
            "knowledge_base": {"status": "ok", "results": kb},
            "conversation": {"status": "ok", "results": conv[: a.get("limit", 10)]},
        }

    def _tool_conversation_create(self, a):
        for c in self.conversations.values():
            if c["session_id"] == a.get("session_id") and c["agent_id"] == a.get("agent_id"):
                return {"conversation_id": c["conversation_id"], "reused": True}
        cid = self._id("conv_cloud")
        self.conversations[cid] = {"conversation_id": cid, "agent_id": a.get("agent_id"), "session_id": a.get("session_id"), "title": a.get("title", "")}
        return {"conversation_id": cid, "reused": False}

    def _tool_conversation_add_message(self, a):
        if a.get("conversation_id") not in self.conversations:
            return {"__isError__": "conversation not found"}
        mid = self._id("msg_cloud")
        self.messages.append({"message_id": mid, "conversation_id": a.get("conversation_id"), "agent_id": a.get("agent_id", ""), "input": a.get("input", ""), "output": a.get("output", ""), "reasoning": a.get("reasoning", ""), "plan": a.get("plan", []), "metadata": a.get("metadata", {})})
        return {"conversation_id": a.get("conversation_id"), "message_id": mid}

    def _tool_conversation_get(self, a):
        c = self.conversations.get(a.get("conversation_id"))
        if not c:
            return {"__isError__": "conversation not found"}
        msgs = [m for m in self.messages if m["conversation_id"] == c["conversation_id"]]
        return {**c, "messages": msgs}

    def _tool_conversation_list(self, a):
        return {"conversations": list(self.conversations.values()), "total": len(self.conversations)}

    def _tool_track_token_usage(self, a):
        self.token_usage.append(a)
        return {"recorded": True}

    def _tool_artifact_put(self, a):
        import base64

        data = base64.b64decode(a.get("content_base64", ""))
        digest = hashlib.sha256(data).hexdigest()
        self.artifacts[digest] = {"content_hash": digest, "filename": a.get("filename"), "content_base64": a.get("content_base64")}
        return {"content_hash": digest, "size": len(data)}

    def _tool_artifact_get(self, a):
        art = self.artifacts.get(a.get("content_hash"))
        if not art:
            return {"__isError__": "artifact not found"}
        return art

    def _tool_selflearning_status(self, a):
        bands = {"high": 0, "mid": 0, "low": 0}
        for s in self.searches:
            bands[s["band"]] += 1
        todos = [{"todo_id": "add_context", "count": bands["low"]}] if bands["low"] else []
        return {"searches": len(self.searches), "bands": bands, "todos": todos}

    def _tool_selflearning_shortfalls(self, a):
        items = [{"log_id": s["log_id"], "query": s["query"], "band": s["band"], "score": s["score"]} for s in self.searches if s["band"] in ("low", "mid")]
        return {"todo_id": a.get("todo_id"), "shortfalls": items}

    def _tool_selflearning_verify(self, a):
        log = next((s for s in self.searches if s["log_id"] == a.get("log_id")), None)
        if not log:
            return {"__isError__": "search log not found"}
        mem = self._tool_memory_search({"query": log["query"], "agent_id": "", "limit": 5})["results"]
        after = max([h["score"] for h in mem], default=0.0)
        before = log["score"]
        outcome = "improved" if after >= before + 0.15 else ("worse" if after < before - 0.05 else "no_change")
        return {"log_id": log["log_id"], "before": before, "after": after, "outcome": outcome}

    def upload_content(self, filename: str, text: str) -> None:
        doc_id = "doc_" + hashlib.sha1(filename.encode()).hexdigest()[:10]
        self.documents[doc_id] = {"document_id": doc_id, "filename": filename, "content": text, "text": text}


class FakeMCPHandler(BaseHTTPRequestHandler):
    session_id = "sess-fake-001"

    def log_message(self, fmt, *args):
        pass

    @property
    def state(self) -> FakeMekoState:
        return self.server.state  # type: ignore[attr-defined]

    def _send(self, status, payload=None, content_type="application/json", extra_headers=None):
        body = json.dumps(payload).encode("utf-8") if payload is not None else b""
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        for k, v in (extra_headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if body:
            self.wfile.write(body)

    def do_POST(self):  # noqa: N802
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b""
        msg = json.loads(raw.decode("utf-8")) if raw else {}
        headers = {k.lower(): v for k, v in self.headers.items()}
        self.state.headers_seen.append(headers)
        if not headers.get("authorization", "").startswith("Bearer "):
            self._send(401, {"error": "missing or malformed authorization header"})
            return
        if not headers.get("user-agent"):
            self._send(400, {"error": "missing User-Agent"})
            return
        method = msg.get("method")
        if method == "initialize":
            result = {"protocolVersion": "2025-03-26", "capabilities": {"tools": {}}, "serverInfo": {"name": "fake-meko", "version": "0.1"}}
            payload = {"jsonrpc": "2.0", "id": msg.get("id"), "result": result}
            body = f"event: message\ndata: {json.dumps(payload)}\n\n".encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Mcp-Session-Id", self.session_id)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if method == "notifications/initialized":
            self._send(202)
            return
        if method == "tools/call":
            params = msg.get("params") or {}
            tool = params.get("name")
            args = params.get("arguments") or {}
            out = self.state.tool(tool, args)
            if isinstance(out, dict) and "__isError__" in out:
                result = {"isError": True, "content": [{"type": "text", "text": out["__isError__"]}]}
            else:
                result = {"isError": False, "content": [{"type": "text", "text": json.dumps(out, ensure_ascii=False)}]}
            self._send(200, {"jsonrpc": "2.0", "id": msg.get("id"), "result": result})
            return
        self._send(200, {"jsonrpc": "2.0", "id": msg.get("id"), "error": {"code": -32601, "message": f"unknown method {method}"}})


def start_fake_mcp(state: FakeMekoState | None = None):
    state = state or FakeMekoState()
    server = ThreadingHTTPServer(("127.0.0.1", 0), FakeMCPHandler)
    server.state = state  # type: ignore[attr-defined]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, state
