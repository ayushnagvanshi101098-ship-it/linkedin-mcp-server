import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { initDb, closeDb, getDb } from "../src/storage/db.js";
import { createDraft } from "../src/storage/drafts.js";
import { addSchedule } from "../src/storage/schedule.js";
import { runSchedulerOnce } from "../src/scheduler-run.js";

describe("runSchedulerOnce", () => {
  beforeEach(() => { initDb(":memory:"); });
  afterEach(() => { closeDb(); vi.restoreAllMocks(); });

  it("marks schedule as failed after MAX_ATTEMPTS failing publishes", async () => {
    const draftId = createDraft({
      text: "Clean post.", content_type: "text", media_paths: [],
      poll_config: null, visibility: "PUBLIC", tags: [],
    });
    const pastIso = new Date(Date.now() - 60000).toISOString();
    const schedId = addSchedule(draftId, pastIso);

    // Run 3 times, clearing last_attempt_at so retry gap doesn't block
    for (let i = 0; i < 3; i++) {
      await runSchedulerOnce({
        baseGapMs: 0,
        publish: async () => ({ success: false, error: "mock failure" }),
      });
      getDb().prepare("UPDATE scheduled SET last_attempt_at = NULL WHERE id = ?").run(schedId);
    }

    const row = getDb().prepare(
      "SELECT status, attempts, last_error FROM scheduled WHERE id = ?"
    ).get(schedId) as any;
    expect(row.status).toBe("failed");
    expect(row.attempts).toBe(3);
    expect(row.last_error).toBe("mock failure");
  });

  it("marks schedule as published on successful publish", async () => {
    const draftId = createDraft({
      text: "Clean post.", content_type: "text", media_paths: [],
      poll_config: null, visibility: "PUBLIC", tags: [],
    });
    const schedId = addSchedule(draftId, new Date(Date.now() - 1000).toISOString());

    await runSchedulerOnce({
      baseGapMs: 0,
      publish: async () => ({ success: true, linkedinPostId: "urn:li:share:12345" }),
    });

    const row = getDb().prepare("SELECT status FROM scheduled WHERE id = ?").get(schedId) as any;
    expect(row.status).toBe("published");
  });

  it("skips schedules not yet due", async () => {
    const draftId = createDraft({
      text: "Clean post.", content_type: "text", media_paths: [],
      poll_config: null, visibility: "PUBLIC", tags: [],
    });
    const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const schedId = addSchedule(draftId, future);

    const calls: string[] = [];
    await runSchedulerOnce({
      baseGapMs: 0,
      publish: async (id) => { calls.push(id); return { success: true, linkedinPostId: "x" }; },
    });

    expect(calls).toHaveLength(0);
    const row = getDb().prepare("SELECT status FROM scheduled WHERE id = ?").get(schedId) as any;
    expect(row.status).toBe("pending");
  });

  it("catches publish exceptions and treats as failure", async () => {
    const draftId = createDraft({
      text: "Clean post.", content_type: "text", media_paths: [],
      poll_config: null, visibility: "PUBLIC", tags: [],
    });
    const schedId = addSchedule(draftId, new Date(Date.now() - 1000).toISOString());

    await runSchedulerOnce({
      baseGapMs: 0,
      publish: async () => { throw new Error("network boom"); },
    });

    const row = getDb().prepare(
      "SELECT status, attempts, last_error FROM scheduled WHERE id = ?"
    ).get(schedId) as any;
    expect(row.status).toBe("pending"); // one attempt only
    expect(row.attempts).toBe(1);
    expect(row.last_error).toContain("network boom");
  });
});
