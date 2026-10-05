import crypto from "node:crypto";
import { getDb } from "./db.js";
import type { PostHistoryEntry, ContentType, Visibility } from "../types/index.js";

export interface InsertHistoryInput {
  linkedin_post_id: string | null;
  text: string;
  content_type: ContentType;
  media_paths: string[];
  visibility: Visibility;
  draft_id: string | null;
}

export interface HistoryFilters {
  content_type?: ContentType;
  from?: number;
  to?: number;
  limit?: number;
}

function rowToHistory(row: Record<string, unknown>): PostHistoryEntry {
  return {
    id: row.id as string,
    linkedin_post_id: row.linkedin_post_id as string | null,
    text: row.text as string,
    content_type: row.content_type as ContentType,
    media_paths: JSON.parse(row.media_paths as string) as string[],
    visibility: row.visibility as Visibility,
    draft_id: row.draft_id as string | null,
    published_at: row.published_at as number,
  };
}

export function insertHistory(input: InsertHistoryInput): string {
  const id = crypto.randomUUID();
  const now = Date.now();
  const db = getDb();

  db.prepare(`
    INSERT INTO post_history (id, linkedin_post_id, text, content_type, media_paths, visibility, draft_id, published_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.linkedin_post_id,
    input.text,
    input.content_type,
    JSON.stringify(input.media_paths),
    input.visibility,
    input.draft_id,
    now,
  );

  return id;
}

export function listHistory(filters?: HistoryFilters): PostHistoryEntry[] {
  const db = getDb();
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (filters?.content_type) {
    conditions.push("content_type = ?");
    params.push(filters.content_type);
  }
  if (filters?.from) {
    conditions.push("published_at >= ?");
    params.push(filters.from);
  }
  if (filters?.to) {
    conditions.push("published_at <= ?");
    params.push(filters.to);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const limit = filters?.limit ?? 20;

  const rows = db.prepare(
    `SELECT * FROM post_history ${where} ORDER BY published_at DESC LIMIT ?`
  ).all(...params, limit) as Record<string, unknown>[];

  return rows.map(rowToHistory);
}
