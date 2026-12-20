"""Application store for EchoDesk: tickets, the L2 review queue and the trace ledger.

Default: SQLite (standard library). Optional: the Meko datapack's Postgres endpoint
(YugabyteDB YSQL, "Postgres inside the context"): set ``MEKO_PG_DSN`` to the
connection string shown in the datapack portal and the same tables are created in
the datapack's own database (``sql/schema.sql``). Structured ticket data then lives
right beside the datapack's memory/knowledge context.
"""

from __future__ import annotations

import json
import os
import sqlite3
import threading
from datetime import datetime, timezone
from typing import Any

from .models import ReviewItem, Ticket, TraceEvent


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def default_store_path() -> str:
    return os.environ.get("ECHODESK_STORE_DB", os.path.join(os.path.expanduser("~"), ".echodesk", "app.sqlite3"))


class Store:
    """Interface shared by SQLiteStore and PostgresStore."""

    mode = "base"

    def save_ticket(self, ticket: Ticket) -> None:  # pragma: no cover
        raise NotImplementedError

    def get_ticket(self, ticket_id: str) -> Ticket | None:  # pragma: no cover
        raise NotImplementedError

    def list_tickets(self) -> list[Ticket]:  # pragma: no cover
        raise NotImplementedError

    def update_ticket(self, ticket_id: str, **fields: Any) -> None:  # pragma: no cover
        raise NotImplementedError

    def add_review(self, item: ReviewItem) -> None:  # pragma: no cover
        raise NotImplementedError

    def get_review(self, review_id: str) -> ReviewItem | None:  # pragma: no cover
        raise NotImplementedError

    def list_reviews(self, status: str | None = None) -> list[ReviewItem]:  # pragma: no cover
        raise NotImplementedError

    def decide_review(self, review_id: str, decision: str, decided_by: str, approved_steps: list[str], note: str = "") -> ReviewItem | None:  # pragma: no cover
        raise NotImplementedError

    def add_trace(self, event: TraceEvent) -> None:  # pragma: no cover
        raise NotImplementedError

    def list_traces(self, ticket_id: str | None = None) -> list[TraceEvent]:  # pragma: no cover
        raise NotImplementedError

    def clear(self) -> None:  # pragma: no cover
        raise NotImplementedError


_TICKET_FIELDS = [
    "id", "channel", "customer", "subject", "body", "created_at", "family_id",
    "variant", "language", "status", "resolution", "reused_learning_id", "first_time",
]

_REVIEW_FIELDS = [
    "review_id", "ticket_id", "subject", "draft_resolution", "draft_steps", "kb_docs",
    "l2_reference", "status", "created_at", "decided_at", "decided_by", "approved_steps", "note",
]

_TRACE_FIELDS = [
    "ticket_id", "seq", "agent", "action", "summary", "tool_calls",
    "input_tokens", "output_tokens", "latency_ms", "details",
]


class SQLiteStore(Store):
    mode = "sqlite"

    def __init__(self, db_path: str = ":memory:") -> None:
        self.db_path = db_path
        if db_path != ":memory:":
            os.makedirs(os.path.dirname(os.path.abspath(db_path)), exist_ok=True)
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(db_path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        with self._lock:
            self._conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS ed_tickets (
                    id TEXT PRIMARY KEY,
                    channel TEXT, customer TEXT, subject TEXT, body TEXT,
                    created_at TEXT, family_id TEXT, variant INTEGER, language TEXT,
                    status TEXT DEFAULT 'open', resolution TEXT DEFAULT '',
                    reused_learning_id TEXT DEFAULT '', first_time INTEGER DEFAULT 1
                );
                CREATE TABLE IF NOT EXISTS ed_reviews (
                    review_id TEXT PRIMARY KEY,
                    ticket_id TEXT, subject TEXT, draft_resolution TEXT,
                    draft_steps TEXT, kb_docs TEXT, l2_reference TEXT,
                    status TEXT DEFAULT 'pending', created_at TEXT,
                    decided_at TEXT DEFAULT '', decided_by TEXT DEFAULT '',
                    approved_steps TEXT DEFAULT '[]', note TEXT DEFAULT ''
                );
                CREATE TABLE IF NOT EXISTS ed_traces (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    ticket_id TEXT, seq INTEGER, agent TEXT, action TEXT, summary TEXT,
                    tool_calls TEXT, input_tokens INTEGER, output_tokens INTEGER,
                    latency_ms REAL, details TEXT, created_at TEXT
                );
                """
            )
            self._conn.commit()

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    # ---- tickets ---------------------------------------------------------
    def save_ticket(self, ticket: Ticket) -> None:
        with self._lock:
            self._conn.execute(
                """INSERT OR REPLACE INTO ed_tickets
                (id, channel, customer, subject, body, created_at, family_id, variant, language, status, resolution, reused_learning_id, first_time)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    ticket.id, ticket.channel, ticket.customer, ticket.subject, ticket.body, ticket.created_at,
                    ticket.family_id, ticket.variant, ticket.language, ticket.status, ticket.resolution,
                    ticket.reused_learning_id, 1 if ticket.first_time else 0,
                ),
            )
            self._conn.commit()

    def _row_to_ticket(self, row: sqlite3.Row) -> Ticket:
        return Ticket(
            id=row["id"], channel=row["channel"], customer=row["customer"], subject=row["subject"], body=row["body"],
            created_at=row["created_at"] or "", family_id=row["family_id"] or "", variant=int(row["variant"] or 0),
            language=row["language"] or "en", status=row["status"] or "open", resolution=row["resolution"] or "",
            reused_learning_id=row["reused_learning_id"] or "", first_time=bool(row["first_time"]),
        )

    def get_ticket(self, ticket_id: str) -> Ticket | None:
        with self._lock:
            row = self._conn.execute("SELECT * FROM ed_tickets WHERE id = ?", (ticket_id,)).fetchone()
        return self._row_to_ticket(row) if row else None

    def list_tickets(self) -> list[Ticket]:
        with self._lock:
            rows = self._conn.execute("SELECT * FROM ed_tickets ORDER BY rowid").fetchall()
        return [self._row_to_ticket(r) for r in rows]

    def update_ticket(self, ticket_id: str, **fields: Any) -> None:
        allowed = {k: v for k, v in fields.items() if k in _TICKET_FIELDS and k != "id"}
        if not allowed:
            return
        if "first_time" in allowed:
            allowed["first_time"] = 1 if allowed["first_time"] else 0
        cols = ", ".join(f"{k} = ?" for k in allowed)
        with self._lock:
            self._conn.execute(f"UPDATE ed_tickets SET {cols} WHERE id = ?", list(allowed.values()) + [ticket_id])
            self._conn.commit()

    # ---- reviews ---------------------------------------------------------
    def add_review(self, item: ReviewItem) -> None:
        with self._lock:
            self._conn.execute(
                """INSERT OR REPLACE INTO ed_reviews
                (review_id, ticket_id, subject, draft_resolution, draft_steps, kb_docs, l2_reference, status, created_at, decided_at, decided_by, approved_steps, note)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    item.review_id, item.ticket_id, item.subject, item.draft_resolution,
                    json.dumps(item.draft_steps, ensure_ascii=False), json.dumps(item.kb_docs, ensure_ascii=False),
                    json.dumps(getattr(item, "l2_reference", {}) or {}, ensure_ascii=False), item.status,
                    item.created_at or _now(), item.decided_at, item.decided_by,
                    json.dumps(item.approved_steps, ensure_ascii=False), item.note,
                ),
            )
            self._conn.commit()

    def _row_to_review(self, row: sqlite3.Row) -> ReviewItem:
        def j(value: str, default: Any) -> Any:
            try:
                return json.loads(value) if value else default
            except json.JSONDecodeError:
                return default
        item = ReviewItem(
            review_id=row["review_id"], ticket_id=row["ticket_id"], subject=row["subject"],
            draft_resolution=row["draft_resolution"] or "", draft_steps=j(row["draft_steps"], []),
            kb_docs=j(row["kb_docs"], []), status=row["status"] or "pending", created_at=row["created_at"] or "",
            decided_at=row["decided_at"] or "", decided_by=row["decided_by"] or "",
            approved_steps=j(row["approved_steps"], []), note=row["note"] or "",
        )
        try:
            item.l2_reference = j(row["l2_reference"], {})  # type: ignore[attr-defined]
        except (IndexError, KeyError):
            item.l2_reference = {}  # type: ignore[attr-defined]
        return item

    def get_review(self, review_id: str) -> ReviewItem | None:
        with self._lock:
            row = self._conn.execute("SELECT * FROM ed_reviews WHERE review_id = ?", (review_id,)).fetchone()
        return self._row_to_review(row) if row else None

    def list_reviews(self, status: str | None = None) -> list[ReviewItem]:
        with self._lock:
            if status:
                rows = self._conn.execute("SELECT * FROM ed_reviews WHERE status = ? ORDER BY rowid", (status,)).fetchall()
            else:
                rows = self._conn.execute("SELECT * FROM ed_reviews ORDER BY rowid").fetchall()
        return [self._row_to_review(r) for r in rows]

    def decide_review(self, review_id: str, decision: str, decided_by: str, approved_steps: list[str], note: str = "") -> ReviewItem | None:
        item = self.get_review(review_id)
        if not item:
            return None
        item.status = "approved" if decision == "approve" else "rejected"
        item.decided_at = _now()
        item.decided_by = decided_by
        item.approved_steps = list(approved_steps)
        item.note = note
        self.add_review(item)
        return item

    # ---- traces ----------------------------------------------------------
    def add_trace(self, event: TraceEvent) -> None:
        with self._lock:
            self._conn.execute(
                """INSERT INTO ed_traces (ticket_id, seq, agent, action, summary, tool_calls, input_tokens, output_tokens, latency_ms, details, created_at)
                VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    event.ticket_id, event.seq, event.agent, event.action, event.summary,
                    json.dumps(event.tool_calls, ensure_ascii=False), event.input_tokens, event.output_tokens,
                    event.latency_ms, json.dumps(event.details, ensure_ascii=False), _now(),
                ),
            )
            self._conn.commit()

    def list_traces(self, ticket_id: str | None = None) -> list[TraceEvent]:
        with self._lock:
            if ticket_id:
                rows = self._conn.execute("SELECT * FROM ed_traces WHERE ticket_id = ? ORDER BY id", (ticket_id,)).fetchall()
            else:
                rows = self._conn.execute("SELECT * FROM ed_traces ORDER BY id").fetchall()
        events: list[TraceEvent] = []
        for row in rows:
            events.append(
                TraceEvent(
                    ticket_id=row["ticket_id"], seq=int(row["seq"] or 0), agent=row["agent"], action=row["action"],
                    summary=row["summary"], tool_calls=json.loads(row["tool_calls"] or "[]"),
                    input_tokens=int(row["input_tokens"] or 0), output_tokens=int(row["output_tokens"] or 0),
                    latency_ms=float(row["latency_ms"] or 0.0), details=json.loads(row["details"] or "{}"),
                )
            )
        return events

    def clear(self) -> None:
        with self._lock:
            for table in ("ed_tickets", "ed_reviews", "ed_traces"):
                self._conn.execute(f"DELETE FROM {table}")
            self._conn.commit()


class PostgresStore(Store):
    """Store the ticket/review/trace tables in the Meko datapack Postgres endpoint
    (YugabyteDB YSQL). Requires ``psycopg`` (``pip install 'echodesk[postgres]'``)."""

    mode = "postgres"

    def __init__(self, dsn: str, schema_path: str | None = None) -> None:
        try:
            import psycopg  # type: ignore
            from psycopg.rows import dict_row  # type: ignore
        except ImportError as exc:  # pragma: no cover - optional dependency
            raise RuntimeError("MEKO_PG_DSN is set but psycopg is not installed: pip install 'echodesk[postgres]'") from exc
        self.dsn = dsn
        self._psycopg = psycopg
        self._dict_row = dict_row
        self._conn = psycopg.connect(dsn, autocommit=True)
        self._apply_schema(schema_path)

    def _q(self, sql: str) -> str:
        return sql.replace("?", "%s")

    def _execute(self, sql: str, params: tuple[Any, ...] = ()) -> list[dict[str, Any]]:
        with self._conn.cursor(row_factory=self._dict_row) as cur:
            cur.execute(self._q(sql), params)
            if cur.description:
                return cur.fetchall()
            return []

    def _apply_schema(self, schema_path: str | None) -> None:
        if schema_path and os.path.exists(schema_path):
            ddl = open(schema_path, "r", encoding="utf-8").read()
            with self._conn.cursor() as cur:
                cur.execute(ddl)
            return
        default_schema = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "sql", "schema.sql")
        if os.path.exists(default_schema):
            self._apply_schema(default_schema)
            return
        # Minimal inline fallback (same tables as sql/schema.sql)
        with self._conn.cursor() as cur:
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS ed_tickets (
                    id TEXT PRIMARY KEY, channel TEXT, customer TEXT, subject TEXT, body TEXT,
                    created_at TEXT, family_id TEXT, variant INTEGER, language TEXT,
                    status TEXT DEFAULT 'open', resolution TEXT DEFAULT '',
                    reused_learning_id TEXT DEFAULT '', first_time BOOLEAN DEFAULT TRUE);
                CREATE TABLE IF NOT EXISTS ed_reviews (
                    review_id TEXT PRIMARY KEY, ticket_id TEXT, subject TEXT, draft_resolution TEXT,
                    draft_steps TEXT, kb_docs TEXT, l2_reference TEXT, status TEXT DEFAULT 'pending',
                    created_at TEXT, decided_at TEXT DEFAULT '', decided_by TEXT DEFAULT '',
                    approved_steps TEXT DEFAULT '[]', note TEXT DEFAULT '');
                CREATE TABLE IF NOT EXISTS ed_traces (
                    id SERIAL PRIMARY KEY, ticket_id TEXT, seq INTEGER, agent TEXT, action TEXT,
                    summary TEXT, tool_calls TEXT, input_tokens INTEGER, output_tokens INTEGER,
                    latency_ms DOUBLE PRECISION, details TEXT, created_at TEXT);
                """
            )

    def save_ticket(self, ticket: Ticket) -> None:
        self._execute(
            """INSERT INTO ed_tickets (id, channel, customer, subject, body, created_at, family_id, variant, language, status, resolution, reused_learning_id, first_time)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT (id) DO UPDATE SET channel=EXCLUDED.channel, customer=EXCLUDED.customer, subject=EXCLUDED.subject,
            body=EXCLUDED.body, created_at=EXCLUDED.created_at, family_id=EXCLUDED.family_id, variant=EXCLUDED.variant,
            language=EXCLUDED.language, status=EXCLUDED.status, resolution=EXCLUDED.resolution,
            reused_learning_id=EXCLUDED.reused_learning_id, first_time=EXCLUDED.first_time""",
            (ticket.id, ticket.channel, ticket.customer, ticket.subject, ticket.body, ticket.created_at, ticket.family_id,
             ticket.variant, ticket.language, ticket.status, ticket.resolution, ticket.reused_learning_id, ticket.first_time),
        )

    def _row_to_ticket(self, row: dict[str, Any]) -> Ticket:
        return Ticket(
            id=row["id"], channel=row["channel"] or "", customer=row["customer"] or "", subject=row["subject"] or "",
            body=row["body"] or "", created_at=row["created_at"] or "", family_id=row["family_id"] or "",
            variant=int(row["variant"] or 0), language=row["language"] or "en", status=row["status"] or "open",
            resolution=row["resolution"] or "", reused_learning_id=row["reused_learning_id"] or "",
            first_time=bool(row["first_time"]),
        )

    def get_ticket(self, ticket_id: str) -> Ticket | None:
        rows = self._execute("SELECT * FROM ed_tickets WHERE id = ?", (ticket_id,))
        return self._row_to_ticket(rows[0]) if rows else None

    def list_tickets(self) -> list[Ticket]:
        return [self._row_to_ticket(r) for r in self._execute("SELECT * FROM ed_tickets ORDER BY id")]

    def update_ticket(self, ticket_id: str, **fields: Any) -> None:
        allowed = {k: v for k, v in fields.items() if k in _TICKET_FIELDS and k != "id"}
        if not allowed:
            return
        cols = ", ".join(f"{k} = ?" for k in allowed)
        self._execute(f"UPDATE ed_tickets SET {cols} WHERE id = ?", tuple(allowed.values()) + (ticket_id,))

    def add_review(self, item: ReviewItem) -> None:
        self._execute(
            """INSERT INTO ed_reviews (review_id, ticket_id, subject, draft_resolution, draft_steps, kb_docs, l2_reference, status, created_at, decided_at, decided_by, approved_steps, note)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT (review_id) DO UPDATE SET status=EXCLUDED.status, decided_at=EXCLUDED.decided_at, decided_by=EXCLUDED.decided_by,
            approved_steps=EXCLUDED.approved_steps, note=EXCLUDED.note""",
            (item.review_id, item.ticket_id, item.subject, item.draft_resolution,
             json.dumps(item.draft_steps, ensure_ascii=False), json.dumps(item.kb_docs, ensure_ascii=False),
             json.dumps(getattr(item, "l2_reference", {}) or {}, ensure_ascii=False), item.status, item.created_at or _now(),
             item.decided_at, item.decided_by, json.dumps(item.approved_steps, ensure_ascii=False), item.note),
        )

    def _row_to_review(self, row: dict[str, Any]) -> ReviewItem:
        def j(value: Any, default: Any) -> Any:
            if not value:
                return default
            try:
                return json.loads(value)
            except (json.JSONDecodeError, TypeError):
                return default
        item = ReviewItem(
            review_id=row["review_id"], ticket_id=row["ticket_id"], subject=row["subject"],
            draft_resolution=row["draft_resolution"] or "", draft_steps=j(row["draft_steps"], []),
            kb_docs=j(row["kb_docs"], []), status=row["status"] or "pending", created_at=row["created_at"] or "",
            decided_at=row["decided_at"] or "", decided_by=row["decided_by"] or "",
            approved_steps=j(row["approved_steps"], []), note=row["note"] or "",
        )
        item.l2_reference = j(row.get("l2_reference"), {})  # type: ignore[attr-defined]
        return item

    def get_review(self, review_id: str) -> ReviewItem | None:
        rows = self._execute("SELECT * FROM ed_reviews WHERE review_id = ?", (review_id,))
        return self._row_to_review(rows[0]) if rows else None

    def list_reviews(self, status: str | None = None) -> list[ReviewItem]:
        if status:
            rows = self._execute("SELECT * FROM ed_reviews WHERE status = ? ORDER BY created_at", (status,))
        else:
            rows = self._execute("SELECT * FROM ed_reviews ORDER BY created_at")
        return [self._row_to_review(r) for r in rows]

    def decide_review(self, review_id: str, decision: str, decided_by: str, approved_steps: list[str], note: str = "") -> ReviewItem | None:
        item = self.get_review(review_id)
        if not item:
            return None
        item.status = "approved" if decision == "approve" else "rejected"
        item.decided_at = _now()
        item.decided_by = decided_by
        item.approved_steps = list(approved_steps)
        item.note = note
        self.add_review(item)
        return item

    def add_trace(self, event: TraceEvent) -> None:
        self._execute(
            """INSERT INTO ed_traces (ticket_id, seq, agent, action, summary, tool_calls, input_tokens, output_tokens, latency_ms, details, created_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
            (event.ticket_id, event.seq, event.agent, event.action, event.summary,
             json.dumps(event.tool_calls, ensure_ascii=False), event.input_tokens, event.output_tokens,
             event.latency_ms, json.dumps(event.details, ensure_ascii=False), _now()),
        )

    def list_traces(self, ticket_id: str | None = None) -> list[TraceEvent]:
        if ticket_id:
            rows = self._execute("SELECT * FROM ed_traces WHERE ticket_id = ? ORDER BY id", (ticket_id,))
        else:
            rows = self._execute("SELECT * FROM ed_traces ORDER BY id")
        return [
            TraceEvent(
                ticket_id=r["ticket_id"], seq=int(r["seq"] or 0), agent=r["agent"], action=r["action"], summary=r["summary"],
                tool_calls=json.loads(r["tool_calls"] or "[]"), input_tokens=int(r["input_tokens"] or 0),
                output_tokens=int(r["output_tokens"] or 0), latency_ms=float(r["latency_ms"] or 0.0),
                details=json.loads(r["details"] or "{}"),
            )
            for r in rows
        ]

    def clear(self) -> None:
        self._execute("DELETE FROM ed_traces")
        self._execute("DELETE FROM ed_reviews")
        self._execute("DELETE FROM ed_tickets")


def get_store(sqlite_path: str | None = None, dsn: str | None = None) -> Store:
    """Postgres when MEKO_PG_DSN is set (Meko datapack database), else SQLite."""
    dsn = dsn if dsn is not None else os.environ.get("MEKO_PG_DSN", "")
    if dsn.strip():
        return PostgresStore(dsn.strip())
    path = sqlite_path or default_store_path()
    return SQLiteStore(path)
