import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { execSync } from "node:child_process";
import { getDb } from "../storage/db.js";

const LABEL = "com.ayush.linkedin-mcp";

export function getPlistPath(): string {
  return path.join(os.homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
}

export function getLogDir(): string {
  return path.join(os.homedir(), ".linkedin-mcp");
}

export interface PlistInputs {
  nodePath: string;
  scriptPath: string;
  logDir: string;
  clientId: string;
  clientSecret: string;
}

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function buildPlistXml(inputs: PlistInputs): string {
  const e = xmlEscape;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${e(LABEL)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${e(inputs.nodePath)}</string>
    <string>${e(inputs.scriptPath)}</string>
  </array>
  <key>StartInterval</key><integer>60</integer>
  <key>StandardOutPath</key>
  <string>${e(inputs.logDir)}/scheduler.log</string>
  <key>StandardErrorPath</key>
  <string>${e(inputs.logDir)}/scheduler.err.log</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>LINKEDIN_CLIENT_ID</key><string>${e(inputs.clientId)}</string>
    <key>LINKEDIN_CLIENT_SECRET</key><string>${e(inputs.clientSecret)}</string>
  </dict>
</dict>
</plist>
`;
}

export interface SchedulerStatus {
  loaded: boolean;
  plistPath: string;
  logPath: string;
  errLogPath: string;
  lastRunIso?: string;
  pendingCount?: number;
  failedCount?: number;
  failedRows?: { id: string; draft_id: string; last_error: string | null }[];
}

export function getSchedulerStatus(opts?: { plistPath?: string }): SchedulerStatus {
  const plistPath = opts?.plistPath ?? getPlistPath();
  const logDir = getLogDir();
  const logPath = path.join(logDir, "scheduler.log");
  const errLogPath = path.join(logDir, "scheduler.err.log");
  const loaded = fs.existsSync(plistPath);

  let lastRunIso: string | undefined;
  try {
    if (fs.existsSync(logPath)) {
      lastRunIso = fs.statSync(logPath).mtime.toISOString();
    }
  } catch {
    /* noop */
  }

  let pendingCount: number | undefined;
  let failedCount: number | undefined;
  let failedRows: SchedulerStatus["failedRows"];
  try {
    const db = getDb();
    pendingCount = (db.prepare("SELECT COUNT(*) as c FROM scheduled WHERE status='pending'").get() as any).c;
    failedCount = (db.prepare("SELECT COUNT(*) as c FROM scheduled WHERE status='failed'").get() as any).c;
    failedRows = db
      .prepare(
        "SELECT id, draft_id, last_error FROM scheduled WHERE status='failed' ORDER BY last_attempt_at DESC LIMIT 5"
      )
      .all() as SchedulerStatus["failedRows"];
  } catch {
    /* DB not initialized */
  }

  return { loaded, plistPath, logPath, errLogPath, lastRunIso, pendingCount, failedCount, failedRows };
}

export interface InstallResult {
  success: boolean;
  message: string;
  plistPath: string;
}

export function installScheduler(): InstallResult {
  const plistPath = getPlistPath();
  const logDir = getLogDir();
  if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });

  const nodePath = (() => {
    try {
      return execSync("which node", { encoding: "utf-8" }).trim();
    } catch {
      return "/usr/local/bin/node";
    }
  })();

  // scheduler-run.js lives next to this compiled file at runtime.
  // This function only runs from dist/tools/scheduler-admin.js, so resolve
  // ../scheduler-run.js relative to this file's directory.
  const thisFileUrl = new URL(import.meta.url);
  const thisDir = path.dirname(thisFileUrl.pathname);
  const scriptPath = path.resolve(thisDir, "..", "scheduler-run.js");

  const clientId = process.env.LINKEDIN_CLIENT_ID;
  const clientSecret = process.env.LINKEDIN_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return {
      success: false,
      message:
        "LINKEDIN_CLIENT_ID / LINKEDIN_CLIENT_SECRET must be set in the current environment to install the scheduler.",
      plistPath,
    };
  }

  const xml = buildPlistXml({ nodePath, scriptPath, logDir, clientId, clientSecret });
  fs.writeFileSync(plistPath, xml, { mode: 0o600 });

  try {
    execSync(`launchctl unload "${plistPath}"`, { stdio: "ignore" });
  } catch {
    /* ignore */
  }
  try {
    execSync(`launchctl load "${plistPath}"`);
  } catch (err) {
    return {
      success: false,
      message: `launchctl load failed: ${err instanceof Error ? err.message : String(err)}`,
      plistPath,
    };
  }

  return {
    success: true,
    message: `Scheduler installed. Plist at ${plistPath}. Runs every 60s. Logs: ${logDir}/scheduler.log`,
    plistPath,
  };
}

export function uninstallScheduler(): { success: boolean; message: string } {
  const plistPath = getPlistPath();
  try {
    execSync(`launchctl unload "${plistPath}"`, { stdio: "ignore" });
  } catch {
    /* ignore */
  }
  if (fs.existsSync(plistPath)) {
    fs.unlinkSync(plistPath);
    return { success: true, message: `Scheduler uninstalled. Removed ${plistPath}.` };
  }
  return { success: true, message: "Scheduler was not installed." };
}

// MCP handlers
export function handleSchedulerInstall(): { content: { type: "text"; text: string }[] } {
  const r = installScheduler();
  return { content: [{ type: "text", text: r.message }] };
}

export function handleSchedulerUninstall(): { content: { type: "text"; text: string }[] } {
  const r = uninstallScheduler();
  return { content: [{ type: "text", text: r.message }] };
}

export function handleSchedulerStatus(): { content: { type: "text"; text: string }[] } {
  const s = getSchedulerStatus();
  const lines: string[] = [];
  lines.push(`Scheduler: ${s.loaded ? "installed" : "not installed"}`);
  lines.push(`Plist: ${s.plistPath}`);
  lines.push(`Log: ${s.logPath}`);
  if (s.lastRunIso) lines.push(`Last run: ${s.lastRunIso}`);
  if (s.pendingCount !== undefined) lines.push(`Pending: ${s.pendingCount}`);
  if (s.failedCount !== undefined) lines.push(`Failed: ${s.failedCount}`);
  if (s.failedRows?.length) {
    lines.push("Recent failures:");
    for (const r of s.failedRows) {
      lines.push(`  - ${r.id} (draft ${r.draft_id}): ${r.last_error}`);
    }
  }
  return { content: [{ type: "text", text: lines.join("\n") }] };
}
