// tests/scrape/extractor.test.ts
import { describe, it, expect } from "vitest";
import { stripLinkedInNoise } from "../../src/scrape/extractor.js";

describe("stripLinkedInNoise", () => {
  it("removes the About/Accessibility footer block", () => {
    const input = "Real content here\n\nAbout\nAccessibility\nTalent Solutions\nMore footer junk";
    expect(stripLinkedInNoise(input)).toContain("Real content here");
    expect(stripLinkedInNoise(input)).not.toContain("Accessibility");
  });

  it("removes 'More profiles for you' sidebar marker and below", () => {
    const input = "Profile body\n\nMore profiles for you\nJane Doe\nJohn Smith";
    expect(stripLinkedInNoise(input)).toContain("Profile body");
    expect(stripLinkedInNoise(input)).not.toContain("Jane Doe");
  });

  it("removes 'Explore premium profiles' upsell", () => {
    const input = "Body\nExplore premium profiles\nUpsell text";
    expect(stripLinkedInNoise(input)).toContain("Body");
    expect(stripLinkedInNoise(input)).not.toContain("Upsell text");
  });

  it("collapses excessive blank lines", () => {
    const input = "a\n\n\n\n\nb";
    expect(stripLinkedInNoise(input)).toBe("a\n\nb");
  });

  it("returns empty string for empty input", () => {
    expect(stripLinkedInNoise("")).toBe("");
  });
});
