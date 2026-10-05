import { RULES, type Violation } from "./rules.js";

export interface LintResult {
  passed: boolean;
  violations: Violation[];
  warnings: Violation[];
}

export function runLint(text: string): LintResult {
  const all: Violation[] = [];
  for (const rule of RULES) {
    const v = rule.check(text);
    if (v) all.push(v);
  }
  const violations = all.filter(v => v.severity === "error");
  const warnings = all.filter(v => v.severity === "warning");
  return {
    passed: violations.length === 0,
    violations,
    warnings,
  };
}
