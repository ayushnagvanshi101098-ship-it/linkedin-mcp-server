import { describe, it, expect } from "vitest";
import { runLint } from "../../src/lint/linter.js";

describe("lint rules", () => {
  describe("no_em_dash (blocking)", () => {
    it("flags em-dash character", () => {
      const result = runLint("This is a test \u2014 with an em-dash.");
      const v = result.violations.find(x => x.rule === "no_em_dash");
      expect(v).toBeDefined();
      expect(v!.severity).toBe("error");
      expect(result.passed).toBe(false);
    });

    it("passes clean text", () => {
      const result = runLint("This is a clean post. No issues here.");
      expect(result.violations.filter(v => v.severity === "error")).toHaveLength(0);
    });
  });

  describe("max_length (blocking)", () => {
    it("flags text over 3000 chars", () => {
      const result = runLint("a".repeat(3001));
      expect(result.violations.find(v => v.rule === "max_length")).toBeDefined();
      expect(result.passed).toBe(false);
    });

    it("allows exactly 3000 chars", () => {
      const result = runLint("a".repeat(3000));
      expect(result.violations.find(v => v.rule === "max_length")).toBeUndefined();
    });
  });

  describe("no_banned_phrases (blocking)", () => {
    it("flags default banned phrase", () => {
      const result = runLint("In today's fast-paced world, things happen.");
      expect(result.violations.find(v => v.rule === "no_banned_phrases")).toBeDefined();
    });
  });

  describe("hook_fold (advisory)", () => {
    it("warns when first 210 chars have no line break", () => {
      const result = runLint("a".repeat(220));
      const w = result.warnings.find(x => x.rule === "hook_fold");
      expect(w).toBeDefined();
      expect(w!.severity).toBe("warning");
    });

    it("passes when line break inside first 210 chars", () => {
      const result = runLint("Short hook.\n\nRest of the post here.");
      expect(result.warnings.find(v => v.rule === "hook_fold")).toBeUndefined();
    });
  });

  describe("repeat_flex (advisory)", () => {
    it("warns on 10,000+ images pattern", () => {
      const result = runLint("I've generated 10,000+ images this year.");
      expect(result.warnings.find(v => v.rule === "repeat_flex")).toBeDefined();
    });
  });

  describe("passed flag", () => {
    it("passed=true when no errors, even with warnings", () => {
      const result = runLint("a".repeat(220));
      expect(result.passed).toBe(true);
      expect(result.warnings.length).toBeGreaterThan(0);
    });

    it("passed=false when any error", () => {
      const result = runLint("Post with \u2014 em-dash.");
      expect(result.passed).toBe(false);
    });
  });
});
