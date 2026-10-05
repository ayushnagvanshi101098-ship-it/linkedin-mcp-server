import { getStoredToken, getProfile } from "../api/auth.js";
import { isDbHealthy } from "../storage/db.js";
import { getDueSchedules } from "../storage/schedule.js";
import { getSchedulerStatus } from "./scheduler-admin.js";
import type { ToolResult } from "../types/index.js";

export async function handleStatus(): Promise<ToolResult> {
  const lines: string[] = ["=== LinkedIn MCP Status ===", ""];

  // Auth status
  const token = getStoredToken();
  if (token) {
    const daysLeft = Math.round(
      (token.expires_at - Date.now()) / (1000 * 60 * 60 * 24)
    );
    try {
      const profile = await getProfile(token.access_token);
      lines.push(`Auth: Connected as ${profile.name}`);
      lines.push(`Token expires in ${daysLeft} days`);
    } catch {
      lines.push(`Auth: Token stored but may be invalid (expires in ${daysLeft} days)`);
    }
  } else {
    lines.push("Auth: Not connected");
    lines.push('Run linkedin_auth to connect your account.');
  }

  lines.push("");

  // DB health
  const dbHealthy = isDbHealthy();
  lines.push(`Database: ${dbHealthy ? "Healthy" : "Not initialized"}`);

  // Scheduled posts due
  if (dbHealthy) {
    try {
      const due = getDueSchedules();
      lines.push(`Scheduled posts due: ${due.length}`);
    } catch {
      lines.push("Scheduled posts due: unable to check");
    }
  }

  // Scheduler (launchd agent) status
  lines.push("");
  lines.push("Scheduler:");
  try {
    const s = getSchedulerStatus();
    lines.push(`  Installed: ${s.loaded ? "yes" : "no"}`);
    if (s.lastRunIso) lines.push(`  Last run: ${s.lastRunIso}`);
    if (s.pendingCount !== undefined) lines.push(`  Pending: ${s.pendingCount}`);
    if (s.failedCount !== undefined) lines.push(`  Failed: ${s.failedCount}`);
    if (s.failedRows?.length) {
      lines.push(`  Recent failures (${s.failedRows.length}):`);
      for (const r of s.failedRows) {
        lines.push(`    - ${r.id} (draft ${r.draft_id}): ${r.last_error ?? "unknown error"}`);
      }
    }
  } catch {
    lines.push("  unable to read scheduler status");
  }

  return {
    content: [{ type: "text", text: lines.join("\n") }],
  };
}
