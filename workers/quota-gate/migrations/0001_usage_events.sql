CREATE TABLE IF NOT EXISTS usage_events (
  event_id TEXT PRIMARY KEY NOT NULL,
  request_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (
    event_type IN ('reserved','sent','completed','failed','unknown','released')
  ),
  status TEXT NOT NULL,
  image_count INTEGER NOT NULL DEFAULT 0,
  estimated_input_tokens INTEGER NOT NULL DEFAULT 0,
  reserved_output_tokens INTEGER NOT NULL DEFAULT 0,
  actual_input_tokens INTEGER,
  actual_output_tokens INTEGER,
  minute_window_start INTEGER,
  day_window_start INTEGER,
  error_code TEXT,
  occurred_at INTEGER NOT NULL,
  details_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_usage_events_request_time
ON usage_events(request_id, occurred_at);

CREATE INDEX IF NOT EXISTS idx_usage_events_type_time
ON usage_events(event_type, occurred_at);
