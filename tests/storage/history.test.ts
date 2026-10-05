import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { initDb, closeDb } from "../../src/storage/db.js";
import { insertHistory, listHistory } from "../../src/storage/history.js";

describe("history storage", () => {
  beforeEach(() => { initDb(":memory:"); });
  afterEach(() => { closeDb(); });

  it("inserts and retrieves a history entry", () => {
    const id = insertHistory({
      linkedin_post_id: "urn:li:share:123",
      text: "My first post",
      content_type: "text",
      media_paths: [],
      visibility: "PUBLIC",
      draft_id: null,
    });

    expect(id).toBeTruthy();
    const entries = listHistory();
    expect(entries).toHaveLength(1);
    expect(entries[0].text).toBe("My first post");
    expect(entries[0].linkedin_post_id).toBe("urn:li:share:123");
    expect(entries[0].published_at).toBeGreaterThan(0);
  });

  it("filters by content type", () => {
    insertHistory({ linkedin_post_id: null, text: "Text post", content_type: "text", media_paths: [], visibility: "PUBLIC", draft_id: null });
    insertHistory({ linkedin_post_id: null, text: "Image post", content_type: "image", media_paths: ["/img.png"], visibility: "PUBLIC", draft_id: null });
    insertHistory({ linkedin_post_id: null, text: "Another text", content_type: "text", media_paths: [], visibility: "PUBLIC", draft_id: null });

    const textOnly = listHistory({ content_type: "text" });
    expect(textOnly).toHaveLength(2);
    expect(textOnly.every(e => e.content_type === "text")).toBe(true);
  });

  it("respects limit parameter", () => {
    for (let i = 0; i < 5; i++) {
      insertHistory({ linkedin_post_id: null, text: `Post ${i}`, content_type: "text", media_paths: [], visibility: "PUBLIC", draft_id: null });
    }

    const limited = listHistory({ limit: 3 });
    expect(limited).toHaveLength(3);

    const defaultLimit = listHistory();
    expect(defaultLimit).toHaveLength(5); // all 5 since less than default 20
  });
});
