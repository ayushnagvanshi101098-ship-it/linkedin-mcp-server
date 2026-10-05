// src/middleware/diagnostics.ts
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { homedir, hostname, platform, release } from "node:os";
import { randomUUID } from "node:crypto";

const REDACT_KEYS = new Set([
  "access_token", "refresh_token", "password", "client_secret",
  "li_at", "cookie", "authorization", "bearer",
]);

function sanitize(obj: unknown): unknown {
  if (obj === null || typeof obj !== "object") return obj;
  if (Array.isArray(obj)) return obj.map(sanitize);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    out[k] = REDACT_KEYS.has(k.toLowerCase()) ? "[REDACTED]" : sanitize(v);
  }
  return out;
}

function diagDir(): string {
  const home = process.env.LINKEDIN_MCP_HOME ?? join(homedir(), ".linkedin-mcp");
  return join(home, "diagnostics");
}

export interface DiagnosticInput {
  toolName: string;
  error: Error;
  inputs?: Record<string, unknown>;
  pageHtmlTail?: string; // last N chars of any HTML LinkedIn returned
}

export async function writeDiagnostics(d: DiagnosticInput): Promise<string> {
  const dir = diagDir();
  await mkdir(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const id = randomUUID().slice(0, 8);
  const path = join(dir, `${stamp}-${d.toolName}-${id}.md`);
  const safeInputs = d.inputs ? JSON.stringify(sanitize(d.inputs), null, 2) : "(none)";
  const body = [
    `# Diagnostics: ${d.toolName}`,
    ``,
    `- Time: ${new Date().toISOString()}`,
    `- Host: ${hostname()}`,
    `- OS: ${platform()} ${release()}`,
    `- Node: ${process.version}`,
    ``,
    `## Error`,
    `\`\`\``,
    `${d.error.name}: ${d.error.message}`,
    d.error.stack ?? "(no stack)",
    `\`\`\``,
    ``,
    `## Inputs`,
    `\`\`\`json`,
    safeInputs,
    `\`\`\``,
    d.pageHtmlTail ? `## Page HTML (last 1000 chars)\n\`\`\`\n${d.pageHtmlTail.slice(-1000)}\n\`\`\`\n` : "",
  ].join("\n");
  await writeFile(path, body, { encoding: "utf8", mode: 0o600 });
  return path;
}
