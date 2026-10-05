CREATE TABLE IF NOT EXISTS post_performance (
  linkedin_post_id TEXT PRIMARY KEY,
  impressions INTEGER NOT NULL DEFAULT 0,
  likes INTEGER NOT NULL DEFAULT 0,
  comments INTEGER NOT NULL DEFAULT 0,
  reposts INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  polled_at INTEGER NOT NULL
);
