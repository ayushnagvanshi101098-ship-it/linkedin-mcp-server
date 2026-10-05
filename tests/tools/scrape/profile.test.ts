// tests/tools/scrape/profile.test.ts
import { describe, it, expect, vi } from "vitest";

vi.mock("../../../src/scrape/browser.js", () => ({
  getPage: vi.fn().mockResolvedValue({
    goto: vi.fn(),
    waitForTimeout: vi.fn(),
    url: () => "https://www.linkedin.com/in/jane-doe/",
    evaluate: vi.fn().mockResolvedValue("Jane Doe\nSoftware Engineer"),
    $$eval: vi.fn().mockResolvedValue(["https://www.linkedin.com/in/john-roe/"]),
  }),
}));

import { handleProfileGet, handleProfileSidebar } from "../../../src/tools/scrape/profile.js";

describe("linkedin_profile_*", () => {
  it("get returns main_profile by default", async () => {
    const r = await handleProfileGet({ username: "jane-doe" }, async () => {});
    expect(r.content[0].text).toContain("Jane Doe");
    expect(r.content[0].text).toContain("main_profile");
  });

  it("get respects sections CSV", async () => {
    const r = await handleProfileGet({ username: "jane-doe", sections: "experience,education" }, async () => {});
    expect(r.content[0].text).toContain("experience");
    expect(r.content[0].text).toContain("education");
  });

  it("get rejects unknown section names", async () => {
    const r = await handleProfileGet({ username: "jane-doe", sections: "made_up_section" }, async () => {});
    expect(r.isError).toBe(true);
    expect(r.content[0].text.toLowerCase()).toContain("unknown");
  });

  it("sidebar returns linked profile URLs", async () => {
    const r = await handleProfileSidebar({ username: "jane-doe" }, async () => {});
    expect(r.content[0].text).toContain("john-roe");
  });
});
