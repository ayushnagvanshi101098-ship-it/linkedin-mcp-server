CREATE TABLE IF NOT EXISTS drafts (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  content_type TEXT NOT NULL,
  media_paths TEXT NOT NULL DEFAULT '[]',
  poll_config TEXT,
  visibility TEXT NOT NULL DEFAULT 'PUBLIC',
  tags TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS scheduled (
  id TEXT PRIMARY KEY,
  draft_id TEXT NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
  scheduled_for TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS post_history (
  id TEXT PRIMARY KEY,
  linkedin_post_id TEXT,
  text TEXT NOT NULL,
  content_type TEXT NOT NULL,
  media_paths TEXT NOT NULL DEFAULT '[]',
  visibility TEXT NOT NULL DEFAULT 'PUBLIC',
  draft_id TEXT,
  published_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_scheduled_status_time
  ON scheduled(status, scheduled_for);

CREATE INDEX IF NOT EXISTS idx_post_history_published_at
  ON post_history(published_at);
