import { describe, it, expect } from "vitest";
import { resolveMemoryDir } from "../../src/integrations/memory_paths.js";

describe("resolveMemoryDir", () => {
  it("derives the Claude Code memory folder from the home directory", () => {
    // The path this server was hardcoded to before it became shareable.
    expect(resolveMemoryDir("/Users/ayush.nagvanshi", undefined)).toBe(
      "/Users/ayush.nagvanshi/.claude/projects/-Users-ayush-nagvanshi/memory/linkedin",
    );
    expect(resolveMemoryDir("/Users/jane", undefined)).toBe(
      "/Users/jane/.claude/projects/-Users-jane/memory/linkedin",
    );
  });

  it("uses LINKEDIN_MCP_MEMORY_DIR when set", () => {
    expect(resolveMemoryDir("/Users/jane", "/tmp/notes")).toBe("/tmp/notes");
    expect(resolveMemoryDir("/Users/jane", "  ")).toBe(
      "/Users/jane/.claude/projects/-Users-jane/memory/linkedin",
    );
  });
});
