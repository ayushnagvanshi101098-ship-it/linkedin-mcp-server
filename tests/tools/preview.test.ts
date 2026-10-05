import { describe, it, expect } from "vitest";
import { renderPreview } from "../../src/tools/preview.js";

describe("renderPreview", () => {
  it("shows char and word count", () => {
    const out = renderPreview("Hello world.");
    expect(out).toContain("Chars: 12");
    expect(out).toContain("Words: 2");
  });

  it("marks the see-more fold at 210 chars", () => {
    const text = "a".repeat(250);
    const out = renderPreview(text);
    expect(out).toContain("\u2026see more");
  });

  it("no fold marker for short posts", () => {
    const out = renderPreview("Short post.");
    expect(out).not.toContain("\u2026see more");
  });

  it("preserves line breaks", () => {
    const out = renderPreview("Line 1.\n\nLine 2.");
    expect(out).toContain("Line 1.");
    expect(out).toContain("Line 2.");
  });
});
