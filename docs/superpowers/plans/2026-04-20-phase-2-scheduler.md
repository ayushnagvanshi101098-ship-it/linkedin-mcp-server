# LinkedIn MCP v2.1 — Phase 2 (Scheduler) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `linkedin_schedule_add` actually fire. Add a standalone `scheduler-run.js` entry point driven by a launchd agent every 60 seconds, with retry/backoff, failure tracking, and installer/status/uninstaller MCP tools.

**Architecture:** launchd agent fires `node dist/scheduler-run.js` every 60s. That process opens the DB (same one the MCP stdio server uses, WAL-mode safe for short sessions), reads due schedules, runs lint (inherited from Phase 1), publishes, logs history, updates row status. Attempts tracked on the row; exponential gap between retries (5/15/60 min); 3 attempts → status `failed`.

**Tech Stack:** Node 20, better-sqlite3, launchd (macOS). No new npm deps.

**Spec:** `docs/superpowers/specs/2026-04-20-mcp-improvements-design.md` (Phase 2 section)

---

## File Structure

**Create:**
- `src/scheduler-run.ts` — entry point, compiles to `dist/scheduler-run.js`
- `src/tools/scheduler-admin.ts` — install, status, uninstall handlers
- `tests/scheduler-run.test.ts` — integration test against `:memory:` DB
- `tests/tools/scheduler-admin.test.ts` — install/status/uninstall logic (mocked FS + launchctl)

**Modify:**
- `src/storage/schedule.ts` — add `getDueSchedulesWithRetryGap`, `incrementAttempts`, `markFailed`, update `getDueSchedules` to honor new columns
- `src/tools/publishing.ts` — export a reusable `publishDraftById(id)` that both `handleDraftsPublish` and `scheduler-run.ts` call. (Scheduler must not go through the confirmation pattern — it bypasses `createPendingAction`.)
- `src/index.ts` — register `linkedin_scheduler_install`, `linkedin_scheduler_status`, `linkedin_scheduler_uninstall`, extend `linkedin_status` output
- `src/middleware/safety.ts` — add new tools to `TOOL_TIERS`
- `src/tools/status.ts` — include scheduler status in the overall status readout
- `package.json` — ensure build produces `dist/scheduler-run.js`

---

## Task 1: Publish helper extraction (refactor for reuse)

**Files:**
- Modify: `src/tools/publishing.ts`
- Test: `tests/tools/publishing.test.ts` (if missing, skip — rely on publishing-lint.test.ts still passing)

- [ ] **Step 1: Extract an internal `publishDraftPayload()` helper**

In `src/tools/publishing.ts`, find the body of `handleDraftsPublish` that builds the LinkedIn API request from a draft. Extract the "given a draft row, do the API calls and history insert" steps into:

```typescript
export async function publishDraftRow(
  draftId: string,
  opts?: { bypassLint?: boolean }
): Promise<{ success: true; linkedinPostId: string } | { success: false; error: string }> {
  const draft = getDraftById(draftId);
  if (!draft) return { success: false, error: `Draft ${draftId} not found` };

  // Lint unless bypassed
  if (!opts?.bypassLint) {
    const lintResult = runLint(draft.text);
    if (!lintResult.passed) {
      return {
        success: false,
        error: "Lint failed: " + lintResult.violations.map(v => v.rule).join(", "),
      };
    }
  }

  // Resolve auth, uploads (if any), build post body, call API, insert history, return id
  // Move the existing logic from handleDraftsPublish here.
  // ... (existing code)
}
```

Then have `handleDraftsPublish` call `publishDraftRow({ bypassLint: args.bypass_lint })` after its existing pending-action confirmation dance.

- [ ] **Step 2: Run `npm test`** — 66/66 pass.

- [ ] **Step 3: Commit**

```
git add src/tools/publishing.ts
git commit -m "refactor(publishing): extract publishDraftRow for scheduler reuse"
```

---

## Task 2: Schedule storage helpers

**Files:**
- Modify: `src/storage/schedule.ts`
- Test: `tests/storage/schedule.test.ts` (extend existing, or create)

- [ ] **Step 1: Write failing tests**

Add to `tests/storage/schedule.test.ts` (or create if missing):

```typescript
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { initDb, closeDb, getDb } from "../../src/storage/db.js";
import { createDraft } from "../../src/storage/drafts.js";
import {
  addSchedule, listSchedules, getDueSchedules,
  incrementAttempts, markScheduleFailed, markSchedulePublished,
  getDueSchedulesWithRetryGap,
} from "../../src/storage/schedule.js";

describe("schedule storage — retries", () => {
  let draftId: string;
  beforeEach(() => {
    initDb(":memory:");
    draftId = createDraft({
      text: "hi", content_type: "text", media_paths: [],
      poll_config: null, visibility: "PUBLIC", tags: [],
    });
  });
  afterEach(() => { closeDb(); });

  it("incrementAttempts increments counter and sets last_attempt_at", () => {
    const id = addSchedule(draftId, new Date().toISOString());
    incrementAttempts(id, "boom");
    const row = getDb().prepare("SELECT attempts, last_error FROM scheduled WHERE id = ?").get(id) as any;
    expect(row.attempts).toBe(1);
    expect(row.last_error).toBe("boom");
  });

  it("markScheduleFailed sets status=failed", () => {
    const id = addSchedule(draftId, new Date().toISOString());
    markScheduleFailed(id, "gave up");
    const row = getDb().prepare("SELECT status, last_error FROM scheduled WHERE id = ?").get(id) as any;
    expect(row.status).toBe("failed");
    expect(row.last_error).toBe("gave up");
  });

  it("markSchedulePublished sets status=published", () => {
    const id = addSchedule(draftId, new Date().toISOString());
    markSchedulePublished(id);
    const row = getDb().prepare("SELECT status FROM scheduled WHERE id = ?").get(id) as any;
    expect(row.status).toBe("published");
  });

  it("getDueSchedulesWithRetryGap skips rows whose last_attempt_at is within gap", () => {
    const past = new Date(Date.now() - 60000).toISOString();
    const id = addSchedule(draftId, past);
    incrementAttempts(id, "temp");
    // gap = 5 min (300000ms); last_attempt_at was just set, so should be skipped
    const due = getDueSchedulesWithRetryGap(300000);
    expect(due.find(s => s.id === id)).toBeUndefined();
  });

  it("getDueSchedulesWithRetryGap returns rows whose last_attempt_at is older than gap", () => {
    const past = new Date(Date.now() - 60000).toISOString();
    const id = addSchedule(draftId, past);
    // simulate an attempt long ago
    getDb().prepare("UPDATE scheduled SET attempts = 1, last_attempt_at = ? WHERE id = ?")
      .run(Date.now() - 10 * 60 * 1000, id);
    const due = getDueSchedulesWithRetryGap(5 * 60 * 1000);
    expect(due.find(s => s.id === id)).toBeDefined();
  });
});
```

- [ ] **Step 2: Implement**

Add to `src/storage/schedule.ts`:

```typescript
export function incrementAttempts(id: string, lastError: string): void {
  const db = getDb();
  db.prepare(`
    UPDATE scheduled
    SET attempts = attempts + 1,
        last_error = ?,
        last_attempt_at = ?
    WHERE id = ?
  `).run(lastError, Date.now(), id);
}

export function markScheduleFailed(id: string, reason: string): void {
  const db = getDb();
  db.prepare(`
    UPDATE scheduled SET status = 'failed', last_error = ? WHERE id = ?
  `).run(reason, id);
}

export function markSchedulePublished(id: string): void {
  const db = getDb();
  db.prepare(`UPDATE scheduled SET status = 'published' WHERE id = ?`).run(id);
}

export function getDueSchedulesWithRetryGap(baseGapMs: number): ScheduledPost[] {
  const db = getDb();
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  // Exponential gap: gap = baseGapMs * 2^attempts (0 attempts -> 0 gap)
  const rows = db.prepare(`
    SELECT * FROM scheduled
    WHERE status = 'pending'
      AND scheduled_for <= ?
      AND (
        last_attempt_at IS NULL
        OR (? - last_attempt_at) >= (? * (1 << attempts))
      )
    ORDER BY scheduled_for ASC
  `).all(nowIso, now, baseGapMs) as Record<string, unknown>[];
  return rows.map(rowToSchedule);
}
```

Note: `(1 << attempts)` is 2^attempts, capped by sqlite's int handling up to attempts=30 — fine for our 3-attempt limit.

- [ ] **Step 3: Run `npm test`** — all pass (66 existing + 5 new = 71).

- [ ] **Step 4: Commit**

```
git add src/storage/schedule.ts tests/storage/schedule.test.ts
git commit -m "feat(storage): schedule retry helpers (increment, fail, publish, gap-filter)"
```

---

## Task 3: Scheduler entry point

**Files:**
- Create: `src/scheduler-run.ts`
- Create: `tests/scheduler-run.test.ts`

- [ ] **Step 1: Write the test**

```typescript
// tests/scheduler-run.test.ts
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { initDb, closeDb, getDb } from "../src/storage/db.js";
import { createDraft } from "../src/storage/drafts.js";
import { addSchedule } from "../src/storage/schedule.js";
import { runSchedulerOnce } from "../src/scheduler-run.js";

describe("runSchedulerOnce", () => {
  beforeEach(() => { initDb(":memory:"); });
  afterEach(() => { closeDb(); vi.restoreAllMocks(); });

  it("marks schedule as failed when draft has bad lint and max attempts hit", async () => {
    const draftId = createDraft({
      text: "Post with \u2014 em-dash.",
      content_type: "text", media_paths: [],
      poll_config: null, visibility: "PUBLIC", tags: [],
    });
    const pastIso = new Date(Date.now() - 60000).toISOString();
    const schedId = addSchedule(draftId, pastIso);

    // Force max attempts (3) by running 3 times
    for (let i = 0; i < 3; i++) {
      // bypass retry gap by clearing last_attempt_at after each
      await runSchedulerOnce({ baseGapMs: 0, publish: async () => ({ success: false, error: "unused" }) });
      getDb().prepare("UPDATE scheduled SET last_attempt_at = NULL WHERE id = ?").run(schedId);
    }

    const row = getDb().prepare("SELECT status, attempts, last_error FROM scheduled WHERE id = ?").get(schedId) as any;
    expect(row.status).toBe("failed");
    expect(row.attempts).toBe(3);
    expect(row.last_error).toContain("Lint");
  });

  it("marks schedule as published when publish succeeds", async () => {
    const draftId = createDraft({
      text: "Clean post text.",
      content_type: "text", media_paths: [],
      poll_config: null, visibility: "PUBLIC", tags: [],
    });
    const schedId = addSchedule(draftId, new Date(Date.now() - 1000).toISOString());

    await runSchedulerOnce({
      baseGapMs: 0,
      publish: async () => ({ success: true, linkedinPostId: "urn:li:share:12345" }),
    });

    const row = getDb().prepare("SELECT status FROM scheduled WHERE id = ?").get(schedId) as any;
    expect(row.status).toBe("published");
  });

  it("skips schedules not yet due", async () => {
    const draftId = createDraft({
      text: "Clean post.", content_type: "text", media_paths: [],
      poll_config: null, visibility: "PUBLIC", tags: [],
    });
    const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const schedId = addSchedule(draftId, future);

    const calls: string[] = [];
    await runSchedulerOnce({
      baseGapMs: 0,
      publish: async (id) => { calls.push(id); return { success: true, linkedinPostId: "x" }; },
    });

    expect(calls).toHaveLength(0);
    const row = getDb().prepare("SELECT status FROM scheduled WHERE id = ?").get(schedId) as any;
    expect(row.status).toBe("pending");
  });
});
```

- [ ] **Step 2: Run `npm test -- tests/scheduler-run.test.ts`** — fails (module not found).

- [ ] **Step 3: Implement `src/scheduler-run.ts`**

```typescript
import { initDb, closeDb } from "./storage/db.js";
import {
  getDueSchedulesWithRetryGap,
  incrementAttempts,
  markScheduleFailed,
  markSchedulePublished,
} from "./storage/schedule.js";
import { publishDraftRow } from "./tools/publishing.js";

const MAX_ATTEMPTS = 3;
const DEFAULT_BASE_GAP_MS = 5 * 60 * 1000; // 5 min base

export interface SchedulerOptions {
  baseGapMs?: number;
  publish?: (draftId: string) => Promise<
    { success: true; linkedinPostId: string } | { success: false; error: string }
  >;
}

export async function runSchedulerOnce(opts: SchedulerOptions = {}): Promise<void> {
  const baseGap = opts.baseGapMs ?? DEFAULT_BASE_GAP_MS;
  const publish = opts.publish ?? ((id) => publishDraftRow(id));

  const due = getDueSchedulesWithRetryGap(baseGap);
  for (const sched of due) {
    try {
      const result = await publish(sched.draft_id);
      if (result.success) {
        markSchedulePublished(sched.id);
      } else {
        incrementAttempts(sched.id, result.error);
        const updated = (sched.attempts ?? 0) + 1;
        if (updated >= MAX_ATTEMPTS) {
          markScheduleFailed(sched.id, result.error);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      incrementAttempts(sched.id, msg);
      const updated = (sched.attempts ?? 0) + 1;
      if (updated >= MAX_ATTEMPTS) {
        markScheduleFailed(sched.id, msg);
      }
    }
  }
}

export async function main(): Promise<void> {
  initDb();
  try {
    await runSchedulerOnce();
  } finally {
    closeDb();
  }
}

// Run only when invoked directly
const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  main().catch(err => {
    console.error("[scheduler-run] fatal:", err);
    process.exit(1);
  });
}
```

Note: The `ScheduledPost` type needs `attempts?: number`. If it's missing that field, add it to `src/types/index.ts`:

```typescript
export interface ScheduledPost {
  id: string;
  draft_id: string;
  scheduled_for: string;
  status: "pending" | "published" | "cancelled" | "failed";
  created_at: number;
  attempts?: number;
  last_error?: string | null;
  last_attempt_at?: number | null;
}
```

And update `rowToSchedule` in `src/storage/schedule.ts` to populate the new fields.

- [ ] **Step 4: Run `npm test`** — all pass (71 existing + 3 new = 74).

- [ ] **Step 5: Verify build produces `dist/scheduler-run.js`**

Run: `npm run build`
Run: `ls dist/scheduler-run.js` — must exist.

- [ ] **Step 6: Commit**

```
git add src/scheduler-run.ts tests/scheduler-run.test.ts src/storage/schedule.ts src/types/index.ts
git commit -m "feat(scheduler): standalone runner with retry+gap"
```

---

## Task 4: Scheduler admin tools (install/status/uninstall)

**Files:**
- Create: `src/tools/scheduler-admin.ts`
- Create: `tests/tools/scheduler-admin.test.ts`
- Modify: `src/index.ts`, `src/middleware/safety.ts`

- [ ] **Step 1: Write the tests**

```typescript
// tests/tools/scheduler-admin.test.ts
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { buildPlistXml, getPlistPath, getSchedulerStatus } from "../../src/tools/scheduler-admin.js";

describe("buildPlistXml", () => {
  it("contains the correct Label and StartInterval", () => {
    const xml = buildPlistXml({
      nodePath: "/usr/local/bin/node",
      scriptPath: "/Users/foo/linkedin-mcp-server/dist/scheduler-run.js",
      logDir: "/Users/foo/.linkedin-mcp",
      clientId: "cid", clientSecret: "csec",
    });
    expect(xml).toContain("<string>com.ayush.linkedin-mcp</string>");
    expect(xml).toContain("<integer>60</integer>");
    expect(xml).toContain("/Users/foo/linkedin-mcp-server/dist/scheduler-run.js");
    expect(xml).toContain("cid");
    expect(xml).toContain("csec");
  });
});

describe("getPlistPath", () => {
  it("returns path under LaunchAgents", () => {
    expect(getPlistPath()).toMatch(/LaunchAgents\/com\.ayush\.linkedin-mcp\.plist$/);
  });
});

describe("getSchedulerStatus", () => {
  it("returns loaded=false when plist does not exist", () => {
    const status = getSchedulerStatus({ plistPath: "/tmp/does-not-exist.plist" });
    expect(status.loaded).toBe(false);
  });
});
```

- [ ] **Step 2: Run tests** — fail (module not found).

- [ ] **Step 3: Implement `src/tools/scheduler-admin.ts`**

```typescript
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

export function buildPlistXml(inputs: PlistInputs): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${inputs.nodePath}</string>
    <string>${inputs.scriptPath}</string>
  </array>
  <key>StartInterval</key><integer>60</integer>
  <key>StandardOutPath</key>
  <string>${inputs.logDir}/scheduler.log</string>
  <key>StandardErrorPath</key>
  <string>${inputs.logDir}/scheduler.err.log</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>LINKEDIN_CLIENT_ID</key><string>${inputs.clientId}</string>
    <key>LINKEDIN_CLIENT_SECRET</key><string>${inputs.clientSecret}</string>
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
  } catch { /* noop */ }

  let pendingCount: number | undefined;
  let failedCount: number | undefined;
  let failedRows: SchedulerStatus["failedRows"];
  try {
    const db = getDb();
    pendingCount = (db.prepare("SELECT COUNT(*) as c FROM scheduled WHERE status='pending'").get() as any).c;
    failedCount = (db.prepare("SELECT COUNT(*) as c FROM scheduled WHERE status='failed'").get() as any).c;
    failedRows = db.prepare(
      "SELECT id, draft_id, last_error FROM scheduled WHERE status='failed' ORDER BY last_attempt_at DESC LIMIT 5"
    ).all() as SchedulerStatus["failedRows"];
  } catch { /* DB not initialized */ }

  return { loaded, plistPath, logPath, errLogPath, lastRunIso, pendingCount, failedCount, failedRows };
}

export interface InstallResult { success: boolean; message: string; plistPath: string; }

export function installScheduler(): InstallResult {
  const plistPath = getPlistPath();
  const logDir = getLogDir();
  if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });

  const nodePath = (() => {
    try { return execSync("which node", { encoding: "utf-8" }).trim(); }
    catch { return "/usr/local/bin/node"; }
  })();

  const scriptPath = path.resolve(
    path.dirname(new URL(import.meta.url).pathname),
    "../scheduler-run.js"
  );

  const clientId = process.env.LINKEDIN_CLIENT_ID;
  const clientSecret = process.env.LINKEDIN_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return {
      success: false,
      message: "LINKEDIN_CLIENT_ID / LINKEDIN_CLIENT_SECRET must be set in the current environment to install the scheduler.",
      plistPath,
    };
  }

  const xml = buildPlistXml({ nodePath, scriptPath, logDir, clientId, clientSecret });
  fs.writeFileSync(plistPath, xml, { mode: 0o600 });

  // Unload if already loaded, then load
  try { execSync(`launchctl unload "${plistPath}"`, { stdio: "ignore" }); } catch { /* ignore */ }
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
  try { execSync(`launchctl unload "${plistPath}"`, { stdio: "ignore" }); } catch { /* ignore */ }
  if (fs.existsSync(plistPath)) {
    fs.unlinkSync(plistPath);
    return { success: true, message: `Scheduler uninstalled. Removed ${plistPath}.` };
  }
  return { success: true, message: "Scheduler was not installed." };
}

// MCP tool handlers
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
  const lines = [
    `Scheduler: ${s.loaded ? "installed" : "not installed"}`,
    `Plist: ${s.plistPath}`,
    `Log: ${s.logPath}`,
  ];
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
```

- [ ] **Step 4: Register in `src/index.ts`**

```typescript
import {
  handleSchedulerInstall,
  handleSchedulerStatus,
  handleSchedulerUninstall,
} from "./tools/scheduler-admin.js";

server.registerTool(
  "linkedin_scheduler_install",
  {
    title: "Install the LinkedIn scheduler agent",
    description: "Writes a launchd plist and loads it. Runs scheduler-run.js every 60 seconds to fire due scheduled posts.",
    inputSchema: {},
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  async () => handleSchedulerInstall()
);

server.registerTool(
  "linkedin_scheduler_status",
  {
    title: "Check scheduler status",
    description: "Returns whether the launchd agent is installed, last run time, pending/failed counts, and recent failures.",
    inputSchema: {},
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  async () => handleSchedulerStatus()
);

server.registerTool(
  "linkedin_scheduler_uninstall",
  {
    title: "Uninstall the LinkedIn scheduler agent",
    description: "Unloads the launchd agent and removes the plist.",
    inputSchema: {},
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  },
  async () => handleSchedulerUninstall()
);
```

- [ ] **Step 5: Add to `TOOL_TIERS` in `src/middleware/safety.ts`**

```typescript
linkedin_scheduler_install: "system",
linkedin_scheduler_status: "read_only",
linkedin_scheduler_uninstall: "system",
```

- [ ] **Step 6: Run `npm test`** — all 74 + 3 new = 77 pass.

- [ ] **Step 7: Build**

Run `npm run build` — clean.

- [ ] **Step 8: Commit**

```
git add src/tools/scheduler-admin.ts tests/tools/scheduler-admin.test.ts src/index.ts src/middleware/safety.ts
git commit -m "feat(scheduler): install/status/uninstall MCP tools"
```

---

## Task 5: Status tool integration + CHANGELOG

**Files:**
- Modify: `src/tools/status.ts`, `CHANGELOG.md`

- [ ] **Step 1: Extend `src/tools/status.ts`**

Add scheduler info to the existing status readout. Import `getSchedulerStatus` from `../tools/scheduler-admin.js` and append its summary lines to the output.

- [ ] **Step 2: Update CHANGELOG.md**

Append under the `[Unreleased]` section:

```markdown
### Added (Phase 2)
- `linkedin_scheduler_install`: writes launchd plist and loads a 60s-interval agent that publishes due scheduled posts.
- `linkedin_scheduler_status`: reports agent state, last run time, pending/failed counts, and recent failures.
- `linkedin_scheduler_uninstall`: unloads the agent and deletes the plist.
- `dist/scheduler-run.js`: standalone entry point invoked by launchd. Picks up `scheduled` rows that are due and not inside their exponential retry gap (5m / 10m / 20m after attempt 1 / 2 / 3). After 3 failed attempts, marks the schedule as `failed` with the last error.
- Scheduler publishes through the same lint pipeline as manual posts. A scheduled post that fails lint is treated as a publish failure and counted toward the 3-attempt cap.
```

- [ ] **Step 3: Final full test**

Run: `npm test`
Expected: all pass.

Run: `npm run build`
Expected: clean.

- [ ] **Step 4: Commit**

```
git add src/tools/status.ts CHANGELOG.md
git commit -m "feat(status): surface scheduler state; CHANGELOG update"
```

---

## Self-review

- **Spec coverage (Phase 2):**
  - 2.1 Entry point → Task 3 ✓
  - 2.2 launchd plist → Task 4 (buildPlistXml, installScheduler) ✓
  - 2.3 Scheduler tools → Task 4 ✓
  - 2.4 Failure handling → Task 2 (storage helpers) + Task 3 (retry loop) ✓
- **Placeholders:** Task 1 step 1 says "move the existing logic from handleDraftsPublish here" — the implementer must read the existing code and refactor. Explicit but requires file-reading. Acceptable — the code is referenced, not invented.
- **Type consistency:** `publishDraftRow` return type consistent across scheduler and its test mock. `ScheduledPost` fields extended in types/index.ts for test access.
- **Note on testing launchctl:** the install/uninstall tests don't actually run `launchctl` — only the pure XML builder and status readout are tested. Full end-to-end verification is part of Task 6 (manual smoke test post-merge).
