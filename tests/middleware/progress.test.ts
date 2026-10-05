// tests/middleware/progress.test.ts
import { describe, it, expect, vi } from "vitest";
import { makeProgress } from "../../src/middleware/progress.js";

describe("makeProgress", () => {
  it("returns a no-op when no progressToken present", async () => {
    const send = vi.fn();
    const reporter = makeProgress({ _meta: {}, sendNotification: send } as any);
    await reporter("hello");
    expect(send).not.toHaveBeenCalled();
  });

  it("emits notifications/progress when progressToken present", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const reporter = makeProgress({
      _meta: { progressToken: "tok-1" },
      sendNotification: send,
    } as any);
    await reporter("loading", 30, 100);
    expect(send).toHaveBeenCalledWith({
      method: "notifications/progress",
      params: { progressToken: "tok-1", progress: 30, total: 100, message: "loading" },
    });
  });

  it("defaults progress=0 total=100", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const reporter = makeProgress({
      _meta: { progressToken: 7 },
      sendNotification: send,
    } as any);
    await reporter("starting");
    expect(send).toHaveBeenCalledWith({
      method: "notifications/progress",
      params: { progressToken: 7, progress: 0, total: 100, message: "starting" },
    });
  });
});
