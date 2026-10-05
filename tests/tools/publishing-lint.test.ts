import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { initDb, closeDb } from "../../src/storage/db.js";
import { handlePost } from "../../src/tools/publishing.js";

describe("handlePost lint gate", () => {
  beforeEach(() => { initDb(":memory:"); });
  afterEach(() => { closeDb(); });

  it("blocks posts with em-dash when bypass_lint is not set", async () => {
    const result = await handlePost({
      text: "Post with \u2014 em-dash.",
      content_type: "text",
      visibility: "PUBLIC",
      media_paths: [],
    } as any);
    const out = result.content[0].text;
    expect(out).toContain("Lint FAILED");
    expect(out).toContain("no_em_dash");
  });

  it("allows posts with em-dash when bypass_lint=true", async () => {
    const result = await handlePost({
      text: "Post with \u2014 em-dash.",
      content_type: "text",
      visibility: "PUBLIC",
      media_paths: [],
      bypass_lint: true,
    } as any);
    const out = result.content[0].text;
    expect(out).not.toContain("Lint FAILED");
  });

  it("clean post proceeds to pending action", async () => {
    const result = await handlePost({
      text: "This is a clean post about specific things.",
      content_type: "text",
      visibility: "PUBLIC",
      media_paths: [],
    } as any);
    const out = result.content[0].text;
    expect(out).not.toContain("Lint FAILED");
  });
});
