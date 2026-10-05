import { describe, it, expect, vi } from "vitest";

// Mock config to force consumer tier
vi.mock("../../src/config.js", () => ({
  getConfig: vi.fn(() => ({
    scopes: ["openid", "profile", "w_member_social"],
    api_tier: "consumer",
  })),
  isConsumerTier: vi.fn(() => true),
}));

import { getComments, postComment } from "../../src/api/comments.js";
import { reactToPost } from "../../src/api/reactions.js";
import {
  getPostAnalytics,
  getFollowerStats,
} from "../../src/api/analytics.js";

describe("Scope Gating — Consumer Tier", () => {
  it("blocks comments with upgrade message", async () => {
    const result = await getComments("some-post-id");
    expect(result.success).toBe(false);
    expect(result.error).toContain("Community Management API");
    expect(result.error).toContain("upgrade");
  });

  it("blocks posting comments with upgrade message", async () => {
    const result = await postComment("some-post-id", "Nice post!");
    expect(result.success).toBe(false);
    expect(result.error).toContain("Community Management API");
  });

  it("blocks reactions with upgrade message", async () => {
    const result = await reactToPost("some-post-id", "LIKE");
    expect(result.success).toBe(false);
    expect(result.error).toContain("Community Management API");
  });

  it("blocks analytics with upgrade message", async () => {
    const result = await getPostAnalytics("some-post-id");
    expect(result.success).toBe(false);
    expect(result.error).toContain("Community Management API");
  });

  it("blocks follower stats with upgrade message", async () => {
    const result = await getFollowerStats();
    expect(result.success).toBe(false);
    expect(result.error).toContain("Community Management API");
  });
});
