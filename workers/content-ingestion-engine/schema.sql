PRAGMA foreign_keys = ON;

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
  punch_attestation_sha256 TEXT NOT NULL,
  webflow_item_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS repurposing_queue (
  job_id TEXT PRIMARY KEY,
  act_id TEXT NOT NULL REFERENCES media_acts(act_id),
  source_format TEXT NOT NULL CHECK (source_format IN ('WAV_48K', 'PRORES_422', 'PPTX_DECK')),
  target_channel TEXT NOT NULL DEFAULT 'KBBR_101_2',
  r2_source_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_review',
  punch_attestation_sha256 TEXT NOT NULL,
  sync_license_granted INTEGER NOT NULL DEFAULT 0 CHECK (sync_license_granted = 0),
  ai_training_permitted INTEGER NOT NULL DEFAULT 0 CHECK (ai_training_permitted = 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_media_acts_franchise_order ON media_acts(franchise, sequence_order);
CREATE INDEX IF NOT EXISTS idx_repurposing_status ON repurposing_queue(status);
