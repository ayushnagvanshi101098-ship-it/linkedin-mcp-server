import { describe, it, expect, vi, afterEach } from "vitest";
import { linkedinRequest } from "../../src/api/client.js";

describe("linkedinRequest", () => {
  const originalFetch = global.fetch;
  afterEach(() => { global.fetch = originalFetch; vi.restoreAllMocks(); });

  it("returns success on 200", async () => {
    global.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 200 })
    );
    const r = await linkedinRequest({ url: "/test", accessToken: "t" });
    expect(r.success).toBe(true);
  });

  it("retries on 429 with backoff and eventually succeeds", async () => {
    let count = 0;
    global.fetch = vi.fn().mockImplementation(() => {
      count++;
      if (count < 3) {
        return Promise.resolve(new Response("rate limited", {
          status: 429,
          headers: { "retry-after": "0" },
        }));
      }
      return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    });

    const r = await linkedinRequest({ url: "/test", accessToken: "t" });
    expect(r.success).toBe(true);
    expect(count).toBe(3);
  });

  it("gives up after 3 retries on 429", async () => {
    global.fetch = vi.fn().mockResolvedValue(
      new Response("rate limited", {
        status: 429,
        headers: { "retry-after": "0" },
      })
    );
    const r = await linkedinRequest({ url: "/test", accessToken: "t" });
    expect(r.success).toBe(false);
    expect(r.error).toContain("rate limit");
  }, 10000);

  it("retries once on 500 and succeeds", async () => {
    let count = 0;
    global.fetch = vi.fn().mockImplementation(() => {
      count++;
      if (count === 1) return Promise.resolve(new Response("boom", { status: 500 }));
      return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    });
    const r = await linkedinRequest({ url: "/test", accessToken: "t" });
    expect(r.success).toBe(true);
    expect(count).toBe(2);
  });

  it("does not retry on 400", async () => {
    let count = 0;
    global.fetch = vi.fn().mockImplementation(() => {
      count++;
      return Promise.resolve(new Response("bad req", { status: 400 }));
    });
    const r = await linkedinRequest({ url: "/test", accessToken: "t" });
    expect(r.success).toBe(false);
    expect(count).toBe(1);
  });
});
