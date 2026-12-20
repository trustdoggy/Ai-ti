"""LocalMeko — an offline, SQLite-backed engine implementing the Meko MCP tool contract.

It is used for (1) development and automated tests with zero accounts, and (2) the
judge-facing demo when no Meko API key is configured. It mirrors the Meko tools
documented at https://docs.mekodata.ai/reference/mcp-server/ :

  context_search, memory_add, memory_search, memory_get_by_id, memory_promote,
  knowledgebase_search, knowledgebase_upload_document, conversation_create,
  conversation_add_message, conversation_get, conversation_list,
  track_token_usage, artifact_put, artifact_get, selflearning_status,
  selflearning_shortfalls, selflearning_verify, datapack_create, datapack_list,
  datapack_describe

Retrieval is a transparent weighted term-coverage score (0-1) with the same
relevance band semantics (high / mid / low) the UI shows; Meko Cloud replaces it
with Meko's own semantic + keyword ranking.
"""

from __future__ import annotations

import base64
import hashlib
import json
import re
import sqlite3
import threading
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from .base import MekoClient, MekoToolError

# ---------------------------------------------------------------------------
# Tokenisation & relevance
# ---------------------------------------------------------------------------

_ASCII_RE = re.compile(r"[a-z0-9]+")
_HANGUL_RE = re.compile(r"[가-힣]+")

_STOPWORDS = {
    "a", "an", "the", "and", "or", "but", "if", "is", "are", "was", "were", "be", "been", "being",
    "to", "of", "in", "on", "at", "by", "for", "with", "from", "as", "into", "than", "then",
    "this", "that", "these", "those", "it", "its", "we", "our", "us", "i", "my", "me", "you",
    "your", "they", "their", "them", "he", "she", "his", "her", "not", "no", "do", "does", "did",
    "have", "has", "had", "can", "could", "should", "would", "will", "just", "so", "up", "out",
    "about", "after", "before", "when", "while", "all", "any", "some", "more", "most", "very",
    "please", "thanks", "thank", "hi", "hello", "there", "still", "again", "now", "also",
    # support-desk filler that says nothing about the issue
    "hey", "dear", "team", "support", "help", "question", "issue", "issues", "problem", "problems",
    "trying", "try", "tried", "back", "get", "gets", "got", "getting", "happen", "happens", "happened",
    "keep", "keeps", "come", "comes", "came", "use", "uses", "using", "used", "work", "works", "worked",
    "working", "check", "checked", "checks", "need", "needs", "needed", "want", "wants", "wanted",
    "like", "look", "looks", "looking", "know", "knows", "see", "sees", "say", "says", "said", "tell",
    "tells", "ask", "asks", "asked", "send", "sends", "sent", "give", "gives", "given", "take", "takes",
    "took", "make", "makes", "made", "go", "goes", "going", "went", "way", "right", "ok", "okay", "yes",
    "well", "really", "quite", "one", "ones", "something", "anything", "everything", "nothing", "someone",
    "anyone", "everyone", "since", "because", "though", "although", "however", "instead", "already", "yet",
    "ever", "never", "often", "sometimes", "usually", "always", "even", "much", "many", "few", "less",
    "least", "first", "second", "next", "last", "customer", "customers", "user", "users", "account",
    "accounts", "workspace", "workspaces", "plan", "plans", "ticket", "tickets", "today", "yesterday",
    "tomorrow", "morning", "week", "day", "days", "time", "times", "company", "member", "members",
    "person", "people", "staff", "colleague", "colleagues", "admin", "owner", "shows", "show", "showed",
    "shown", "seeing", "saw", "seem", "seems", "feel", "feels", "able", "possible", "unable", "cant",
    "cannot", "couldnt", "dont", "doesnt", "didnt", "isnt", "arent", "wasnt", "werent", "wont",
    "wouldnt", "shouldnt", "havent", "hasnt", "hadnt", "id", "im", "ive", "youre", "youve", "weve",
    "theyre", "thats", "whats", "lets", "heres", "theres",
}


def _stem(tok: str) -> str:
    """Very light English suffix stripping so 'cards'/'card', 'failing'/'fails' meet."""
    if tok.endswith("ies") and len(tok) > 4:
        return tok[:-3] + "y"
    if tok.endswith("sses"):
        return tok[:-2]
    if tok.endswith("ing") and len(tok) > 5:
        return tok[:-3]
    if tok.endswith("ed") and len(tok) > 4:
        return tok[:-2]
    if tok.endswith(("ses", "xes", "zes", "ches", "shes")) and len(tok) > 4:
        return tok[:-2]
    if tok.endswith("s") and len(tok) > 3 and not tok.endswith("ss") and not tok.endswith("us"):
        return tok[:-1]
    return tok


# A small support-desk synonym lexicon used by the OFFLINE engine only. In Meko
# Cloud, context_search / memory_search use Meko's own semantic + keyword ranking.
# Each group maps surface forms to one concept token, so paraphrases such as
# "challenge timing out" and "3DS timeout", or Korean and English phrasings,
# meet during scoring. Terms are compared after _stem() for ASCII tokens.
_CONCEPT_GROUPS: dict[str, set[str]] = {
    "timeout": {"timeout", "tim", "time", "타임아웃"},
    "failure": {"fail", "failure", "error", "broken", "실패", "오류", "안"},
    "payment": {"pay", "paid", "payment", "charge", "checkout", "결제", "청구"},
    "card": {"card", "카드"},
    "duplicate": {"duplicate", "twice", "double", "중복", "이중", "두"},
    "refund": {"refund", "withdraw", "withdrawal", "환불", "철회", "청약철회"},
    "cooloff": {"cooling", "cool", "쿨링오프"},
    "sso": {"sso", "saml", "idp", "assertion"},
    "signature": {"signature", "sign", "signed", "서명"},
    "certificate": {"certificate", "cert", "509", "x509", "인증서", "교체"},
    "entity": {"entity", "identifier", "scop", "scope", "slug", "엔티티", "불일치"},
    "invite": {"invite", "invited", "invitation", "초대"},
    "expire": {"expire", "expiry", "만료"},
    "twofactor": {"2fa", "mfa", "authenticator", "otp", "totp", "factor", "인증기", "2단계"},
    "recovery": {"recovery", "recover", "reset", "복구", "초기화", "분실", "lost"},
    "csv": {"csv", "excel", "스프레드시트"},
    "encoding": {"encoding", "encode", "utf8", "utf", "euckr", "euc", "cp949", "cp", "garbled", "인코딩", "깨짐"},
    "export": {"export", "download", "내보내기", "다운로드"},
    "truncated": {"truncated", "truncate", "truncation", "missing", "cut", "잘림", "누락"},
    "email": {"email", "mail", "메일"},
    "dkim": {"dkim", "spf", "dmarc", "dns", "cname", "레코드"},
    "spam": {"spam", "junk", "스팸"},
    "rate429": {"429", "ratelimit", "burst", "throttle", "throttled", "limit", "호출", "제한", "레이트", "리밋", "분당"},
    "mobile": {"mobile", "phone", "iphone", "ios", "android", "app", "앱", "모바일"},
    "sync": {"sync", "offline", "동기화", "오프라인"},
    "conflict": {"conflict", "overwritten", "overwrite", "overwrote", "disappeared", "덮어", "유실"},
    "version": {"version", "history", "이력"},
    "approval": {"approv", "verified", "verify", "승인", "검증"},
    "account": {"login", "로그인"},
    "paymentstep": {"pending_3ds", "pending3ds"},
}

_CONCEPT_INDEX: dict[str, str] = {}
for _cid, _members in _CONCEPT_GROUPS.items():
    for _m in _members:
        _CONCEPT_INDEX.setdefault(_m, _cid)
_KOREAN_CONCEPTS = [(_m, _cid) for _cid, _members in _CONCEPT_GROUPS.items() for _m in _members if re.search(r"[가-힣]", _m)]


def _weighted_terms(text: str) -> dict[str, float]:
    text = (text or "").lower()
    weights: dict[str, float] = {}
    for tok in _ASCII_RE.findall(text):
        if tok in _STOPWORDS:
            continue
        if len(tok) < 2 and not tok.isdigit():
            continue
        stemmed = _stem(tok)
        w = 2.0 if (len(stemmed) >= 5 or any(ch.isdigit() for ch in stemmed) or stemmed in {"eu", "sso", "saml", "api", "csv", "vat", "dkim", "spf", "2fa", "mfa", "otp", "scim", "html", "json", "sca", "cname", "dns"}) else 1.5
        weights[stemmed] = max(weights.get(stemmed, 0.0), w)
        cid = _CONCEPT_INDEX.get(stemmed)
        if cid:
            weights["#" + cid] = max(weights.get("#" + cid, 0.0), w)
    for word in _HANGUL_RE.findall(text):
        if len(word) >= 2:
            weights[word] = max(weights.get(word, 0.0), 1.5)
            for i in range(len(word) - 1):
                bg = word[i : i + 2]
                weights.setdefault(bg, 0.1)
            for m, cid in _KOREAN_CONCEPTS:
                if m in word:
                    weights["#" + cid] = max(weights.get("#" + cid, 0.0), 1.5)
    return weights


def relevance(query: str, text: str) -> float:
    """Weighted query-term coverage in [0, 1]. 1.0 = every weighted query term appears."""
    q = _weighted_terms(query)
    if not q:
        return 0.0
    d = _weighted_terms(text)
    if not d:
        return 0.0
    total = sum(q.values())
    matched = sum(w for term, w in q.items() if term in d)
    return round(min(1.0, matched / total), 3) if total else 0.0


def band_for(score: float) -> str:
    if score >= 0.72:
        return "high"
    if score >= 0.45:
        return "mid"
    return "low"


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def _chunks(text: str, size: int = 700) -> list[str]:
    paras = [p.strip() for p in re.split(r"\n\s*\n", text or "") if p.strip()]
    out: list[str] = []
    buf = ""
    for p in paras:
        if buf and len(buf) + len(p) + 2 > size:
            out.append(buf)
            buf = p
        else:
            buf = f"{buf}\n\n{p}" if buf else p
    if buf:
        out.append(buf)
    return out or [""]


class LocalMeko(MekoClient):
    mode = "local"

    def __init__(self, db_path: str = ":memory:") -> None:
        self.db_path = db_path
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(db_path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._init_schema()

    # ------------------------------------------------------------------ setup
    def _init_schema(self) -> None:
        with self._lock:
            self._conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS datapacks (
                    datapack_id TEXT PRIMARY KEY,
                    name TEXT UNIQUE NOT NULL,
                    description TEXT DEFAULT '',
                    created_at TEXT
                );
                CREATE TABLE IF NOT EXISTS memories (
                    memory_id TEXT PRIMARY KEY,
                    datapack_id TEXT NOT NULL,
                    agent_id TEXT DEFAULT '',
                    text TEXT NOT NULL,
                    metadata TEXT DEFAULT '{}',
                    visibility TEXT DEFAULT 'private',
                    promoted INTEGER DEFAULT 0,
                    conversation_id TEXT DEFAULT '',
                    created_at TEXT
                );
                CREATE TABLE IF NOT EXISTS documents (
                    document_id TEXT PRIMARY KEY,
                    datapack_id TEXT NOT NULL,
                    filename TEXT NOT NULL,
                    content TEXT NOT NULL,
                    created_at TEXT
                );
                CREATE TABLE IF NOT EXISTS conversations (
                    conversation_id TEXT PRIMARY KEY,
                    datapack_id TEXT NOT NULL,
                    agent_id TEXT DEFAULT '',
                    session_id TEXT DEFAULT '',
                    title TEXT DEFAULT '',
                    metadata TEXT DEFAULT '{}',
                    created_at TEXT
                );
                CREATE TABLE IF NOT EXISTS messages (
                    message_id TEXT PRIMARY KEY,
                    conversation_id TEXT NOT NULL,
                    input TEXT DEFAULT '',
                    output TEXT DEFAULT '',
                    reasoning TEXT DEFAULT '',
                    plan TEXT DEFAULT '[]',
                    metadata TEXT DEFAULT '{}',
                    created_at TEXT
                );
                CREATE TABLE IF NOT EXISTS token_usage (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    conversation_id TEXT,
                    datapack_id TEXT,
                    name TEXT,
                    model TEXT,
                    input_tokens INTEGER DEFAULT 0,
                    output_tokens INTEGER DEFAULT 0,
                    total_tokens INTEGER DEFAULT 0,
                    message_id TEXT,
                    created_at TEXT
                );
                CREATE TABLE IF NOT EXISTS artifacts (
                    content_hash TEXT NOT NULL,
                    datapack_id TEXT NOT NULL,
                    filename TEXT,
                    content_type TEXT,
                    content BLOB,
                    size INTEGER,
                    created_at TEXT,
                    last_accessed_at TEXT,
                    PRIMARY KEY (content_hash, datapack_id)
                );
                CREATE TABLE IF NOT EXISTS search_log (
                    log_id TEXT PRIMARY KEY,
                    datapack_id TEXT NOT NULL,
                    query TEXT,
                    band TEXT,
                    score REAL,
                    result_count INTEGER,
                    created_at TEXT
                );
                """
            )
            self._conn.commit()

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    def reset(self) -> None:
        with self._lock:
            for table in ("messages", "conversations", "memories", "documents", "token_usage", "artifacts", "search_log", "datapacks"):
                self._conn.execute(f"DELETE FROM {table}")
            self._conn.commit()

    # ------------------------------------------------------------------ helpers
    def _row_to_memory(self, row: sqlite3.Row, score: float = 0.0) -> dict[str, Any]:
        try:
            meta = json.loads(row["metadata"] or "{}")
        except json.JSONDecodeError:
            meta = {}
        return {
            "memory_id": row["memory_id"],
            "text": row["text"],
            "score": round(score, 3),
            "promoted": bool(row["promoted"]),
            "agent_id": row["agent_id"],
            "metadata": meta,
            "created_at": row["created_at"],
        }

    def _memory_searchable(self, row: sqlite3.Row) -> str:
        try:
            meta = json.loads(row["metadata"] or "{}")
        except json.JSONDecodeError:
            meta = {}
        extras = [str(meta.get("issue_signature", ""))]
        aliases = meta.get("aliases") or []
        if isinstance(aliases, list):
            extras.extend(str(a) for a in aliases)
        return " ".join([row["text"]] + extras)

    # ------------------------------------------------------------------ datapacks
    def datapack_create(self, name: str, description: str = "") -> dict[str, Any]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM datapacks WHERE name = ?", (name,)).fetchone()
            if row:
                return {"datapack_id": row["datapack_id"], "name": row["name"], "description": row["description"], "created": False}
            dp_id = _new_id("dp")
            self._conn.execute(
                "INSERT INTO datapacks (datapack_id, name, description, created_at) VALUES (?,?,?,?)",
                (dp_id, name, description, _now()),
            )
            self._conn.commit()
            return {"datapack_id": dp_id, "name": name, "description": description, "created": True}

    def datapack_list(self, query: str = "", limit: int = 50) -> dict[str, Any]:
        with self._lock:
            if query:
                rows = self._conn.execute("SELECT * FROM datapacks WHERE name LIKE ? ORDER BY created_at DESC LIMIT ?", (f"%{query}%", limit)).fetchall()
            else:
                rows = self._conn.execute("SELECT * FROM datapacks ORDER BY created_at DESC LIMIT ?", (limit,)).fetchall()
            return {"datapacks": [dict(r) for r in rows], "total": len(rows)}

    def datapack_describe(self, datapack_id: str) -> dict[str, Any]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM datapacks WHERE datapack_id = ?", (datapack_id,)).fetchone()
            if not row:
                raise MekoToolError(f"datapack not found: {datapack_id}")
            counts = {}
            for key, sql in (
                ("memory_count", "SELECT COUNT(*) FROM memories WHERE datapack_id = ?"),
                ("collective_memory_count", "SELECT COUNT(*) FROM memories WHERE datapack_id = ? AND promoted = 1"),
                ("knowledge_count", "SELECT COUNT(*) FROM documents WHERE datapack_id = ?"),
                ("conversation_count", "SELECT COUNT(*) FROM conversations WHERE datapack_id = ?"),
                ("token_usage_events", "SELECT COUNT(*) FROM token_usage WHERE datapack_id = ?"),
                ("artifact_count", "SELECT COUNT(*) FROM artifacts WHERE datapack_id = ?"),
            ):
                counts[key] = self._conn.execute(sql, (datapack_id,)).fetchone()[0]
            out = dict(row)
            out.update(counts)
            return out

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
        if not text or not text.strip():
            raise MekoToolError("text is required")
        memory_id = _new_id("mem")
        meta = dict(metadata or {})
        if run_id:
            meta.setdefault("run_id", run_id)
        with self._lock:
            self._conn.execute(
                "INSERT INTO memories (memory_id, datapack_id, agent_id, text, metadata, visibility, promoted, conversation_id, created_at) VALUES (?,?,?,?,?,?,?,?,?)",
                (memory_id, datapack_id, agent_id, text, json.dumps(meta, ensure_ascii=False), "private", 0, conversation_id, _now()),
            )
            self._conn.commit()
        return {"memory_id": memory_id, "datapack_id": datapack_id, "agent_id": agent_id, "promoted": False, "stored": True}

    def memory_search(
        self, query: str, datapack_id: str, agent_id: str = "", conversation_id: str = "", limit: int = 10
    ) -> dict[str, Any]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM memories WHERE datapack_id = ? AND (promoted = 1 OR visibility = 'shared' OR agent_id = ? OR agent_id = '')",
                (datapack_id, agent_id),
            ).fetchall()
        hits: list[dict[str, Any]] = []
        for row in rows:
            score = relevance(query, self._memory_searchable(row))
            if score <= 0:
                continue
            hits.append(self._row_to_memory(row, score))
        hits.sort(key=lambda h: (h["score"], h["created_at"]), reverse=True)
        return {"results": hits[:limit], "total": len(hits), "query": query}

    def memory_get_by_id(self, memory_id: str, datapack_id: str, agent_id: str = "") -> dict[str, Any]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM memories WHERE memory_id = ? AND datapack_id = ?", (memory_id, datapack_id)).fetchone()
        if not row:
            raise MekoToolError(f"memory not found: {memory_id}")
        if not row["promoted"] and row["agent_id"] and agent_id and row["agent_id"] != agent_id:
            raise MekoToolError(f"memory not found: {memory_id}")
        return self._row_to_memory(row, 1.0)

    def memory_promote(
        self, memory_ids: list[str], datapack_id: str, agent_id: str = "", conversation_id: str = ""
    ) -> dict[str, Any]:
        promoted: list[str] = []
        with self._lock:
            for mid in memory_ids:
                row = self._conn.execute("SELECT * FROM memories WHERE memory_id = ? AND datapack_id = ?", (mid, datapack_id)).fetchone()
                if not row:
                    continue
                self._conn.execute("UPDATE memories SET promoted = 1, visibility = 'shared' WHERE memory_id = ?", (mid,))
                promoted.append(mid)
            self._conn.commit()
        return {"promoted": promoted, "count": len(promoted), "promoted_memory_ids": promoted}

    # ------------------------------------------------------------------ knowledge base
    def knowledgebase_upload_document(
        self, filename: str, content: bytes, datapack_id: str, conversation_id: str = ""
    ) -> dict[str, Any]:
        text = content.decode("utf-8") if isinstance(content, (bytes, bytearray)) else str(content)
        digest = hashlib.sha1(f"{datapack_id}:{filename}:{text}".encode("utf-8")).hexdigest()[:12]
        doc_id = f"doc_{digest}"
        with self._lock:
            self._conn.execute(
                "INSERT OR REPLACE INTO documents (document_id, datapack_id, filename, content, created_at) VALUES (?,?,?,?,?)",
                (doc_id, datapack_id, filename, text, _now()),
            )
            self._conn.commit()
        return {"document_id": doc_id, "document_key": doc_id, "filename": filename, "state": "completed", "chunks": len(_chunks(text))}

    def knowledgebase_document_status(self, document_key: str, datapack_id: str, conversation_id: str = "") -> dict[str, Any]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM documents WHERE document_id = ? AND datapack_id = ?", (document_key, datapack_id)).fetchone()
        if not row:
            return {"document_key": document_key, "state": "not_found"}
        return {"document_key": document_key, "document_id": row["document_id"], "filename": row["filename"], "state": "completed"}

    def knowledgebase_search(
        self, query: str, datapack_id: str, agent_id: str = "", conversation_id: str = "", limit: int = 5
    ) -> dict[str, Any]:
        with self._lock:
            rows = self._conn.execute("SELECT * FROM documents WHERE datapack_id = ?", (datapack_id,)).fetchall()
        results: list[dict[str, Any]] = []
        for row in rows:
            best_score, best_chunk = 0.0, ""
            for chunk in _chunks(row["content"]):
                score = relevance(query, chunk)
                if score > best_score:
                    best_score, best_chunk = score, chunk
            if best_score <= 0:
                continue
            results.append(
                {
                    "document_id": row["document_id"],
                    "filename": row["filename"],
                    "text": best_chunk,
                    "score": round(best_score, 3),
                    "metadata": {"filename": row["filename"]},
                }
            )
        results.sort(key=lambda h: h["score"], reverse=True)
        return {"results": results[:limit], "total": len(results), "query": query}

    # ------------------------------------------------------------------ conversations
    def conversation_create(
        self,
        agent_id: str,
        session_id: str,
        datapack_id: str,
        title: str = "",
        metadata: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            if session_id:
                row = self._conn.execute(
                    "SELECT * FROM conversations WHERE datapack_id = ? AND agent_id = ? AND session_id = ?",
                    (datapack_id, agent_id, session_id),
                ).fetchone()
                if row:
                    return {"conversation_id": row["conversation_id"], "agent_id": row["agent_id"], "session_id": row["session_id"], "reused": True, "title": row["title"]}
            conv_id = _new_id("conv")
            self._conn.execute(
                "INSERT INTO conversations (conversation_id, datapack_id, agent_id, session_id, title, metadata, created_at) VALUES (?,?,?,?,?,?,?)",
                (conv_id, datapack_id, agent_id, session_id, title, json.dumps(metadata or {}, ensure_ascii=False), _now()),
            )
            self._conn.commit()
            return {"conversation_id": conv_id, "agent_id": agent_id, "session_id": session_id, "reused": False, "title": title}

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
        with self._lock:
            conv = self._conn.execute("SELECT * FROM conversations WHERE conversation_id = ? AND datapack_id = ?", (conversation_id, datapack_id)).fetchone()
            if not conv:
                raise MekoToolError(f"conversation not found: {conversation_id}")
            message_id = f"msg_{hashlib.sha1(seed.encode('utf-8')).hexdigest()[:12]}" if seed else _new_id("msg")
            existing = self._conn.execute("SELECT message_id FROM messages WHERE message_id = ?", (message_id,)).fetchone()
            if existing:
                return {"conversation_id": conversation_id, "message_id": message_id, "reused": True}
            self._conn.execute(
                "INSERT INTO messages (message_id, conversation_id, input, output, reasoning, plan, metadata, created_at) VALUES (?,?,?,?,?,?,?,?)",
                (
                    message_id,
                    conversation_id,
                    input,
                    output,
                    reasoning,
                    json.dumps(plan or [], ensure_ascii=False),
                    json.dumps(metadata or {}, ensure_ascii=False),
                    _now(),
                ),
            )
            self._conn.commit()
        return {"conversation_id": conversation_id, "message_id": message_id, "reused": False}

    def conversation_get(
        self, conversation_id: str, datapack_id: str, agent_id: str = "", include_messages: bool = True
    ) -> dict[str, Any]:
        with self._lock:
            conv = self._conn.execute("SELECT * FROM conversations WHERE conversation_id = ? AND datapack_id = ?", (conversation_id, datapack_id)).fetchone()
            if not conv:
                raise MekoToolError(f"conversation not found: {conversation_id}")
            out = dict(conv)
            out["metadata"] = json.loads(out.get("metadata") or "{}")
            messages: list[dict[str, Any]] = []
            if include_messages:
                rows = self._conn.execute("SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at, rowid", (conversation_id,)).fetchall()
                for row in rows:
                    item = dict(row)
                    item["plan"] = json.loads(item.get("plan") or "[]")
                    item["metadata"] = json.loads(item.get("metadata") or "{}")
                    messages.append(item)
            out["messages"] = messages
            return out

    def conversation_list(self, datapack_id: str, agent_id: str = "", limit: int = 20) -> dict[str, Any]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM conversations WHERE datapack_id = ? ORDER BY created_at DESC LIMIT ?", (datapack_id, limit)
            ).fetchall()
            return {"conversations": [dict(r) for r in rows], "total": len(rows)}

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
        with self._lock:
            self._conn.execute(
                "INSERT INTO token_usage (conversation_id, datapack_id, name, model, input_tokens, output_tokens, total_tokens, message_id, created_at) VALUES (?,?,?,?,?,?,?,?,?)",
                (conversation_id, datapack_id, name, model, int(input_tokens), int(output_tokens), int(total_tokens), message_id, _now()),
            )
            self._conn.commit()
        return {"recorded": True, "conversation_id": conversation_id, "total_tokens": int(total_tokens)}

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
        data = bytes(content)
        digest = hashlib.sha256(data).hexdigest()
        with self._lock:
            self._conn.execute(
                "INSERT OR REPLACE INTO artifacts (content_hash, datapack_id, filename, content_type, content, size, created_at, last_accessed_at) VALUES (?,?,?,?,?,?,?,?)",
                (digest, datapack_id, filename, content_type, sqlite3.Binary(data), len(data), _now(), _now()),
            )
            self._conn.commit()
        return {"content_hash": digest, "filename": filename, "size": len(data), "content_type": content_type}

    def artifact_get(self, content_hash: str, datapack_id: str, agent_id: str = "") -> dict[str, Any]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM artifacts WHERE content_hash = ? AND datapack_id = ?", (content_hash, datapack_id)).fetchone()
            if not row:
                raise MekoToolError(f"artifact not found: {content_hash}")
            self._conn.execute("UPDATE artifacts SET last_accessed_at = ? WHERE content_hash = ? AND datapack_id = ?", (_now(), content_hash, datapack_id))
            self._conn.commit()
        data = bytes(row["content"])
        try:
            content = data.decode("utf-8")
            encoding = "utf-8"
        except UnicodeDecodeError:
            content = base64.b64encode(data).decode("ascii")
            encoding = "base64"
        return {
            "content_hash": row["content_hash"],
            "filename": row["filename"],
            "content_type": row["content_type"],
            "size": row["size"],
            "encoding": encoding,
            "content": content,
        }

    # ------------------------------------------------------------------ self-learning
    def selflearning_status(self, datapack_id: str, last: int = 14) -> dict[str, Any]:
        cutoff = (datetime.now(timezone.utc) - timedelta(days=last)).isoformat(timespec="seconds")
        with self._lock:
            rows = self._conn.execute("SELECT * FROM search_log WHERE datapack_id = ? AND created_at >= ?", (datapack_id, cutoff)).fetchall()
        bands = {"high": 0, "mid": 0, "low": 0}
        for row in rows:
            bands[row["band"]] = bands.get(row["band"], 0) + 1
        todos: list[dict[str, Any]] = []
        if bands["low"]:
            todos.append(
                {
                    "todo_id": "add_context",
                    "title": "Add context for low-match searches",
                    "count": bands["low"],
                    "description": "Searches whose best hit was weak; ingest a document or promoted learning so the next match improves.",
                }
            )
        if bands["mid"]:
            todos.append(
                {
                    "todo_id": "clarify_prompts",
                    "title": "Improve partial matches",
                    "count": bands["mid"],
                    "description": "Searches with only partial matches; consider enriching the knowledge or remembering the outcome.",
                }
            )
        return {"datapack_id": datapack_id, "period_days": last, "searches": len(rows), "bands": bands, "todos": todos}

    def selflearning_shortfalls(self, todo_id: str, datapack_id: str, last: int = 14, page: int = 1) -> dict[str, Any]:
        cutoff = (datetime.now(timezone.utc) - timedelta(days=last)).isoformat(timespec="seconds")
        band = "low" if todo_id != "clarify_prompts" else "mid"
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM search_log WHERE datapack_id = ? AND band = ? AND created_at >= ? ORDER BY created_at DESC LIMIT 20 OFFSET ?",
                (datapack_id, band, cutoff, max(0, page - 1) * 20),
            ).fetchall()
            items = [{"log_id": r["log_id"], "query": r["query"], "band": r["band"], "score": r["score"], "result_count": r["result_count"], "created_at": r["created_at"]} for r in rows]
        return {"todo_id": todo_id, "shortfalls": items, "count": len(items)}

    def selflearning_verify(self, datapack_id: str, log_id: str = "") -> dict[str, Any]:
        with self._lock:
            if log_id:
                row = self._conn.execute("SELECT * FROM search_log WHERE log_id = ? AND datapack_id = ?", (log_id, datapack_id)).fetchone()
            else:
                row = self._conn.execute("SELECT * FROM search_log WHERE datapack_id = ? ORDER BY created_at DESC LIMIT 1", (datapack_id,)).fetchone()
        if not row:
            raise MekoToolError("search log not found")
        before = float(row["score"] or 0.0)
        replay = self.context_search(row["query"], datapack_id, agent_id="selflearning", limit=5, _log=False)
        after = float(replay.get("learning_match", {}).get("score", 0.0))
        if after >= before + 0.15:
            outcome = "improved"
        elif after < before - 0.05:
            outcome = "worse"
        else:
            outcome = "no_change"
        return {"log_id": row["log_id"], "query": row["query"], "before": round(before, 3), "after": round(after, 3), "outcome": outcome}

    # ------------------------------------------------------------------ context search
    def context_search(
        self,
        query: str,
        datapack_id: str,
        agent_id: str = "",
        conversation_id: str = "",
        limit: int = 10,
        force_source: str = "auto",
        _log: bool = True,
    ) -> dict[str, Any]:
        sources = {"conversation", "memory", "knowledge_base"} if force_source == "auto" else {force_source}
        memory_hits: list[dict[str, Any]] = []
        kb_hits: list[dict[str, Any]] = []
        conv_hits: list[dict[str, Any]] = []
        if "memory" in sources:
            memory_hits = self.memory_search(query, datapack_id, agent_id=agent_id, conversation_id=conversation_id, limit=limit)["results"]
        if "knowledge_base" in sources:
            kb_hits = self.knowledgebase_search(query, datapack_id, agent_id=agent_id, conversation_id=conversation_id, limit=min(limit, 5))["results"]
        if "conversation" in sources:
            with self._lock:
                rows = self._conn.execute(
                    "SELECT m.*, c.agent_id AS conv_agent_id, c.datapack_id FROM messages m JOIN conversations c ON c.conversation_id = m.conversation_id WHERE c.datapack_id = ?",
                    (datapack_id,),
                ).fetchall()
            scored: list[dict[str, Any]] = []
            for row in rows:
                text = f"{row['input']}\n{row['output']}"
                score = relevance(query, text)
                if score > 0:
                    scored.append(
                        {
                            "conversation_id": row["conversation_id"],
                            "message_id": row["message_id"],
                            "agent_id": row["conv_agent_id"],
                            "text": text[:800],
                            "score": score,
                            "created_at": row["created_at"],
                        }
                    )
            scored.sort(key=lambda h: h["score"], reverse=True)
            conv_hits = scored[:limit]
        best = max([h["score"] for h in memory_hits + kb_hits + conv_hits], default=0.0)
        band = band_for(best)
        memory_best = max([h["score"] for h in memory_hits], default=0.0)
        # Self-learning tracks the shared-memory match: a low value means no verified
        # learning answered this search (a knowledge gap to close with an L2 learning).
        log_band = band_for(memory_best)
        if band == "high":
            hint = "Strong match: check the top memory hit before re-diagnosing."
        elif band == "mid":
            hint = "Partial match: combine the hits with the knowledge base."
        else:
            hint = "Weak match: knowledge may be missing. Capture the verified outcome as a learning."
        log_id = ""
        if _log:
            log_id = _new_id("log")
            with self._lock:
                self._conn.execute(
                    "INSERT INTO search_log (log_id, datapack_id, query, band, score, result_count, created_at) VALUES (?,?,?,?,?,?,?)",
                    (log_id, datapack_id, query, log_band, round(memory_best, 3), len(memory_hits) + len(kb_hits) + len(conv_hits), _now()),
                )
                self._conn.commit()
        return {
            "query": query,
            "log_id": log_id,
            "match_quality": {"band": band, "score": round(best, 3)},
            "learning_match": {"band": log_band, "score": round(memory_best, 3)},
            "agent_hint": hint,
            "memory": {"status": "ok", "results": memory_hits[:limit]},
            "knowledge_base": {"status": "ok", "results": kb_hits[: min(limit, 5)]},
            "conversation": {"status": "ok", "results": conv_hits[:limit]},
            "sources": sorted(sources),
        }

    def health(self) -> dict[str, Any]:
        return {"mode": "local", "ok": True, "db_path": self.db_path}


def make_local(db_path: str = ":memory:") -> LocalMeko:
    return LocalMeko(db_path)
