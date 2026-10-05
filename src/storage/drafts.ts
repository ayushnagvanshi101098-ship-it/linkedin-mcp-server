import crypto from "node:crypto";
import { getDb } from "./db.js";
import type { Draft, ContentType, Visibility } from "../types/index.js";

export interface CreateDraftInput {
  text: string;
  content_type: ContentType;
  media_paths: string[];
  poll_config: { question: string; options: string[]; duration_days: number } | null;
  visibility: Visibility;
  tags: string[];
}

export type UpdateDraftInput = Partial<CreateDraftInput>;

export function createDraft(input: CreateDraftInput): string {
  const id = crypto.randomUUID();
  const now = Date.now();
  const db = getDb();

  db.prepare(`
    INSERT INTO drafts (id, text, content_type, media_paths, poll_config, visibility, tags, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.text,
    input.content_type,
    JSON.stringify(input.media_paths),
    input.poll_config ? JSON.stringify(input.poll_config) : null,
    input.visibility,
    JSON.stringify(input.tags),
    now,
    now,
  );

  return id;
}

function rowToDraft(row: Record<string, unknown>): Draft {
  return {
    id: row.id as string,
    text: row.text as string,
    content_type: row.content_type as ContentType,
    media_paths: JSON.parse(row.media_paths as string) as string[],
    poll_config: row.poll_config ? JSON.parse(row.poll_config as string) : null,
    visibility: row.visibility as Visibility,
    tags: JSON.parse(row.tags as string) as string[],
    created_at: row.created_at as number,
    updated_at: row.updated_at as number,
  };
}

export function getDraftById(id: string): Draft | null {
  const db = getDb();
  const row = db.prepare("SELECT * FROM drafts WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  return rowToDraft(row);
}

export function listDrafts(tag?: string): Draft[] {
  const db = getDb();
  const rows = db.prepare("SELECT * FROM drafts ORDER BY updated_at DESC").all() as Record<string, unknown>[];
  const drafts = rows.map(rowToDraft);
  if (tag) {
    return drafts.filter(d => d.tags.includes(tag));
  }
  return drafts;
}

export function updateDraft(id: string, input: UpdateDraftInput): boolean {
  const db = getDb();
  const existing = getDraftById(id);
  if (!existing) return false;

  const merged = {
    text: input.text ?? existing.text,
    content_type: input.content_type ?? existing.content_type,
    media_paths: input.media_paths ?? existing.media_paths,
    poll_config: input.poll_config !== undefined ? input.poll_config : existing.poll_config,
    visibility: input.visibility ?? existing.visibility,
    tags: input.tags ?? existing.tags,
  };

  const result = db.prepare(`
    UPDATE drafts SET text = ?, content_type = ?, media_paths = ?, poll_config = ?, visibility = ?, tags = ?, updated_at = ?
    WHERE id = ?
  `).run(
    merged.text,
    merged.content_type,
    JSON.stringify(merged.media_paths),
    merged.poll_config ? JSON.stringify(merged.poll_config) : null,
    merged.visibility,
    JSON.stringify(merged.tags),
    Date.now(),
    id,
  );

  return result.changes > 0;
}

export function deleteDraft(id: string): boolean {
  const db = getDb();
  const result = db.prepare("DELETE FROM drafts WHERE id = ?").run(id);
  return result.changes > 0;
}
