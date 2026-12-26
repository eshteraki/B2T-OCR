CREATE TABLE IF NOT EXISTS publish_jobs (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  caption TEXT NOT NULL,
  telegram_file_id TEXT NOT NULL,
  approval_token TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending_approval','publishing','published','rejected','failed','unknown')),
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  published_message_id INTEGER,
  published_url TEXT
);
CREATE INDEX IF NOT EXISTS idx_publish_jobs_status_created
ON publish_jobs(status, created_at);
CREATE TABLE IF NOT EXISTS login_attempts (
  ip_hash TEXT PRIMARY KEY,
  window_started_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);
