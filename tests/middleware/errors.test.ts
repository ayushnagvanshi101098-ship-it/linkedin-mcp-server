// tests/middleware/errors.test.ts
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withErrors } from "../../src/middleware/errors.js";
import {
  AuthExpiredError, ScrapeAuthError, RateLimitedError,
  TargetNotFoundError, ScopeGatedError, BrowserNotReadyError,
} from "../../src/types/errors.js";

describe("withErrors", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "err-"));
    process.env.LINKEDIN_MCP_HOME = dir;
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.LINKEDIN_MCP_HOME;
  });

  it("passes through successful results", async () => {
    const r = await withErrors("linkedin_status", {}, async () => ({
      content: [{ type: "text", text: "ok" }],
    }));
    expect(r.content[0]).toMatchObject({ type: "text", text: "ok" });
  });

  it("maps AuthExpiredError to friendly text + isError true", async () => {
    const r = await withErrors("linkedin_post", {}, async () => {
      throw new AuthExpiredError("session expired");
    });
    expect(r.isError).toBe(true);
    const txt = (r.content[0] as { text: string }).text;
    expect(txt).toContain("Session expired");
    expect(txt).toContain("linkedin_auth");
    expect(txt).toMatch(/diagnostics\/.+\.md/);
  });

  it("maps ScrapeAuthError with scrape-login hint", async () => {
    const r = await withErrors("linkedin_inbox", {}, async () => {
      throw new ScrapeAuthError("not logged in");
    });
    expect((r.content[0] as { text: string }).text).toContain("linkedin_scrape_login");
  });

  it("maps RateLimitedError with backoff hint", async () => {
    const r = await withErrors("linkedin_inbox", {}, async () => {
      throw new RateLimitedError("rate limited");
    });
    expect((r.content[0] as { text: string }).text.toLowerCase()).toContain("rate");
  });

  it("maps TargetNotFoundError with verify hint", async () => {
    const r = await withErrors("linkedin_profile_get", { username: "x" }, async () => {
      throw new TargetNotFoundError("not found");
    });
    expect((r.content[0] as { text: string }).text).toContain("Verify");
  });

  it("maps ScopeGatedError without crash", async () => {
    const r = await withErrors("linkedin_post_engagement", {}, async () => {
      throw new ScopeGatedError("Community Mgmt API needed");
    });
    expect(r.isError).toBe(true);
  });

  it("falls back to generic friendly message for unknown errors", async () => {
    const r = await withErrors("linkedin_post", {}, async () => {
      throw new Error("totally unexpected");
    });
    expect(r.isError).toBe(true);
    expect((r.content[0] as { text: string }).text).toContain("totally unexpected");
    expect((r.content[0] as { text: string }).text).toMatch(/diagnostics\/.+\.md/);
  });

  it("does not leak BrowserNotReadyError stack to user", async () => {
    const r = await withErrors("linkedin_inbox", {}, async () => {
      throw new BrowserNotReadyError("playwright not initialised");
    });
    expect((r.content[0] as { text: string }).text).not.toContain("at Object");
  });
});
