// tests/types/errors.test.ts
import { describe, it, expect } from "vitest";
import {
  LinkedInMcpError,
  AuthExpiredError,
  ScrapeAuthError,
  RateLimitedError,
  ScopeGatedError,
  BrowserNotReadyError,
  TargetNotFoundError,
  ConfirmationRequiredError,
} from "../../src/types/errors.js";

describe("LinkedIn MCP error hierarchy", () => {
  it("base error carries message + optional hint + diagnosticsPath", () => {
    const e = new LinkedInMcpError("boom", "try again", "/tmp/d.md");
    expect(e.message).toBe("boom");
    expect(e.hint).toBe("try again");
    expect(e.diagnosticsPath).toBe("/tmp/d.md");
    expect(e.name).toBe("LinkedInMcpError");
  });

  it("subclasses preserve their class name", () => {
    expect(new AuthExpiredError("x").name).toBe("AuthExpiredError");
    expect(new ScrapeAuthError("x").name).toBe("ScrapeAuthError");
    expect(new RateLimitedError("x").name).toBe("RateLimitedError");
    expect(new ScopeGatedError("x").name).toBe("ScopeGatedError");
    expect(new BrowserNotReadyError("x").name).toBe("BrowserNotReadyError");
    expect(new TargetNotFoundError("x").name).toBe("TargetNotFoundError");
    expect(new ConfirmationRequiredError("x").name).toBe("ConfirmationRequiredError");
  });

  it("instanceof chains all work", () => {
    expect(new RateLimitedError("x")).toBeInstanceOf(LinkedInMcpError);
  });
});
