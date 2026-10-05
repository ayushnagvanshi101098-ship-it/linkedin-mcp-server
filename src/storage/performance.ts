import { getDb } from "./db.js";

export interface PerformanceMetrics {
  impressions: number;
  likes: number;
  comments: number;
  reposts: number;
  notes?: string | null;
}

export interface PerformanceRecord extends PerformanceMetrics {
  linkedin_post_id: string;
  polled_at: number;
}

export function upsertPerformance(postId: string, metrics: PerformanceMetrics): void {
  const db = getDb();
  db.prepare(`
    INSERT INTO post_performance (linkedin_post_id, impressions, likes, comments, reposts, notes, polled_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(linkedin_post_id) DO UPDATE SET
      impressions = excluded.impressions,
      likes = excluded.likes,
      comments = excluded.comments,
      reposts = excluded.reposts,
      notes = excluded.notes,
      polled_at = excluded.polled_at
  `).run(
    postId,
    metrics.impressions,
    metrics.likes,
    metrics.comments,
    metrics.reposts,
    metrics.notes ?? null,
    Date.now(),
  );
}

export function getPerformance(postId: string): PerformanceRecord | null {
  const db = getDb();
  const row = db.prepare(
    "SELECT * FROM post_performance WHERE linkedin_post_id = ?"
  ).get(postId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    linkedin_post_id: row.linkedin_post_id as string,
    impressions: row.impressions as number,
    likes: row.likes as number,
    comments: row.comments as number,
    reposts: row.reposts as number,
    notes: (row.notes as string | null) ?? null,
    polled_at: row.polled_at as number,
  };
}
