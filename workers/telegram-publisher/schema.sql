CREATE TABLE IF NOT EXISTS publish_jobs (
  idempotency_key TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('sending','sent','failed','unknown')),
  message_id INTEGER,
  created_at INTEGER NOT NULL,
  sent_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_publish_jobs_status ON publish_jobs(status);
