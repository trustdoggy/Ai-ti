"""CloudMekoClient — Meko Cloud over the hosted MCP endpoint (Streamable HTTP).

Endpoint : https://mcp.mekodata.ai/mcp
Auth     : ``Authorization: Bearer mko_tkn_...`` + a ``User-Agent`` header
           (both required by Meko; see https://docs.mekodata.ai/use-meko/connect/)
Transport: JSON-RPC 2.0 over HTTP POST, responses as JSON or SSE
           (``text/event-stream``). Implemented with the Python standard library.

Every method maps 1:1 to a documented Meko MCP tool
(https://docs.mekodata.ai/reference/mcp-server/), so the local engine and the
cloud engine are interchangeable for the EchoDesk agents.
"""

from __future__ import annotations

import base64
import hashlib
import json
import urllib.error
import urllib.request
import uuid
from typing import Any

from .base import MekoClient, MekoError, MekoQuotaError, MekoToolError

DEFAULT_MCP_URL = "https://mcp.mekodata.ai/mcp"
DEFAULT_REST_URL = "https://api.mekodata.ai/api/v1"
DEFAULT_USER_AGENT = "echodesk/0.1 (ContextCon 2027; https://github.com/trustdoggy)"
PROTOCOL_VERSION = "2025-03-26"


class MCPTransportError(MekoError):
    """HTTP/transport level failure talking to the MCP endpoint."""


def _parse_sse(text: str) -> list[dict[str, Any]]:
    """Parse an SSE response body into the JSON-RPC messages it carries."""
    messages: list[dict[str, Any]] = []
    data_lines: list[str] = []
    for raw_line in text.replace("\r\n", "\n").split("\n"):
        line = raw_line.rstrip("\r")
        if line.startswith("event:"):
            continue
        if line.startswith("data:"):
            data_lines.append(line[5:].lstrip())
            continue
        if line.strip() == "" and data_lines:
            block = "\n".join(data_lines)
            data_lines = []
            try:
                messages.append(json.loads(block))
            except json.JSONDecodeError:
                continue
    if data_lines:
        try:
            messages.append(json.loads("\n".join(data_lines)))
        except json.JSONDecodeError:
            pass
    return messages


class CloudMekoClient(MekoClient):
    mode = "cloud"

    def __init__(
        self,
        api_key: str,
        mcp_url: str = DEFAULT_MCP_URL,
        rest_url: str = DEFAULT_REST_URL,
        user_agent: str = DEFAULT_USER_AGENT,
        timeout: float = 60.0,
    ) -> None:
        if not api_key or not api_key.strip():
            raise MekoError("A Meko API key is required for CloudMekoClient (env MEKO_API_KEY).")
        self.api_key = api_key.strip()
        self.mcp_url = mcp_url
        self.rest_url = rest_url.rstrip("/")
        self.user_agent = user_agent
        self.timeout = timeout
        self._session_id = ""
        self._initialized = False
        self._next_id = 0

    # ------------------------------------------------------------------ HTTP helpers
    def _headers(self, extra: dict[str, str] | None = None) -> dict[str, str]:
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "User-Agent": self.user_agent,
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        }
        if self._session_id:
            headers["Mcp-Session-Id"] = self._session_id
        if self._initialized:
            headers["MCP-Protocol-Version"] = PROTOCOL_VERSION
        if extra:
            headers.update(extra)
        return headers

    def _post(self, payload: dict[str, Any], notification: bool = False) -> tuple[int, dict[str, str], str]:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(self.mcp_url, data=data, method="POST", headers=self._headers())
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                status = getattr(resp, "status", 200)
                headers = {k.lower(): v for k, v in resp.headers.items()}
                body = resp.read().decode("utf-8", "replace")
                return status, headers, body
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", "replace")[:600]
            raise MCPTransportError(f"MCP HTTP {exc.code}: {body}") from exc
        except urllib.error.URLError as exc:
            raise MCPTransportError(f"MCP connection failed: {exc.reason}") from exc

    @staticmethod
    def _extract_messages(headers: dict[str, str], body: str) -> list[dict[str, Any]]:
        ctype = headers.get("content-type", "")
        if "text/event-stream" in ctype:
            return _parse_sse(body)
        if not body.strip():
            return []
        try:
            parsed = json.loads(body)
        except json.JSONDecodeError as exc:
            raise MCPTransportError(f"Invalid JSON from MCP endpoint: {body[:200]}") from exc
        if isinstance(parsed, list):
            return parsed
        return [parsed]

    def _rpc(self, method: str, params: dict[str, Any] | None = None, notification: bool = False) -> Any:
        if notification:
            payload: dict[str, Any] = {"jsonrpc": "2.0", "method": method}
            if params is not None:
                payload["params"] = params
            self._post(payload, notification=True)
            return None
        self._next_id += 1
        rid = self._next_id
        payload = {"jsonrpc": "2.0", "id": rid, "method": method}
        if params is not None:
            payload["params"] = params
        status, headers, body = self._post(payload)
        if headers.get("mcp-session-id"):
            self._session_id = headers["mcp-session-id"]
        messages = self._extract_messages(headers, body)
        for msg in messages:
            if isinstance(msg, dict) and msg.get("id") == rid:
                if "error" in msg and msg["error"]:
                    err = msg["error"]
                    raise MekoToolError(f"MCP error {err.get('code')}: {err.get('message')}")
                return msg.get("result")
        # Some servers answer without echoing the id.
        for msg in messages:
            if isinstance(msg, dict) and "result" in msg:
                if "error" in msg and msg["error"]:
                    raise MekoToolError(str(msg["error"]))
                return msg.get("result")
        raise MCPTransportError(f"No JSON-RPC response for {method} (HTTP {status})")

    def _ensure_initialized(self) -> None:
        if self._initialized:
            return
        self._rpc(
            "initialize",
            {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": {"name": "echodesk", "version": "0.1.0"},
            },
        )
        self._initialized = True
        try:
            self._rpc("notifications/initialized", None, notification=True)
        except MCPTransportError:
            # Notification responses are often 202/204 with no body; tolerate transport quirks.
            pass

    def _call_tool(self, tool: str, arguments: dict[str, Any]) -> dict[str, Any]:
        self._ensure_initialized()
        clean = {k: v for k, v in arguments.items() if v is not None and v != ""}
        result = self._rpc("tools/call", {"name": tool, "arguments": clean})
        if not isinstance(result, dict):
            return {"text": "" if result is None else str(result)}
        texts: list[str] = []
        for item in result.get("content") or []:
            if isinstance(item, dict) and item.get("type") == "text":
                texts.append(str(item.get("text") or ""))
            elif isinstance(item, str):
                texts.append(item)
        joined = "\n".join(t for t in texts if t)
        if result.get("isError"):
            parsed_error = _try_json(joined)
            metric = ""
            if isinstance(parsed_error, dict):
                metric = str(parsed_error.get("metric_name") or (parsed_error.get("error") or {}).get("metric_name") or "")
            if "free_tier_limit_reached" in joined or metric:
                raise MekoQuotaError(joined or "Meko free tier limit reached", metric_name=metric)
            raise MekoToolError(joined or f"Tool {tool} returned an error")
        structured = result.get("structuredContent")
        if isinstance(structured, dict):
            if "free_tier_limit_reached" in json.dumps(structured):
                raise MekoQuotaError(json.dumps(structured), metric_name=str(structured.get("metric_name") or ""))
            return structured
        parsed = _try_json(joined)
        if isinstance(parsed, dict):
            return parsed
        if isinstance(parsed, list):
            return {"results": parsed}
        return {"text": joined}

    def _rest(self, method: str, path: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
        url = f"{self.rest_url}/{path.lstrip('/')}"
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(
            url,
            data=data,
            method=method,
            headers={
                "Authorization": f"Bearer {self.api_key}",
                "User-Agent": self.user_agent,
                "Content-Type": "application/json",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                text = resp.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as exc:
            raise MCPTransportError(f"REST HTTP {exc.code}: {exc.read().decode('utf-8', 'replace')[:400]}") from exc
        except urllib.error.URLError as exc:
            raise MCPTransportError(f"REST connection failed: {exc.reason}") from exc
        return _try_json(text) if text.strip() else {}

    # ------------------------------------------------------------------ datapacks
    def datapack_create(self, name: str, description: str = "") -> dict[str, Any]:
        args: dict[str, Any] = {"name": name}
        if description:
            args["description"] = description
        result = self._call_tool("datapack_create", args)
        if "datapack_id" not in result:
            for key in ("datapack", "data"):
                inner = result.get(key)
                if isinstance(inner, dict) and inner.get("datapack_id"):
                    result = inner
                    break
        return result

    def datapack_list(self, query: str = "", limit: int = 50) -> dict[str, Any]:
        return self._call_tool("datapack_list", {"query": query, "limit": limit})

    def datapack_describe(self, datapack_id: str) -> dict[str, Any]:
        return self._call_tool("datapack_describe", {"datapack_id": datapack_id, "include_status": True})

    # ------------------------------------------------------------------ context
    def context_search(
        self,
        query: str,
        datapack_id: str,
        agent_id: str = "",
        conversation_id: str = "",
        limit: int = 10,
        force_source: str = "auto",
    ) -> dict[str, Any]:
        return self._call_tool(
            "context_search",
            {
                "query": query,
                "datapack_id": datapack_id,
                "agent_id": agent_id,
                "conversation_id": conversation_id,
                "limit": limit,
                "force_source": force_source,
            },
        )

    # ------------------------------------------------------------------ memory
    def memory_add(
        self,
        text: str,
        datapack_id: str,
        agent_id: str = "",
        conversation_id: str = "",
        run_id: str = "",
        metadata: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        return self._call_tool(
            "memory_add",
            {
                "text": text,
                "datapack_id": datapack_id,
                "agent_id": agent_id,
                "conversation_id": conversation_id,
                "run_id": run_id,
                "metadata": metadata or {},
            },
        )

    def memory_search(
        self, query: str, datapack_id: str, agent_id: str = "", conversation_id: str = "", limit: int = 10
    ) -> dict[str, Any]:
        return self._call_tool(
            "memory_search",
            {"query": query, "datapack_id": datapack_id, "agent_id": agent_id, "conversation_id": conversation_id, "limit": limit},
        )

    def memory_get_by_id(self, memory_id: str, datapack_id: str, agent_id: str = "") -> dict[str, Any]:
        return self._call_tool("memory_get_by_id", {"memory_id": memory_id, "datapack_id": datapack_id, "agent_id": agent_id})

    def memory_promote(
        self, memory_ids: list[str], datapack_id: str, agent_id: str = "", conversation_id: str = ""
    ) -> dict[str, Any]:
        return self._call_tool(
            "memory_promote",
            {"memory_ids": memory_ids, "datapack_id": datapack_id, "agent_id": agent_id, "conversation_id": conversation_id},
        )

    # ------------------------------------------------------------------ knowledge base
    def knowledgebase_search(
        self, query: str, datapack_id: str, agent_id: str = "", conversation_id: str = "", limit: int = 5
    ) -> dict[str, Any]:
        return self._call_tool(
            "knowledgebase_search",
            {"query": query, "datapack_id": datapack_id, "agent_id": agent_id, "conversation_id": conversation_id, "limit": limit},
        )

    def knowledgebase_upload_document(
        self, filename: str, content: bytes, datapack_id: str, conversation_id: str = ""
    ) -> dict[str, Any]:
        data = bytes(content)
        args = {
            "filename": filename,
            "size": len(data),
            "content_hash": hashlib.sha256(data).hexdigest(),
            "content_head_base64": base64.b64encode(data[:3072]).decode("ascii"),
            "datapack_id": datapack_id,
            "conversation_id": conversation_id,
        }
        ticket = self._call_tool("knowledgebase_upload_document", args)
        if ticket.get("already_uploaded"):
            return ticket
        upload_url = ""
        for key in ("upload_url", "presigned_url", "url"):
            if isinstance(ticket.get(key), str) and ticket[key].startswith("http"):
                upload_url = ticket[key]
                break
        if not upload_url:
            nested = ticket.get("upload") if isinstance(ticket.get("upload"), dict) else {}
            upload_url = str(nested.get("url") or ticket.get("put_url") or "")
        if not upload_url:
            return ticket  # nothing to POST; surface the response for the caller
        req = urllib.request.Request(
            upload_url,
            data=data,
            method="POST",
            headers={
                "Content-Type": "application/octet-stream",
                "Content-Length": str(len(data)),
                "User-Agent": self.user_agent,
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                resp.read()
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", "replace")[:300]
            raise MCPTransportError(f"Knowledge upload failed: HTTP {exc.code}: {detail}") from exc
        return ticket

    def knowledgebase_document_status(self, document_key: str, datapack_id: str, conversation_id: str = "") -> dict[str, Any]:
        return self._call_tool(
            "knowledgebase_document_status",
            {"document_key": document_key, "datapack_id": datapack_id, "conversation_id": conversation_id},
        )

    # ------------------------------------------------------------------ conversations
    def conversation_create(
        self,
        agent_id: str,
        session_id: str,
        datapack_id: str,
        title: str = "",
        metadata: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        result = self._call_tool(
            "conversation_create",
            {"agent_id": agent_id, "session_id": session_id, "datapack_id": datapack_id, "title": title, "metadata": metadata or {}},
        )
        if "conversation_id" not in result:
            for key in ("conversation", "data"):
                inner = result.get(key)
                if isinstance(inner, dict) and inner.get("conversation_id"):
                    return inner
        return result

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
    ) -> dict[str, Any]:
        return self._call_tool(
            "conversation_add_message",
            {
                "conversation_id": conversation_id,
                "datapack_id": datapack_id,
                "input": input,
                "output": output,
                "agent_id": agent_id,
                "reasoning": reasoning,
                "plan": plan or [],
                "metadata": metadata or {},
                "seed": seed,
            },
        )

    def conversation_get(
        self, conversation_id: str, datapack_id: str, agent_id: str = "", include_messages: bool = True
    ) -> dict[str, Any]:
        return self._call_tool(
            "conversation_get",
            {"conversation_id": conversation_id, "datapack_id": datapack_id, "agent_id": agent_id, "include_messages": include_messages},
        )

    def conversation_list(self, datapack_id: str, agent_id: str = "", limit: int = 20) -> dict[str, Any]:
        return self._call_tool("conversation_list", {"datapack_id": datapack_id, "agent_id": agent_id, "limit": limit})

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
    ) -> dict[str, Any]:
        return self._call_tool(
            "track_token_usage",
            {
                "conversation_id": conversation_id,
                "datapack_id": datapack_id,
                "name": name,
                "input_tokens": input_tokens,
                "output_tokens": output_tokens,
                "total_tokens": total_tokens,
                "model": model,
                "message_id": message_id,
            },
        )

    # ------------------------------------------------------------------ artifacts
    def artifact_put(
        self,
        filename: str,
        content: bytes,
        content_type: str,
        datapack_id: str,
        agent_id: str = "",
        conversation_id: str = "",
    ) -> dict[str, Any]:
        return self._call_tool(
            "artifact_put",
            {
                "filename": filename,
                "content_base64": base64.b64encode(bytes(content)).decode("ascii"),
                "content_type": content_type,
                "datapack_id": datapack_id,
                "agent_id": agent_id,
                "conversation_id": conversation_id,
            },
        )

    def artifact_get(self, content_hash: str, datapack_id: str, agent_id: str = "") -> dict[str, Any]:
        return self._call_tool(
            "artifact_get", {"content_hash": content_hash, "datapack_id": datapack_id, "agent_id": agent_id}
        )

    # ------------------------------------------------------------------ self-learning
    def selflearning_status(self, datapack_id: str, last: int = 14) -> dict[str, Any]:
        return self._call_tool("selflearning_status", {"datapack_id": datapack_id, "last": last})

    def selflearning_shortfalls(self, todo_id: str, datapack_id: str, last: int = 14) -> dict[str, Any]:
        return self._call_tool("selflearning_shortfalls", {"todo_id": todo_id, "datapack_id": datapack_id, "last": last})

    def selflearning_query_log(self, datapack_id: str, band: str = "low", last: int = 14) -> dict[str, Any]:
        return self._call_tool("selflearning_query_log", {"datapack_id": datapack_id, "band": band, "last": last})

    def selflearning_verify(self, datapack_id: str, log_id: str = "") -> dict[str, Any]:
        args: dict[str, Any] = {"datapack_id": datapack_id}
        if log_id:
            args["log_id"] = log_id
        return self._call_tool("selflearning_verify", args)

    # ------------------------------------------------------------------ health
    def health(self) -> dict[str, Any]:
        try:
            listed = self.datapack_list(limit=5)
            return {"mode": "cloud", "ok": True, "mcp_url": self.mcp_url, "datapacks_listed": len(listed.get("datapacks", []) or listed.get("results", []) or [])}
        except MekoError as exc:
            return {"mode": "cloud", "ok": False, "mcp_url": self.mcp_url, "error": str(exc)}


def _try_json(text: str) -> Any:
    try:
        return json.loads(text)
    except (json.JSONDecodeError, TypeError):
        return None
