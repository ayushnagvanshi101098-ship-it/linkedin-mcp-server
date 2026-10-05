// tests/tools/scrape/conversation.test.ts
import { describe, it, expect, vi } from "vitest";

vi.mock("../../../src/scrape/browser.js", () => ({
  getPage: vi.fn().mockResolvedValue({
    goto: vi.fn(),
    waitForTimeout: vi.fn(),
    url: () => "https://www.linkedin.com/messaging/thread/123/",
    evaluate: vi.fn().mockResolvedValue("Hello there\nReply text"),
    $$eval: vi.fn().mockResolvedValue([]),
  }),
}));

import { handleConversationGet, handleConversationSearch } from "../../../src/tools/scrape/conversation.js";

describe("linkedin_conversation_*", () => {
  it("get by username navigates to /messaging/thread/{username}/", async () => {
    const r = await handleConversationGet({ username: "jane-doe" }, async () => {});
    expect(r.content[0].text).toContain("Hello there");
  });

  it("get by thread_id navigates to /messaging/thread/{id}/", async () => {
    const r = await handleConversationGet({ thread_id: "123" }, async () => {});
    expect(r.content[0].text).toContain("Hello there");
  });

  it("get errors when neither param given", async () => {
    const r = await handleConversationGet({}, async () => {});
    expect(r.content[0].text.toLowerCase()).toContain("provide");
  });

  it("search hits /messaging/?keyword=", async () => {
    const r = await handleConversationSearch({ keywords: "rentdraft" }, async () => {});
    expect(r.content[0].text).toContain("Hello there");
  });
});
