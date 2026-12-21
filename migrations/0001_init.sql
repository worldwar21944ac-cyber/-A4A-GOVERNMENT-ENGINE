PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS governance_events (
 event_id TEXT PRIMARY KEY,event_type TEXT NOT NULL,actor_id TEXT NOT NULL,actor_role TEXT NOT NULL,subject_ref TEXT,
 state TEXT NOT NULL CHECK(state IN ('RECEIVED','VALIDATED','AWAITING_HUMAN','APPROVED','REJECTED','COMPLETED','FAULT')),
 payload_json TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')),updated_at TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS audit_log (
 audit_id INTEGER PRIMARY KEY AUTOINCREMENT,event_id TEXT,actor_id TEXT NOT NULL,actor_role TEXT NOT NULL,action TEXT NOT NULL,
 outcome TEXT NOT NULL CHECK(outcome IN ('ALLOW','DENY','HOLD','INFO','ERROR')),reason_code TEXT NOT NULL,details_json TEXT NOT NULL DEFAULT '{}',
 created_at TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')),FOREIGN KEY(event_id) REFERENCES governance_events(event_id)
);
CREATE TABLE IF NOT EXISTS webhook_inbox (
 provider TEXT NOT NULL,provider_event_id TEXT NOT NULL,event_type TEXT NOT NULL,payload_sha256 TEXT NOT NULL,
 received_at TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 processing_status TEXT NOT NULL DEFAULT 'RECORDED' CHECK(processing_status IN ('RECORDED','IGNORED','FAILED')),
 PRIMARY KEY(provider,provider_event_id)
);
CREATE INDEX IF NOT EXISTS idx_events_created ON governance_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_event ON audit_log(event_id,audit_id);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at DESC);
