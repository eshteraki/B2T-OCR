CREATE TABLE IF NOT EXISTS publish_jobs (
  idempotency_key TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN (
    'preview_sending',
    'pending_approval',
    'publishing',
    'sent',
    'rejected',
    'failed',
    'unknown'
  )),
  caption TEXT NOT NULL,
  media_file_ids TEXT,
  admin_preview_message_id INTEGER,
  admin_control_message_id INTEGER,
  message_id INTEGER,
  created_at INTEGER NOT NULL,
  reviewed_at INTEGER,
  sent_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_publish_jobs_status ON publish_jobs(status);

-- Atomic fixed-window login counters; separate from the OCR telemetry database.
CREATE TABLE IF NOT EXISTS auth_rate_limits (
  key TEXT PRIMARY KEY,
  window_started INTEGER NOT NULL,
  hit_count INTEGER NOT NULL
);
