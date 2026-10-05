// tests/scrape/ratelimit.test.ts
import { describe, it, expect, vi } from "vitest";
import { withScrapeRetry } from "../../src/scrape/ratelimit.js";
import { RateLimitedError, TargetNotFoundError } from "../../src/types/errors.js";

describe("withScrapeRetry", () => {
  it("returns immediately on success", async () => {
    const fn = vi.fn().mockResolvedValue("ok");
    expect(await withScrapeRetry(fn, undefined, { initialMs: 1, maxRetries: 2 })).toBe("ok");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("retries on RateLimitedError up to maxRetries then throws", async () => {
    const fn = vi.fn().mockRejectedValue(new RateLimitedError("nope"));
    await expect(
      withScrapeRetry(fn, undefined, { initialMs: 1, maxRetries: 2 }),
    ).rejects.toBeInstanceOf(RateLimitedError);
    expect(fn).toHaveBeenCalledTimes(3); // initial + 2 retries
  });

  it("succeeds on second try after one rate-limit", async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new RateLimitedError("nope"))
      .mockResolvedValueOnce("eventually");
    expect(await withScrapeRetry(fn, undefined, { initialMs: 1, maxRetries: 2 })).toBe("eventually");
  });

  it("does NOT retry on non-rate-limit errors", async () => {
    const fn = vi.fn().mockRejectedValue(new TargetNotFoundError("404"));
    await expect(
      withScrapeRetry(fn, undefined, { initialMs: 1, maxRetries: 2 }),
    ).rejects.toBeInstanceOf(TargetNotFoundError);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("calls progress callback when provided", async () => {
    const progress = vi.fn().mockResolvedValue(undefined);
    const fn = vi.fn()
      .mockRejectedValueOnce(new RateLimitedError("nope"))
      .mockResolvedValueOnce("ok");
    await withScrapeRetry(fn, progress, { initialMs: 1, maxRetries: 2 });
    expect(progress).toHaveBeenCalled();
    expect(progress.mock.calls[0][0]).toContain("Rate-limited");
  });
});
