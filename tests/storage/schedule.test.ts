import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { initDb, closeDb } from "../../src/storage/db.js";
import { createDraft } from "../../src/storage/drafts.js";
import { addSchedule, listSchedules, removeSchedule, getDueSchedules, updateScheduleStatus } from "../../src/storage/schedule.js";

describe("schedule storage", () => {
  beforeEach(() => { initDb(":memory:"); });
  afterEach(() => { closeDb(); });

  it("adds and lists a schedule entry", () => {
    const draftId = createDraft({ text: "Post", content_type: "text", media_paths: [], poll_config: null, visibility: "PUBLIC", tags: [] });
    const id = addSchedule(draftId, "2026-03-25T15:00:00Z");

    expect(id).toBeTruthy();
    const schedules = listSchedules();
    expect(schedules).toHaveLength(1);
    expect(schedules[0].draft_id).toBe(draftId);
    expect(schedules[0].scheduled_for).toBe("2026-03-25T15:00:00Z");
    expect(schedules[0].status).toBe("pending");
  });

  it("removes a schedule entry", () => {
    const draftId = createDraft({ text: "Post", content_type: "text", media_paths: [], poll_config: null, visibility: "PUBLIC", tags: [] });
    const id = addSchedule(draftId, "2026-03-25T15:00:00Z");

    expect(removeSchedule(id)).toBe(true);
    // cancelled entries are excluded from list
    expect(listSchedules()).toHaveLength(0);
    // removing again returns false
    expect(removeSchedule(id)).toBe(false);
  });

  it("finds due schedules", () => {
    const draftId = createDraft({ text: "Post", content_type: "text", media_paths: [], poll_config: null, visibility: "PUBLIC", tags: [] });

    // past time — should be due
    addSchedule(draftId, "2020-01-01T00:00:00Z");
    // future time — should not be due
    addSchedule(draftId, "2099-12-31T23:59:59Z");

    const due = getDueSchedules();
    expect(due).toHaveLength(1);
    expect(due[0].scheduled_for).toBe("2020-01-01T00:00:00Z");
  });

  it("updates schedule status", () => {
    const draftId = createDraft({ text: "Post", content_type: "text", media_paths: [], poll_config: null, visibility: "PUBLIC", tags: [] });
    const id = addSchedule(draftId, "2026-03-25T15:00:00Z");

    expect(updateScheduleStatus(id, "published")).toBe(true);

    const schedules = listSchedules();
    expect(schedules).toHaveLength(1);
    expect(schedules[0].status).toBe("published");
  });
});

import { getDb } from "../../src/storage/db.js";
import {
  incrementAttempts,
  markScheduleFailed,
  markSchedulePublished,
  getDueSchedulesWithRetryGap,
} from "../../src/storage/schedule.js";

describe("schedule storage \u2014 retries", () => {
  let draftId: string;
  beforeEach(() => {
    initDb(":memory:");
    draftId = createDraft({
      text: "hi", content_type: "text", media_paths: [],
      poll_config: null, visibility: "PUBLIC", tags: [],
    });
  });
  afterEach(() => { closeDb(); });

  it("incrementAttempts increments counter and sets last_attempt_at + last_error", () => {
    const id = addSchedule(draftId, new Date().toISOString());
    incrementAttempts(id, "boom");
    const row = getDb().prepare(
      "SELECT attempts, last_error, last_attempt_at FROM scheduled WHERE id = ?"
    ).get(id) as any;
    expect(row.attempts).toBe(1);
    expect(row.last_error).toBe("boom");
    expect(row.last_attempt_at).toBeGreaterThan(0);
  });

  it("markScheduleFailed sets status=failed", () => {
    const id = addSchedule(draftId, new Date().toISOString());
    markScheduleFailed(id, "gave up");
    const row = getDb().prepare(
      "SELECT status, last_error FROM scheduled WHERE id = ?"
    ).get(id) as any;
    expect(row.status).toBe("failed");
    expect(row.last_error).toBe("gave up");
  });

  it("markSchedulePublished sets status=published", () => {
    const id = addSchedule(draftId, new Date().toISOString());
    markSchedulePublished(id);
    const row = getDb().prepare(
      "SELECT status FROM scheduled WHERE id = ?"
    ).get(id) as any;
    expect(row.status).toBe("published");
  });

  it("getDueSchedulesWithRetryGap skips rows whose last_attempt_at is within gap", () => {
    const past = new Date(Date.now() - 60000).toISOString();
    const id = addSchedule(draftId, past);
    incrementAttempts(id, "temp");
    // gap = 5 min, last attempt was just now, so should be skipped
    const due = getDueSchedulesWithRetryGap(5 * 60 * 1000);
    expect(due.find(s => s.id === id)).toBeUndefined();
  });

  it("getDueSchedulesWithRetryGap returns rows whose last_attempt_at is older than gap", () => {
    const past = new Date(Date.now() - 60000).toISOString();
    const id = addSchedule(draftId, past);
    getDb().prepare("UPDATE scheduled SET attempts = 1, last_attempt_at = ? WHERE id = ?")
      .run(Date.now() - 10 * 60 * 1000, id);
    const due = getDueSchedulesWithRetryGap(5 * 60 * 1000);
    expect(due.find(s => s.id === id)).toBeDefined();
  });

  it("getDueSchedulesWithRetryGap returns never-attempted rows immediately", () => {
    const past = new Date(Date.now() - 60000).toISOString();
    const id = addSchedule(draftId, past);
    const due = getDueSchedulesWithRetryGap(5 * 60 * 1000);
    expect(due.find(s => s.id === id)).toBeDefined();
  });
});
