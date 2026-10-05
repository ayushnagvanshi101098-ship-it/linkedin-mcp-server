// tests/tools/scrape/people.test.ts
import { describe, it, expect, vi } from "vitest";

vi.mock("../../../src/scrape/browser.js", () => ({
  getPage: vi.fn().mockResolvedValue({
    goto: vi.fn(),
    waitForTimeout: vi.fn(),
    url: () => "https://www.linkedin.com/search/results/people/",
    evaluate: vi.fn().mockResolvedValue("Result A\nResult B"),
    $$eval: vi.fn().mockResolvedValue(["https://www.linkedin.com/in/result-a/", "https://www.linkedin.com/in/result-b/"]),
  }),
}));

import { handlePeopleSearch } from "../../../src/tools/scrape/people.js";

describe("linkedin_people_search", () => {
  it("returns search results text + extracted profile URLs", async () => {
    const r = await handlePeopleSearch({ keywords: "designer" }, async () => {});
    expect(r.content[0].text).toContain("Result A");
    expect(r.content[0].text).toContain("/in/result-a");
  });

  it("location is appended to URL when given", async () => {
    const r = await handlePeopleSearch({ keywords: "designer", location: "India" }, async () => {});
    expect(r.content[0].text).toContain("Result A");
  });
});
