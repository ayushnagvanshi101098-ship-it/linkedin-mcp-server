// tests/tools/scrape/company.test.ts
import { describe, it, expect, vi } from "vitest";

vi.mock("../../../src/scrape/browser.js", () => ({
  getPage: vi.fn().mockResolvedValue({
    goto: vi.fn(),
    waitForTimeout: vi.fn(),
    url: () => "https://www.linkedin.com/company/acme/about/",
    evaluate: vi.fn().mockResolvedValue("About Acme\nAcme Corp does things"),
    $$eval: vi.fn().mockResolvedValue([]),
  }),
}));

import { handleCompanyGet, handleCompanyPosts } from "../../../src/tools/scrape/company.js";

describe("linkedin_company_*", () => {
  it("get returns about content by default", async () => {
    const r = await handleCompanyGet({ slug: "acme" }, async () => {});
    expect(r.content[0].text).toContain("About Acme");
  });
  it("get respects sections CSV", async () => {
    const r = await handleCompanyGet({ slug: "acme", sections: "main_profile,posts" }, async () => {});
    expect(r.content[0].text).toContain("main_profile");
    expect(r.content[0].text).toContain("posts");
  });
  it("posts returns the posts feed", async () => {
    const r = await handleCompanyPosts({ slug: "acme" }, async () => {});
    expect(r.content[0].text).toContain("About Acme");
  });
});
