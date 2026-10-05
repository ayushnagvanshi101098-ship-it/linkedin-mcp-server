import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { checkContradictions } from "../../src/integrations/theses.js";

describe("checkContradictions", () => {
  const thesesPath = path.join(os.tmpdir(), `theses_${Date.now()}.md`);
  const arcsPath = path.join(os.tmpdir(), `arcs_${Date.now()}.md`);

  beforeEach(() => {
    fs.writeFileSync(
      thesesPath,
      [
        "# Theses",
        "",
        '### 1. "Prompting is only 10% of the work"',
        "Curation and research dominate output quality. Taste compounds.",
        "",
        '### 2. "Indian visual traditions are competitive advantage"',
        "Kalighat, Madhubani, Warli give Indian creators a moat.",
      ].join("\n"),
    );
    fs.writeFileSync(
      arcsPath,
      [
        "# Arcs",
        "",
        '### 1. "English Lit Advantage"',
        "Close reading skills transfer to prompt engineering.",
      ].join("\n"),
    );
  });

  afterEach(() => {
    if (fs.existsSync(thesesPath)) fs.unlinkSync(thesesPath);
    if (fs.existsSync(arcsPath)) fs.unlinkSync(arcsPath);
  });

  it("ranks thesis by keyword overlap with post", () => {
    const matches = checkContradictions(
      "Your curation matters more than the prompt. Research and taste compound.",
      { thesesPath, arcsPath },
    );
    expect(matches.length).toBeGreaterThan(0);
    expect(matches[0].title).toContain("Prompting");
    expect(matches[0].source).toBe("thesis");
    expect(matches[0].overlap_score).toBeGreaterThan(0);
  });

  it("returns empty or low scores when no meaningful overlap", () => {
    const matches = checkContradictions(
      "Today I cooked eggs for breakfast in my kitchen sink.",
      { thesesPath, arcsPath },
    );
    expect(matches.every((m) => m.overlap_score < 1)).toBe(true);
  });

  it("matches against arcs too", () => {
    const matches = checkContradictions(
      "My English literature background shapes how I read prompts.",
      { thesesPath, arcsPath },
    );
    const arcMatch = matches.find((m) => m.source === "arc");
    expect(arcMatch).toBeDefined();
  });

  it("returns empty array when files do not exist", () => {
    const matches = checkContradictions("any text here", {
      thesesPath: "/tmp/no_theses_xyz_phase3a.md",
      arcsPath: "/tmp/no_arcs_xyz_phase3a.md",
    });
    expect(matches).toEqual([]);
  });
});
