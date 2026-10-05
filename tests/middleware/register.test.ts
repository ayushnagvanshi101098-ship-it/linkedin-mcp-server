// tests/middleware/register.test.ts
import { describe, it, expect, vi } from "vitest";
import { wrapHandler } from "../../src/middleware/register.js";
import { RateLimitedError } from "../../src/types/errors.js";

describe("wrapHandler", () => {
  it("composes locks + errors + progress around a handler", async () => {
    const inner = vi.fn().mockResolvedValue({ content: [{ type: "text", text: "ok" }] });
    const wrapped = wrapHandler("linkedin_drafts_list", inner);
    const r = await wrapped({}, { _meta: {}, sendNotification: vi.fn() } as any);
    expect(inner).toHaveBeenCalled();
    expect(r.content[0]).toMatchObject({ text: "ok" });
  });

  it("catches errors thrown by handler and returns friendly result", async () => {
    const wrapped = wrapHandler("linkedin_inbox", async () => {
      throw new RateLimitedError("slow down");
    });
    const r = await wrapped({}, { _meta: {}, sendNotification: vi.fn() } as any);
    expect(r.isError).toBe(true);
  });

  it("passes inputs through to handler as first arg", async () => {
    const inner = vi.fn().mockResolvedValue({ content: [{ type: "text", text: "ok" }] });
    const wrapped = wrapHandler("linkedin_drafts_get", inner);
    await wrapped({ id: "abc" }, { _meta: {}, sendNotification: vi.fn() } as any);
    expect(inner).toHaveBeenCalledWith({ id: "abc" }, expect.any(Function));
  });
});
