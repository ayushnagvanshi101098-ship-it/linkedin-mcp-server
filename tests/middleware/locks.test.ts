// tests/middleware/locks.test.ts
import { describe, it, expect } from "vitest";
import { withLocks } from "../../src/middleware/locks.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("withLocks", () => {
  it("read-only tools run lock-free in parallel", async () => {
    const order: string[] = [];
    await Promise.all([
      withLocks("linkedin_drafts_list", async () => { order.push("a-start"); await sleep(20); order.push("a-end"); }),
      withLocks("linkedin_status",       async () => { order.push("b-start"); await sleep(20); order.push("b-end"); }),
    ]);
    // a-start and b-start should both come before any -end (parallel)
    expect(order.slice(0, 2).sort()).toEqual(["a-start", "b-start"]);
  });

  it("scrape tools serialize against each other", async () => {
    const order: string[] = [];
    await Promise.all([
      withLocks("linkedin_inbox",         async () => { order.push("a-start"); await sleep(20); order.push("a-end"); }),
      withLocks("linkedin_profile_get",   async () => { order.push("b-start"); await sleep(20); order.push("b-end"); }),
    ]);
    // first task fully completes before second starts
    const aEndIdx = order.indexOf("a-end");
    const bStartIdx = order.indexOf("b-start");
    expect(aEndIdx).toBeLessThan(bStartIdx);
  });

  it("write tools serialize against each other", async () => {
    const order: string[] = [];
    await Promise.all([
      withLocks("linkedin_post",   async () => { order.push("a-start"); await sleep(20); order.push("a-end"); }),
      withLocks("linkedin_react",  async () => { order.push("b-start"); await sleep(20); order.push("b-end"); }),
    ]);
    expect(order.indexOf("a-end")).toBeLessThan(order.indexOf("b-start"));
  });

  it("scrape tool and write tool can run in parallel (different locks)", async () => {
    const order: string[] = [];
    await Promise.all([
      withLocks("linkedin_inbox",  async () => { order.push("scrape-start"); await sleep(30); order.push("scrape-end"); }),
      withLocks("linkedin_post",   async () => { order.push("write-start");  await sleep(30); order.push("write-end"); }),
    ]);
    expect(order.slice(0, 2).sort()).toEqual(["scrape-start", "write-start"]);
  });

  it("scrape write tools (message_send) take BOTH locks", async () => {
    // message_send must serialize against other scrape AND other writes
    const order: string[] = [];
    await Promise.all([
      withLocks("linkedin_message_send", async () => { order.push("ms-start"); await sleep(30); order.push("ms-end"); }),
      withLocks("linkedin_inbox",        async () => { order.push("inbox-start"); await sleep(10); order.push("inbox-end"); }),
      withLocks("linkedin_post",         async () => { order.push("post-start"); await sleep(10); order.push("post-end"); }),
    ]);
    // message_send finishes before inbox or post can start
    expect(order.indexOf("ms-end")).toBeLessThan(order.indexOf("inbox-start"));
    expect(order.indexOf("ms-end")).toBeLessThan(order.indexOf("post-start"));
  });
});
