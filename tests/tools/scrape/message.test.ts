import { describe, it, expect, vi } from "vitest";

vi.mock("../../../src/scrape/browser.js", () => ({
  getPage: vi.fn().mockResolvedValue({
    goto: vi.fn(),
    waitForTimeout: vi.fn(),
    waitForSelector: vi.fn(),
    fill: vi.fn(),
    click: vi.fn(),
    url: () => "https://www.linkedin.com/messaging/thread/jane-doe/",
    evaluate: vi.fn().mockResolvedValue(""),
    $$eval: vi.fn().mockResolvedValue([]),
  }),
}));

import { handleMessageSend, executeMessageSend } from "../../../src/tools/scrape/message.js";

describe("linkedin_message_send", () => {
  it("staging returns pending action with SEND IT keyword", async () => {
    const r = await handleMessageSend({ username: "jane-doe", message: "hi" }, async () => {});
    expect(r.content[0].text).toContain("SEND IT");
    expect(r.content[0].text).toContain("jane-doe");
  });

  it("rejects empty message", async () => {
    const r = await handleMessageSend({ username: "jane-doe", message: "" }, async () => {});
    expect(r.isError).toBe(true);
  });

  it("execute sends message and returns confirmation", async () => {
    const r = await executeMessageSend({ username: "jane-doe", message: "hi" }, async () => {});
    expect(r.content[0].text.toLowerCase()).toContain("sent");
  });
});
