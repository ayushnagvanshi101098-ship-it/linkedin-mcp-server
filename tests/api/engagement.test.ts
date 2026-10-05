import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

beforeEach(() => fetchMock.mockReset());
afterEach(() => vi.unstubAllGlobals());

import { fetchPostEngagement } from "../../src/api/engagement.js";

describe("fetchPostEngagement", () => {
  it("returns aggregated counts on 200", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      numLikes: 12, numComments: 3, numShares: 1, numImpressions: 200,
    }), { status: 200 }));
    const r = await fetchPostEngagement("urn:li:share:123", "TOKEN");
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data).toMatchObject({ likes: 12, comments: 3, shares: 1, impressions: 200 });
    }
  });

  it("returns scope-gated message on 403", async () => {
    fetchMock.mockResolvedValueOnce(new Response("forbidden", { status: 403 }));
    const r = await fetchPostEngagement("urn:li:share:123", "TOKEN");
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error).toContain("Community Management API");
  });
});
