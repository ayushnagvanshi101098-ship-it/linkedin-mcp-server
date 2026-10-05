import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { initDb, closeDb } from "../../src/storage/db.js";
import { createDraft } from "../../src/storage/drafts.js";
import { publishDraftRow } from "../../src/tools/publishing.js";
import * as auth from "../../src/api/auth.js";

describe("publishDraftRow", () => {
  beforeEach(() => {
    initDb(":memory:");
    vi.restoreAllMocks();
    // Force unauthenticated state so tests never hit the real LinkedIn API,
    // even if a real token file exists on the dev machine.
    vi.spyOn(auth, "getStoredToken").mockReturnValue(null);
  });
  afterEach(() => {
    closeDb();
  });

  it("returns error when draft not found", async () => {
    const result = await publishDraftRow("nonexistent-id");
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toContain("not found");
  });

  it("returns lint error when text fails lint and bypassLint is false", async () => {
    const draftId = createDraft({
      text: "Post with \u2014 em-dash.",
      content_type: "text",
      media_paths: [],
      poll_config: null,
      visibility: "PUBLIC",
      tags: [],
    });
    const result = await publishDraftRow(draftId);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.toLowerCase()).toContain("lint");
  });

  it("proceeds past lint when bypassLint=true (auth will fail in test env but NOT on lint)", async () => {
    const draftId = createDraft({
      text: "Post with \u2014 em-dash.",
      content_type: "text",
      media_paths: [],
      poll_config: null,
      visibility: "PUBLIC",
      tags: [],
    });
    const result = await publishDraftRow(draftId, { bypassLint: true });
    // We expect failure due to no stored token, NOT due to lint
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.toLowerCase()).not.toContain("lint");
  });
});
