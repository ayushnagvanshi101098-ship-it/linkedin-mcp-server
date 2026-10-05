// tests/middleware/diagnostics.test.ts
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { writeDiagnostics } from "../../src/middleware/diagnostics.js";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("writeDiagnostics", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "diag-"));
    process.env.LINKEDIN_MCP_HOME = dir;
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.LINKEDIN_MCP_HOME;
  });

  it("writes a markdown file with tool name + error + sanitized inputs", async () => {
    const path = await writeDiagnostics({
      toolName: "linkedin_post",
      error: new Error("kaboom"),
      inputs: { text: "hi", access_token: "SECRET" },
    });
    expect(path).toMatch(/diagnostics\/.+\.md$/);
    const body = readFileSync(path, "utf8");
    expect(body).toContain("# Diagnostics: linkedin_post");
    expect(body).toContain("kaboom");
    expect(body).toContain('"text": "hi"');
    expect(body).not.toContain("SECRET");
    expect(body).toContain('"access_token": "[REDACTED]"');
  });
});
