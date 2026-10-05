import { runLint } from "../lint/linter.js";

export function handleLint(args: { text: string }): {
  content: { type: "text"; text: string }[];
} {
  const result = runLint(args.text);

  const lines: string[] = [];
  lines.push(result.passed ? "\u2713 Lint PASSED" : "\u2717 Lint FAILED");
  lines.push("");

  if (result.violations.length) {
    lines.push(`## Errors (${result.violations.length})`);
    for (const v of result.violations) {
      lines.push(`- **${v.rule}**: ${v.fix_hint}`);
      lines.push(`  Excerpt: "${v.excerpt}"`);
    }
    lines.push("");
  }

  if (result.warnings.length) {
    lines.push(`## Warnings (${result.warnings.length})`);
    for (const w of result.warnings) {
      lines.push(`- **${w.rule}**: ${w.fix_hint}`);
      lines.push(`  Excerpt: "${w.excerpt}"`);
    }
  }

  if (!result.violations.length && !result.warnings.length) {
    lines.push("No issues found.");
  }

  return { content: [{ type: "text", text: lines.join("\n") }] };
}
