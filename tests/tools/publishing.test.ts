import { describe, it, expect, beforeEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { validatePublishInput } from "../../src/tools/publishing.js";

describe("Publishing — Input Validation", () => {
  const tmpDir = path.join(os.tmpdir(), "linkedin-mcp-test");

  beforeEach(() => {
    if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
  });

  it("validates text-only post", () => {
    const result = validatePublishInput({ text: "Hello!", content_type: "text", visibility: "PUBLIC" });
    expect(result.valid).toBe(true);
  });

  it("rejects empty text", () => {
    const result = validatePublishInput({ text: "", content_type: "text", visibility: "PUBLIC" });
    expect(result.valid).toBe(false);
    expect(result.error).toContain("text");
  });

  it("rejects text over 3000 chars", () => {
    const result = validatePublishInput({ text: "x".repeat(3001), content_type: "text", visibility: "PUBLIC" });
    expect(result.valid).toBe(false);
  });

  it("rejects image post with missing file", () => {
    const result = validatePublishInput({
      text: "Hello!", content_type: "image", media_paths: ["/nonexistent/file.jpg"], visibility: "PUBLIC",
    });
    expect(result.valid).toBe(false);
    expect(result.error).toContain("not found");
  });

  it("rejects image post with wrong format", () => {
    const txtFile = path.join(tmpDir, "test.txt");
    fs.writeFileSync(txtFile, "not an image");
    const result = validatePublishInput({
      text: "Hello!", content_type: "image", media_paths: [txtFile], visibility: "PUBLIC",
    });
    expect(result.valid).toBe(false);
    expect(result.error).toContain("Unsupported");
  });

  it("validates poll with correct options", () => {
    const result = validatePublishInput({
      text: "What do you think?", content_type: "poll",
      poll_question: "Best language?", poll_options: ["TypeScript", "Python", "Rust"],
      poll_duration_days: 3, visibility: "PUBLIC",
    });
    expect(result.valid).toBe(true);
  });

  it("rejects poll with less than 2 options", () => {
    const result = validatePublishInput({
      text: "What do you think?", content_type: "poll",
      poll_question: "Best language?", poll_options: ["TypeScript"],
      poll_duration_days: 3, visibility: "PUBLIC",
    });
    expect(result.valid).toBe(false);
  });

  it("rejects multi_image with more than 20 files", () => {
    const result = validatePublishInput({
      text: "Gallery", content_type: "multi_image",
      media_paths: Array(21).fill("/some/path.jpg"), visibility: "PUBLIC",
    });
    expect(result.valid).toBe(false);
    expect(result.error).toContain("20");
  });
});
