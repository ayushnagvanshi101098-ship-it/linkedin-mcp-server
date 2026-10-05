// tests/scrape/session.test.ts
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, statSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sessionStatus } from "../../src/scrape/session.js";

describe("sessionStatus", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "sess-"));
    process.env.LINKEDIN_MCP_HOME = dir;
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.LINKEDIN_MCP_HOME;
  });

  it("reports missing when no file", async () => {
    const s = await sessionStatus();
    expect(s.exists).toBe(false);
    expect(s.path).toContain("scrape-session.json");
  });

  it("reports present + ageMs when file exists", async () => {
    writeFileSync(join(dir, "scrape-session.json"), "{}", { mode: 0o600 });
    const s = await sessionStatus();
    expect(s.exists).toBe(true);
    expect(s.ageMs).toBeGreaterThanOrEqual(0);
    expect(s.modeOctal).toBe("600");
  });
});
