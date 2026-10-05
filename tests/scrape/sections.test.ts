// tests/scrape/sections.test.ts
import { describe, it, expect } from "vitest";
import { PERSON_SECTIONS, COMPANY_SECTIONS, parseSectionsParam } from "../../src/scrape/sections.js";

describe("section dictionaries", () => {
  it("PERSON_SECTIONS has the 10 documented sections", () => {
    const expected = [
      "main_profile", "experience", "education", "skills", "honors",
      "languages", "certifications", "projects", "interests", "posts", "contact_info",
    ];
    for (const k of expected) expect(PERSON_SECTIONS).toHaveProperty(k);
  });
  it("COMPANY_SECTIONS has core sections", () => {
    expect(COMPANY_SECTIONS).toHaveProperty("main_profile");
    expect(COMPANY_SECTIONS).toHaveProperty("posts");
    expect(COMPANY_SECTIONS).toHaveProperty("jobs");
  });
  it("parseSectionsParam returns default when undefined", () => {
    expect(parseSectionsParam(undefined, ["main_profile"])).toEqual(["main_profile"]);
  });
  it("parseSectionsParam splits CSV and trims", () => {
    expect(parseSectionsParam("experience, education ,skills", [])).toEqual([
      "experience", "education", "skills",
    ]);
  });
  it("parseSectionsParam dedupes", () => {
    expect(parseSectionsParam("a,b,a", [])).toEqual(["a", "b"]);
  });
});
