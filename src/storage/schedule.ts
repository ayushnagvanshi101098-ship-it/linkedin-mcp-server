import crypto from "node:crypto";
import { getDb } from "./db.js";
import type { ScheduledPost } from "../types/index.js";

function rowToSchedule(row: Record<string, unknown>): ScheduledPost {
  return {
    id: row.id as string,
    draft_id: row.draft_id as string,
    scheduled_for: row.scheduled_for as string,
    status: row.status as ScheduledPost["status"],
    created_at: row.created_at as number,
    attempts: (row.attempts as number | undefined) ?? 0,
    last_error: (row.last_error as string | null | undefined) ?? null,
    last_attempt_at: (row.last_attempt_at as number | null | undefined) ?? null,
  };
}

export function addSchedule(draftId: string, scheduledFor: string): string {
  const id = crypto.randomUUID();
  const now = Date.now();
  const db = getDb();

  db.prepare(`
    INSERT INTO scheduled (id, draft_id, scheduled_for, status, created_at)
    VALUES (?, ?, ?, 'pending', ?)
  `).run(id, draftId, scheduledFor, now);

  return id;
}

export function listSchedules(): ScheduledPost[] {
  const db = getDb();
  const rows = db.prepare(
    "SELECT * FROM scheduled WHERE status != 'cancelled' ORDER BY scheduled_for ASC"
  ).all() as Record<string, unknown>[];
  return rows.map(rowToSchedule);
}

export function removeSchedule(id: string): boolean {
  const db = getDb();
  const result = db.prepare(
    "UPDATE scheduled SET status = 'cancelled' WHERE id = ? AND status != 'cancelled'"
  ).run(id);
  return result.changes > 0;
}

export function getDueSchedules(): ScheduledPost[] {
  const db = getDb();
  const now = new Date().toISOString();
  const rows = db.prepare(
    "SELECT * FROM scheduled WHERE status = 'pending' AND scheduled_for <= ? ORDER BY scheduled_for ASC"
  ).all(now) as Record<string, unknown>[];
  return rows.map(rowToSchedule);
}

export function updateScheduleStatus(id: string, status: ScheduledPost["status"]): boolean {
  const db = getDb();
  const result = db.prepare("UPDATE scheduled SET status = ? WHERE id = ?").run(status, id);
  return result.changes > 0;
}

export function updateScheduleStatusByDraftId(draftId: string, status: ScheduledPost["status"]): boolean {
  const db = getDb();
  const result = db.prepare(
    "UPDATE scheduled SET status = ? WHERE draft_id = ? AND status = 'pending'"
  ).run(status, draftId);
  return result.changes > 0;
}

export function incrementAttempts(id: string, lastError: string): void {
  const db = getDb();
  db.prepare(`
    UPDATE scheduled
    SET attempts = attempts + 1,
        last_error = ?,
        last_attempt_at = ?
    WHERE id = ?
  `).run(lastError, Date.now(), id);
}

export function markScheduleFailed(id: string, reason: string): void {
  const db = getDb();
  db.prepare(`
    UPDATE scheduled SET status = 'failed', last_error = ? WHERE id = ?
  `).run(reason, id);
}

export function markSchedulePublished(id: string): void {
  const db = getDb();
  db.prepare(`UPDATE scheduled SET status = 'published' WHERE id = ?`).run(id);
}

export function getDueSchedulesWithRetryGap(baseGapMs: number): ScheduledPost[] {
  const db = getDb();
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const rows = db.prepare(`
    SELECT * FROM scheduled
    WHERE status = 'pending'
      AND scheduled_for <= ?
      AND (
        last_attempt_at IS NULL
        OR (? - last_attempt_at) >= (? * (1 << attempts))
      )
    ORDER BY scheduled_for ASC
  `).all(nowIso, now, baseGapMs) as Record<string, unknown>[];
  return rows.map(rowToSchedule);
}
