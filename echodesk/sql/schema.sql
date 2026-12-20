-- EchoDesk tables for the Meko datapack Postgres endpoint (YugabyteDB YSQL).
-- Applied automatically by echo_desk.store.PostgresStore when MEKO_PG_DSN is set.
-- The same logical tables live in SQLite for the offline demo (SQLiteStore).

CREATE TABLE IF NOT EXISTS ed_tickets (
    id TEXT PRIMARY KEY,
    channel TEXT,
    customer TEXT,
    subject TEXT,
    body TEXT,
    created_at TEXT,
    family_id TEXT,
    variant INTEGER,
    language TEXT,
    status TEXT DEFAULT 'open',
    resolution TEXT DEFAULT '',
    reused_learning_id TEXT DEFAULT '',
    first_time BOOLEAN DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS ed_reviews (
    review_id TEXT PRIMARY KEY,
    ticket_id TEXT,
    subject TEXT,
    draft_resolution TEXT,
    draft_steps TEXT,
    kb_docs TEXT,
    l2_reference TEXT,
    status TEXT DEFAULT 'pending',
    created_at TEXT,
    decided_at TEXT DEFAULT '',
    decided_by TEXT DEFAULT '',
    approved_steps TEXT DEFAULT '[]',
    note TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS ed_traces (
    id SERIAL PRIMARY KEY,
    ticket_id TEXT,
    seq INTEGER,
    agent TEXT,
    action TEXT,
    summary TEXT,
    tool_calls TEXT,
    input_tokens INTEGER,
    output_tokens INTEGER,
    latency_ms DOUBLE PRECISION,
    details TEXT,
    created_at TEXT
);

CREATE INDEX IF NOT EXISTS ed_tickets_family_idx ON ed_tickets (family_id);
CREATE INDEX IF NOT EXISTS ed_tickets_status_idx ON ed_tickets (status);
CREATE INDEX IF NOT EXISTS ed_reviews_ticket_idx ON ed_reviews (ticket_id);
CREATE INDEX IF NOT EXISTS ed_traces_ticket_idx ON ed_traces (ticket_id);
