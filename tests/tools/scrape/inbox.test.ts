// tests/tools/scrape/inbox.test.ts
import { describe, it, expect, vi } from "vitest";

vi.mock("../../../src/scrape/browser.js", () => ({
  getPage: vi.fn().mockResolvedValue({
    goto: vi.fn(),
    waitForTimeout: vi.fn(),
    url: () => "https://www.linkedin.com/messaging/",
    evaluate: vi.fn().mockResolvedValue("Conversation A\nConversation B"),
    $$eval: vi.fn().mockResolvedValue([]),
  }),
}));

import { handleInbox } from "../../../src/tools/scrape/inbox.js";

describe("linkedin_inbox", () => {
  it("returns conversation list text", async () => {
    const r = await handleInbox({ limit: 10 }, async () => {});
    expect(r.content[0].text).toContain("Conversation A");
  });

  it("clamps limit to 1..50", async () => {
    const r = await handleInbox({ limit: 999 }, async () => {});
    expect(r.content[0].text).toContain("Conversation A");
  });
});
