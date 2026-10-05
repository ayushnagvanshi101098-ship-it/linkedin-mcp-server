import { describe, it, expect, vi } from "vitest";

vi.mock("../../../src/scrape/browser.js", () => ({
  getPage: vi.fn().mockResolvedValue({
    goto: vi.fn(),
    waitForTimeout: vi.fn(),
    waitForSelector: vi.fn(),
    click: vi.fn(),
    fill: vi.fn(),
    url: () => "https://www.linkedin.com/in/jane-doe/",
    evaluate: vi.fn().mockResolvedValue(""),
    $$eval: vi.fn().mockResolvedValue([]),
  }),
}));

import { handleConnectSend, executeConnectSend } from "../../../src/tools/scrape/connect.js";

describe("linkedin_connect_send", () => {
  it("staging returns pending action with SEND IT", async () => {
    const r = await handleConnectSend({ username: "jane-doe", note: "hi" }, async () => {});
    expect(r.content[0].text).toContain("SEND IT");
  });
  it("rejects missing username", async () => {
    const r = await handleConnectSend({ username: "" } as any, async () => {});
    expect(r.isError).toBe(true);
  });
  it("execute sends connection request", async () => {
    const r = await executeConnectSend({ username: "jane-doe", note: "hi" }, async () => {});
    expect(r.content[0].text.toLowerCase()).toContain("sent");
  });
});
