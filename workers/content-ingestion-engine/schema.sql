PRAGMA foreign_keys = ON;

-- Content-domain tables are installed into the existing 12roundsmedia D1 database.
-- This migration intentionally does not create a new database or touch finance/audit tables.

CREATE TABLE IF NOT EXISTS media_acts (
  act_id TEXT PRIMARY KEY,
  franchise TEXT NOT NULL,
  sequence_order INTEGER NOT NULL CHECK (sequence_order >= 0),
  title TEXT NOT NULL,
  synopsis TEXT NOT NULL,
  owning_entity TEXT NOT NULL CHECK (owning_entity IN (
    '12 Rounds Media LLC',
    'Void Technology Corp.',
    'Knockout Universal Music Publishing LLC'
  )),
  ingest_payload_sha256 TEXT NOT NULL,
  punch_attestation_sha256 TEXT,
  verification_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (verification_status IN ('PENDING', 'VERIFIED', 'REJECTED')),
  webflow_item_id TEXT,
  publication_state TEXT NOT NULL DEFAULT 'BLOCKED'
    CHECK (publication_state IN ('BLOCKED', 'APPROVED', 'PUBLISHED')),
  approved_by TEXT,
  approved_at TEXT,
  published_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (verification_status != 'VERIFIED' OR punch_attestation_sha256 IS NOT NULL),
  CHECK (
    (publication_state = 'BLOCKED' AND approved_by IS NULL AND approved_at IS NULL AND published_at IS NULL)
    OR (publication_state = 'APPROVED' AND approved_by IS NOT NULL AND approved_at IS NOT NULL AND published_at IS NULL)
    OR (publication_state = 'PUBLISHED' AND approved_by IS NOT NULL AND approved_at IS NOT NULL AND published_at IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS repurposing_queue (
  job_id TEXT PRIMARY KEY,
  act_id TEXT NOT NULL REFERENCES media_acts(act_id),
  source_format TEXT NOT NULL CHECK (source_format IN (
    'WAV_48K', 'PRORES_422', 'PPTX_DECK', 'CANVA_PNG', 'CANVA_PDF', 'CANVA_MP4'
  )),
  target_channel TEXT NOT NULL DEFAULT 'KBBR_101_2',
  r2_source_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_review'
    CHECK (status IN ('pending_review', 'queued', 'rendering', 'ready', 'scheduled', 'dispatched', 'verified', 'needs_review')),
  ingest_payload_sha256 TEXT NOT NULL,
  punch_attestation_sha256 TEXT,
  verification_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (verification_status IN ('PENDING', 'VERIFIED', 'REJECTED')),
  sync_license_granted INTEGER NOT NULL DEFAULT 0 CHECK (sync_license_granted = 0),
  ai_training_permitted INTEGER NOT NULL DEFAULT 0 CHECK (ai_training_permitted = 0),
  publication_approved INTEGER NOT NULL DEFAULT 0 CHECK (publication_approved IN (0, 1)),
  approved_by TEXT,
  approved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (verification_status != 'VERIFIED' OR punch_attestation_sha256 IS NOT NULL),
  CHECK (
    (publication_approved = 0 AND approved_by IS NULL AND approved_at IS NULL)
    OR (publication_approved = 1 AND approved_by IS NOT NULL AND approved_at IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS ingest_nonces (
  nonce TEXT PRIMARY KEY,
  received_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_media_acts_franchise_order
  ON media_acts(franchise, sequence_order);
CREATE INDEX IF NOT EXISTS idx_repurposing_status
  ON repurposing_queue(status, created_at);
CREATE INDEX IF NOT EXISTS idx_ingest_nonces_received_at
  ON ingest_nonces(received_at);
