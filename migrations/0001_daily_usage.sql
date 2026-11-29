-- Migration number: 0001 	 2026-11-28T00:00:00.000Z
-- Tracks global daily inference attempts by UTC date only (no messages or PII).
CREATE TABLE IF NOT EXISTS daily_inference_usage (
  usage_date TEXT PRIMARY KEY,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  updated_at TEXT NOT NULL
) WITHOUT ROWID;
