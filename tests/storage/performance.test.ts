import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { initDb, closeDb } from "../../src/storage/db.js";
import { upsertPerformance, getPerformance } from "../../src/storage/performance.js";

describe("performance storage", () => {
  beforeEach(() => {
    initDb(":memory:");
  });
  afterEach(() => {
    closeDb();
  });

  it("upsert then get returns same metrics", () => {
    upsertPerformance("urn:li:share:1", {
      impressions: 1000,
      likes: 40,
      comments: 3,
      reposts: 1,
    });
    const r = getPerformance("urn:li:share:1");
    expect(r?.impressions).toBe(1000);
    expect(r?.likes).toBe(40);
    expect(r?.comments).toBe(3);
    expect(r?.reposts).toBe(1);
    expect(r?.polled_at).toBeGreaterThan(0);
  });

  it("upsert overwrites existing row", () => {
    upsertPerformance("urn:li:share:x", {
      impressions: 1,
      likes: 0,
      comments: 0,
      reposts: 0,
    });
    upsertPerformance("urn:li:share:x", {
      impressions: 5000,
      likes: 50,
      comments: 5,
      reposts: 2,
    });
    const r = getPerformance("urn:li:share:x");
    expect(r?.impressions).toBe(5000);
    expect(r?.likes).toBe(50);
  });

  it("get returns null for unknown post", () => {
    expect(getPerformance("urn:li:share:nope")).toBeNull();
  });
});
