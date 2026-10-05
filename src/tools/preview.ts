const FOLD_CHARS = 210;

export function renderPreview(text: string): string {
  const chars = text.length;
  const words = text.trim().split(/\s+/).filter((w) => w.length > 0).length;
  const readMinutes = Math.max(1, Math.round(words / 200));

  const lines: string[] = [];
  lines.push("\u250C\u2500 LinkedIn feed preview \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2510");
  lines.push("");

  if (chars > FOLD_CHARS) {
    const before = text.slice(0, FOLD_CHARS);
    const after = text.slice(FOLD_CHARS);
    lines.push(before);
    lines.push("\u2500\u2500\u2500\u2500\u2500\u2500 \u2026see more \u2500\u2500\u2500\u2500\u2500\u2500");
    lines.push(after);
  } else {
    lines.push(text);
  }

  lines.push("");
  lines.push("\u2514\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2518");
  lines.push("");
  lines.push(`Chars: ${chars} / 3000`);
  lines.push(`Words: ${words}`);
  lines.push(`Read: ~${readMinutes} min`);
  if (chars > FOLD_CHARS) {
    lines.push(`Before fold: ${FOLD_CHARS} chars (mobile cut)`);
  }
  return lines.join("\n");
}

export function handlePreview(args: { text: string }): {
  content: { type: "text"; text: string }[];
} {
  return { content: [{ type: "text", text: renderPreview(args.text) }] };
}
