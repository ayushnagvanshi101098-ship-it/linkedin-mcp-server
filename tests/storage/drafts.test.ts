import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { initDb, closeDb } from "../../src/storage/db.js";
import { createDraft, getDraftById, listDrafts, updateDraft, deleteDraft } from "../../src/storage/drafts.js";

describe("drafts storage", () => {
  beforeEach(() => { initDb(":memory:"); });
  afterEach(() => { closeDb(); });

  it("creates and retrieves a draft", () => {
    const id = createDraft({
      text: "Hello LinkedIn!",
      content_type: "text",
      media_paths: [],
      poll_config: null,
      visibility: "PUBLIC",
      tags: ["intro"],
    });

    expect(id).toBeTruthy();
    const draft = getDraftById(id);
    expect(draft).not.toBeNull();
    expect(draft!.text).toBe("Hello LinkedIn!");
    expect(draft!.content_type).toBe("text");
    expect(draft!.tags).toEqual(["intro"]);
    expect(draft!.media_paths).toEqual([]);
    expect(draft!.poll_config).toBeNull();
    expect(draft!.visibility).toBe("PUBLIC");
    expect(draft!.created_at).toBeGreaterThan(0);
  });

  it("lists drafts with tag filter", () => {
    createDraft({ text: "A", content_type: "text", media_paths: [], poll_config: null, visibility: "PUBLIC", tags: ["ai", "tools"] });
    createDraft({ text: "B", content_type: "text", media_paths: [], poll_config: null, visibility: "PUBLIC", tags: ["career"] });
    createDraft({ text: "C", content_type: "text", media_paths: [], poll_config: null, visibility: "PUBLIC", tags: ["ai"] });

    const all = listDrafts();
    expect(all).toHaveLength(3);

    const aiDrafts = listDrafts("ai");
    expect(aiDrafts).toHaveLength(2);
    expect(aiDrafts.every(d => d.tags.includes("ai"))).toBe(true);
  });

  it("updates a draft", () => {
    const id = createDraft({ text: "Original", content_type: "text", media_paths: [], poll_config: null, visibility: "PUBLIC", tags: [] });

    const updated = updateDraft(id, { text: "Revised", tags: ["edited"] });
    expect(updated).toBe(true);

    const draft = getDraftById(id);
    expect(draft!.text).toBe("Revised");
    expect(draft!.tags).toEqual(["edited"]);
    expect(draft!.updated_at).toBeGreaterThanOrEqual(draft!.created_at);
  });

  it("deletes a draft", () => {
    const id = createDraft({ text: "Temp", content_type: "text", media_paths: [], poll_config: null, visibility: "PUBLIC", tags: [] });

    expect(deleteDraft(id)).toBe(true);
    expect(getDraftById(id)).toBeNull();
    expect(deleteDraft(id)).toBe(false);
  });

  it("returns null for non-existent draft", () => {
    expect(getDraftById("non-existent-id")).toBeNull();
  });
});
