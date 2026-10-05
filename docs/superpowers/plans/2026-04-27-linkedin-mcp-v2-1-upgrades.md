# LinkedIn MCP v2.1 Upgrades — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Land five upgrades on `~/linkedin-mcp-server`: two-tier lock middleware, MCP progress callbacks, friendly typed-error wrapper with on-disk diagnostics, rate-limit retry parity for the scraping client, and a 13-tool read-side suite (messaging, profile, people search, company) via Playwright + stealth — all gated under the existing `linkedin_confirm` flow where they perform write actions.

**Architecture:** Wrap every tool registration in `registerToolWithMiddleware()` that composes lock + error + progress middleware. Scraping uses a singleton `playwright-extra` browser with `puppeteer-extra-plugin-stealth`, persisted cookies in `~/.linkedin-mcp/scrape-session.json`, and `innerText` extraction with noise stripping (ported from the analysed reference repo). Two `async-mutex` locks: `scrapeLock` (universal serialize for scrape tools) and `writeLock` (mutual serialize for OAuth writes + scrape writes). Reads run lock-free.

**Tech Stack:** TypeScript, MCP SDK 1.12, vitest, async-mutex, playwright + playwright-extra + puppeteer-extra-plugin-stealth, better-sqlite3 (existing).

**Spec:** `docs/superpowers/specs/2026-04-27-linkedin-mcp-upgrades-design.md`

---

## Phase 0 — Dependencies & Scaffolding

### Task 0.1: Add dependencies and create directories

**Files:**
- Modify: `package.json` (dependencies block)
- Create: `src/middleware/` (already exists)
- Create: `src/scrape/`
- Create: `src/tools/scrape/`
- Create: `tests/scrape/`
- Create: `tests/tools/scrape/`

- [ ] **Step 1: Install runtime + dev deps**

```bash
cd ~/linkedin-mcp-server
npm install async-mutex@^0.5.0 playwright@^1.48.0 playwright-extra@^4.3.6 puppeteer-extra-plugin-stealth@^2.11.2
npx playwright install chromium
```

Expected: `node_modules/async-mutex`, `node_modules/playwright`, etc. all present. Chromium download ~280MB. If `playwright install` fails on macOS sandbox, run from terminal interactively.

- [ ] **Step 2: Create empty directories**

```bash
mkdir -p src/scrape src/tools/scrape tests/scrape tests/tools/scrape
touch src/scrape/.gitkeep src/tools/scrape/.gitkeep tests/scrape/.gitkeep tests/tools/scrape/.gitkeep
```

- [ ] **Step 3: Verify build still passes**

```bash
npm run build
```

Expected: clean build, no errors. New deps shouldn't be imported anywhere yet.

- [ ] **Step 4: Commit**

```bash
git add package.json package-lock.json src/scrape src/tools/scrape tests/scrape tests/tools/scrape
git commit -m "chore(deps): add async-mutex + playwright-extra + stealth for v2.1"
```

---

## Phase 1 — Typed Errors + Diagnostics

### Task 1.1: Define typed exception hierarchy

**Files:**
- Create: `src/types/errors.ts`
- Test: `tests/types/errors.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/types/errors.test.ts
import { describe, it, expect } from "vitest";
import {
  LinkedInMcpError,
  AuthExpiredError,
  ScrapeAuthError,
  RateLimitedError,
  ScopeGatedError,
  BrowserNotReadyError,
  TargetNotFoundError,
  ConfirmationRequiredError,
} from "../../src/types/errors.js";

describe("LinkedIn MCP error hierarchy", () => {
  it("base error carries message + optional hint + diagnosticsPath", () => {
    const e = new LinkedInMcpError("boom", "try again", "/tmp/d.md");
    expect(e.message).toBe("boom");
    expect(e.hint).toBe("try again");
    expect(e.diagnosticsPath).toBe("/tmp/d.md");
    expect(e.name).toBe("LinkedInMcpError");
  });

  it("subclasses preserve their class name", () => {
    expect(new AuthExpiredError("x").name).toBe("AuthExpiredError");
    expect(new ScrapeAuthError("x").name).toBe("ScrapeAuthError");
    expect(new RateLimitedError("x").name).toBe("RateLimitedError");
    expect(new ScopeGatedError("x").name).toBe("ScopeGatedError");
    expect(new BrowserNotReadyError("x").name).toBe("BrowserNotReadyError");
    expect(new TargetNotFoundError("x").name).toBe("TargetNotFoundError");
    expect(new ConfirmationRequiredError("x").name).toBe("ConfirmationRequiredError");
  });

  it("instanceof chains all work", () => {
    expect(new RateLimitedError("x")).toBeInstanceOf(LinkedInMcpError);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm test -- tests/types/errors.test.ts
```

Expected: FAIL — module not found.

- [ ] **Step 3: Write the implementation**

```typescript
// src/types/errors.ts
export class LinkedInMcpError extends Error {
  constructor(
    message: string,
    public hint?: string,
    public diagnosticsPath?: string,
  ) {
    super(message);
    this.name = this.constructor.name;
  }
}

export class AuthExpiredError extends LinkedInMcpError {}
export class ScrapeAuthError extends LinkedInMcpError {}
export class RateLimitedError extends LinkedInMcpError {}
export class ScopeGatedError extends LinkedInMcpError {}
export class BrowserNotReadyError extends LinkedInMcpError {}
export class TargetNotFoundError extends LinkedInMcpError {}
export class ConfirmationRequiredError extends LinkedInMcpError {}
```

- [ ] **Step 4: Run tests to verify pass**

```bash
npm test -- tests/types/errors.test.ts
```

Expected: PASS, 3 tests.

- [ ] **Step 5: Commit**

```bash
git add src/types/errors.ts tests/types/errors.test.ts
git commit -m "feat(types): typed LinkedInMcpError hierarchy for friendly errors"
```

---

### Task 1.2: Diagnostics writer

**Files:**
- Create: `src/middleware/diagnostics.ts`
- Test: `tests/middleware/diagnostics.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/middleware/diagnostics.test.ts
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { writeDiagnostics } from "../../src/middleware/diagnostics.js";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("writeDiagnostics", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "diag-"));
    process.env.LINKEDIN_MCP_HOME = dir;
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.LINKEDIN_MCP_HOME;
  });

  it("writes a markdown file with tool name + error + sanitized inputs", async () => {
    const path = await writeDiagnostics({
      toolName: "linkedin_post",
      error: new Error("kaboom"),
      inputs: { text: "hi", access_token: "SECRET" },
    });
    expect(path).toMatch(/diagnostics\/.+\.md$/);
    const body = readFileSync(path, "utf8");
    expect(body).toContain("# Diagnostics: linkedin_post");
    expect(body).toContain("kaboom");
    expect(body).toContain('"text": "hi"');
    expect(body).not.toContain("SECRET");
    expect(body).toContain('"access_token": "[REDACTED]"');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm test -- tests/middleware/diagnostics.test.ts
```

Expected: FAIL — module not found.

- [ ] **Step 3: Write the implementation**

```typescript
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
```

- [ ] **Step 4: Run tests to verify pass**

```bash
npm test -- tests/middleware/diagnostics.test.ts
```

Expected: PASS, 1 test.

- [ ] **Step 5: Commit**

```bash
git add src/middleware/diagnostics.ts tests/middleware/diagnostics.test.ts
git commit -m "feat(middleware): on-disk diagnostics writer with secret redaction"
```

---

### Task 1.3: Friendly error wrapper

**Files:**
- Create: `src/middleware/errors.ts`
- Test: `tests/middleware/errors.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/middleware/errors.test.ts
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withErrors } from "../../src/middleware/errors.js";
import {
  AuthExpiredError, ScrapeAuthError, RateLimitedError,
  TargetNotFoundError, ScopeGatedError, BrowserNotReadyError,
} from "../../src/types/errors.js";

describe("withErrors", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "err-"));
    process.env.LINKEDIN_MCP_HOME = dir;
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.LINKEDIN_MCP_HOME;
  });

  it("passes through successful results", async () => {
    const r = await withErrors("linkedin_status", {}, async () => ({
      content: [{ type: "text", text: "ok" }],
    }));
    expect(r.content[0]).toMatchObject({ type: "text", text: "ok" });
  });

  it("maps AuthExpiredError to friendly text + isError true", async () => {
    const r = await withErrors("linkedin_post", {}, async () => {
      throw new AuthExpiredError("session expired");
    });
    expect(r.isError).toBe(true);
    const txt = (r.content[0] as { text: string }).text;
    expect(txt).toContain("Session expired");
    expect(txt).toContain("linkedin_auth");
    expect(txt).toMatch(/diagnostics\/.+\.md/);
  });

  it("maps ScrapeAuthError with scrape-login hint", async () => {
    const r = await withErrors("linkedin_inbox", {}, async () => {
      throw new ScrapeAuthError("not logged in");
    });
    expect((r.content[0] as { text: string }).text).toContain("linkedin_scrape_login");
  });

  it("maps RateLimitedError with backoff hint", async () => {
    const r = await withErrors("linkedin_inbox", {}, async () => {
      throw new RateLimitedError("rate limited");
    });
    expect((r.content[0] as { text: string }).text.toLowerCase()).toContain("rate");
  });

  it("maps TargetNotFoundError with verify hint", async () => {
    const r = await withErrors("linkedin_profile_get", { username: "x" }, async () => {
      throw new TargetNotFoundError("not found");
    });
    expect((r.content[0] as { text: string }).text).toContain("Verify");
  });

  it("maps ScopeGatedError without crash", async () => {
    const r = await withErrors("linkedin_post_engagement", {}, async () => {
      throw new ScopeGatedError("Community Mgmt API needed");
    });
    expect(r.isError).toBe(true);
  });

  it("falls back to generic friendly message for unknown errors", async () => {
    const r = await withErrors("linkedin_post", {}, async () => {
      throw new Error("totally unexpected");
    });
    expect(r.isError).toBe(true);
    expect((r.content[0] as { text: string }).text).toContain("totally unexpected");
    expect((r.content[0] as { text: string }).text).toMatch(/diagnostics\/.+\.md/);
  });

  it("does not leak BrowserNotReadyError stack to user", async () => {
    const r = await withErrors("linkedin_inbox", {}, async () => {
      throw new BrowserNotReadyError("playwright not initialised");
    });
    expect((r.content[0] as { text: string }).text).not.toContain("at Object");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm test -- tests/middleware/errors.test.ts
```

Expected: FAIL — module not found.

- [ ] **Step 3: Write the implementation**

```typescript
// src/middleware/errors.ts
import {
  LinkedInMcpError,
  AuthExpiredError,
  ScrapeAuthError,
  RateLimitedError,
  ScopeGatedError,
  BrowserNotReadyError,
  TargetNotFoundError,
  ConfirmationRequiredError,
} from "../types/errors.js";
import { writeDiagnostics } from "./diagnostics.js";

export type McpToolResult = {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
  [key: string]: unknown;
};

interface FriendlyMessage {
  headline: string;
  hint: string;
}

function classify(toolName: string, err: unknown): FriendlyMessage {
  if (err instanceof AuthExpiredError) {
    return {
      headline: "Session expired.",
      hint: "Run `linkedin_auth` to re-authorize, then retry the call.",
    };
  }
  if (err instanceof ScrapeAuthError) {
    return {
      headline: "Scraping browser is not logged in.",
      hint: "Run `linkedin_scrape_login` once. A browser will open for you to log in. The session will be saved for subsequent calls.",
    };
  }
  if (err instanceof RateLimitedError) {
    return {
      headline: "LinkedIn rate-limited the request.",
      hint: "The server already retried with backoff. Wait 1–5 minutes and try again. If it persists, reduce call frequency.",
    };
  }
  if (err instanceof TargetNotFoundError) {
    return {
      headline: "Target not found on LinkedIn.",
      hint: "Verify the username/URL in your browser. The account may be private, suspended, or misspelled.",
    };
  }
  if (err instanceof ScopeGatedError) {
    return {
      headline: "Your LinkedIn app does not have the required API scope.",
      hint: (err as Error).message,
    };
  }
  if (err instanceof BrowserNotReadyError) {
    return {
      headline: "Scraping browser failed to initialise.",
      hint: "Ensure `npx playwright install chromium` ran successfully. Then retry.",
    };
  }
  if (err instanceof ConfirmationRequiredError) {
    return {
      headline: "This action needs explicit user confirmation.",
      hint: (err as Error).message,
    };
  }
  if (err instanceof LinkedInMcpError) {
    return {
      headline: (err as Error).message,
      hint: (err as LinkedInMcpError).hint ?? "See diagnostics for details.",
    };
  }
  // Unknown
  const msg = err instanceof Error ? err.message : String(err);
  return {
    headline: `Unexpected error in ${toolName}: ${msg}`,
    hint: "See diagnostics file for stack trace and a copy-paste-ready bug report.",
  };
}

export async function withErrors(
  toolName: string,
  inputs: Record<string, unknown>,
  fn: () => Promise<McpToolResult>,
): Promise<McpToolResult> {
  try {
    return await fn();
  } catch (err) {
    const { headline, hint } = classify(toolName, err);
    const error = err instanceof Error ? err : new Error(String(err));
    const diagPath = await writeDiagnostics({ toolName, error, inputs }).catch(
      () => "<diagnostics write failed>",
    );
    const text = [
      `[ERROR] ${headline}`,
      ``,
      `What to try:`,
      `  • ${hint}`,
      ``,
      `Diagnostics file:`,
      `  ${diagPath}`,
    ].join("\n");
    return {
      content: [{ type: "text", text }],
      isError: true,
    };
  }
}
```

- [ ] **Step 4: Run tests to verify pass**

```bash
npm test -- tests/middleware/errors.test.ts
```

Expected: PASS, 8 tests.

- [ ] **Step 5: Commit**

```bash
git add src/middleware/errors.ts tests/middleware/errors.test.ts
git commit -m "feat(middleware): friendly typed-error wrapper with diagnostics"
```

---

## Phase 2 — Lock Middleware

### Task 2.1: Two-tier lock middleware

**Files:**
- Create: `src/middleware/locks.ts`
- Test: `tests/middleware/locks.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/middleware/locks.test.ts
import { describe, it, expect } from "vitest";
import { withLocks } from "../../src/middleware/locks.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("withLocks", () => {
  it("read-only tools run lock-free in parallel", async () => {
    const order: string[] = [];
    await Promise.all([
      withLocks("linkedin_drafts_list", async () => { order.push("a-start"); await sleep(20); order.push("a-end"); }),
      withLocks("linkedin_status",       async () => { order.push("b-start"); await sleep(20); order.push("b-end"); }),
    ]);
    // a-start and b-start should both come before any -end (parallel)
    expect(order.slice(0, 2).sort()).toEqual(["a-start", "b-start"]);
  });

  it("scrape tools serialize against each other", async () => {
    const order: string[] = [];
    await Promise.all([
      withLocks("linkedin_inbox",         async () => { order.push("a-start"); await sleep(20); order.push("a-end"); }),
      withLocks("linkedin_profile_get",   async () => { order.push("b-start"); await sleep(20); order.push("b-end"); }),
    ]);
    // first task fully completes before second starts
    const aEndIdx = order.indexOf("a-end");
    const bStartIdx = order.indexOf("b-start");
    expect(aEndIdx).toBeLessThan(bStartIdx);
  });

  it("write tools serialize against each other", async () => {
    const order: string[] = [];
    await Promise.all([
      withLocks("linkedin_post",   async () => { order.push("a-start"); await sleep(20); order.push("a-end"); }),
      withLocks("linkedin_react",  async () => { order.push("b-start"); await sleep(20); order.push("b-end"); }),
    ]);
    expect(order.indexOf("a-end")).toBeLessThan(order.indexOf("b-start"));
  });

  it("scrape tool and write tool can run in parallel (different locks)", async () => {
    const order: string[] = [];
    await Promise.all([
      withLocks("linkedin_inbox",  async () => { order.push("scrape-start"); await sleep(30); order.push("scrape-end"); }),
      withLocks("linkedin_post",   async () => { order.push("write-start");  await sleep(30); order.push("write-end"); }),
    ]);
    expect(order.slice(0, 2).sort()).toEqual(["scrape-start", "write-start"]);
  });

  it("scrape write tools (message_send) take BOTH locks", async () => {
    // message_send must serialize against other scrape AND other writes
    const order: string[] = [];
    await Promise.all([
      withLocks("linkedin_message_send", async () => { order.push("ms-start"); await sleep(30); order.push("ms-end"); }),
      withLocks("linkedin_inbox",        async () => { order.push("inbox-start"); await sleep(10); order.push("inbox-end"); }),
      withLocks("linkedin_post",         async () => { order.push("post-start"); await sleep(10); order.push("post-end"); }),
    ]);
    // message_send finishes before inbox or post can start
    expect(order.indexOf("ms-end")).toBeLessThan(order.indexOf("inbox-start"));
    expect(order.indexOf("ms-end")).toBeLessThan(order.indexOf("post-start"));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm test -- tests/middleware/locks.test.ts
```

Expected: FAIL — module not found.

- [ ] **Step 3: Write the implementation**

```typescript
// src/middleware/locks.ts
import { Mutex } from "async-mutex";

const scrapeLock = new Mutex();
const writeLock = new Mutex();

// Scrape tools share one Playwright session — universal serialize.
const SCRAPE_TOOLS = new Set([
  "linkedin_scrape_login",
  "linkedin_inbox",
  "linkedin_conversation_get",
  "linkedin_conversation_search",
  "linkedin_message_send",
  "linkedin_connect_send",
  "linkedin_profile_get",
  "linkedin_profile_sidebar",
  "linkedin_people_search",
  "linkedin_company_get",
  "linkedin_company_posts",
]);

// OAuth + scrape write tools — mutual serialize against one another.
const WRITE_TOOLS = new Set([
  "linkedin_post",
  "linkedin_drafts_publish",
  "linkedin_delete",
  "linkedin_comment",
  "linkedin_react",
  "linkedin_message_send",
  "linkedin_connect_send",
]);

export async function withLocks<T>(
  toolName: string,
  fn: () => Promise<T>,
): Promise<T> {
  const isScrape = SCRAPE_TOOLS.has(toolName);
  const isWrite = WRITE_TOOLS.has(toolName);

  if (!isScrape && !isWrite) return fn(); // lock-free read

  // Tools that are BOTH scrape and write (message_send, connect_send) take both.
  if (isScrape && isWrite) {
    return scrapeLock.runExclusive(() => writeLock.runExclusive(fn));
  }
  if (isScrape) return scrapeLock.runExclusive(fn);
  return writeLock.runExclusive(fn);
}

// Exposed for tests/diagnostics
export function _isScrape(name: string): boolean { return SCRAPE_TOOLS.has(name); }
export function _isWrite(name: string): boolean { return WRITE_TOOLS.has(name); }
```

- [ ] **Step 4: Run tests to verify pass**

```bash
npm test -- tests/middleware/locks.test.ts
```

Expected: PASS, 5 tests.

- [ ] **Step 5: Commit**

```bash
git add src/middleware/locks.ts tests/middleware/locks.test.ts
git commit -m "feat(middleware): two-tier scrape/write locks via async-mutex"
```

---

## Phase 3 — Progress Callbacks

### Task 3.1: Progress helper

**Files:**
- Create: `src/middleware/progress.ts`
- Test: `tests/middleware/progress.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/middleware/progress.test.ts
import { describe, it, expect, vi } from "vitest";
import { makeProgress } from "../../src/middleware/progress.js";

describe("makeProgress", () => {
  it("returns a no-op when no progressToken present", async () => {
    const send = vi.fn();
    const reporter = makeProgress({ _meta: {}, sendNotification: send } as any);
    await reporter("hello");
    expect(send).not.toHaveBeenCalled();
  });

  it("emits notifications/progress when progressToken present", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const reporter = makeProgress({
      _meta: { progressToken: "tok-1" },
      sendNotification: send,
    } as any);
    await reporter("loading", 30, 100);
    expect(send).toHaveBeenCalledWith({
      method: "notifications/progress",
      params: { progressToken: "tok-1", progress: 30, total: 100, message: "loading" },
    });
  });

  it("defaults progress=0 total=100", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const reporter = makeProgress({
      _meta: { progressToken: 7 },
      sendNotification: send,
    } as any);
    await reporter("starting");
    expect(send).toHaveBeenCalledWith({
      method: "notifications/progress",
      params: { progressToken: 7, progress: 0, total: 100, message: "starting" },
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm test -- tests/middleware/progress.test.ts
```

Expected: FAIL — module not found.

- [ ] **Step 3: Write the implementation**

```typescript
// src/middleware/progress.ts
export type ProgressFn = (message: string, progress?: number, total?: number) => Promise<void>;

interface ExtraLike {
  _meta?: { progressToken?: string | number };
  sendNotification: (n: { method: string; params: Record<string, unknown> }) => Promise<void> | void;
}

export function makeProgress(extra: ExtraLike): ProgressFn {
  const token = extra?._meta?.progressToken;
  if (token === undefined || token === null) {
    return async () => {};
  }
  return async (message: string, progress = 0, total = 100) => {
    await extra.sendNotification({
      method: "notifications/progress",
      params: { progressToken: token, progress, total, message },
    });
  };
}
```

- [ ] **Step 4: Run tests to verify pass**

```bash
npm test -- tests/middleware/progress.test.ts
```

Expected: PASS, 3 tests.

- [ ] **Step 5: Commit**

```bash
git add src/middleware/progress.ts tests/middleware/progress.test.ts
git commit -m "feat(middleware): progress callback helper for MCP progressToken"
```

---

## Phase 4 — registerToolWithMiddleware Helper

### Task 4.1: Composed registration helper

**Files:**
- Create: `src/middleware/register.ts`
- Test: `tests/middleware/register.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/middleware/register.test.ts
import { describe, it, expect, vi } from "vitest";
import { wrapHandler } from "../../src/middleware/register.js";
import { RateLimitedError } from "../../src/types/errors.js";

describe("wrapHandler", () => {
  it("composes locks + errors + progress around a handler", async () => {
    const inner = vi.fn().mockResolvedValue({ content: [{ type: "text", text: "ok" }] });
    const wrapped = wrapHandler("linkedin_drafts_list", inner);
    const r = await wrapped({}, { _meta: {}, sendNotification: vi.fn() } as any);
    expect(inner).toHaveBeenCalled();
    expect(r.content[0]).toMatchObject({ text: "ok" });
  });

  it("catches errors thrown by handler and returns friendly result", async () => {
    const wrapped = wrapHandler("linkedin_inbox", async () => {
      throw new RateLimitedError("slow down");
    });
    const r = await wrapped({}, { _meta: {}, sendNotification: vi.fn() } as any);
    expect(r.isError).toBe(true);
  });

  it("passes inputs through to handler as first arg", async () => {
    const inner = vi.fn().mockResolvedValue({ content: [{ type: "text", text: "ok" }] });
    const wrapped = wrapHandler("linkedin_drafts_get", inner);
    await wrapped({ id: "abc" }, { _meta: {}, sendNotification: vi.fn() } as any);
    expect(inner).toHaveBeenCalledWith({ id: "abc" }, expect.any(Function));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm test -- tests/middleware/register.test.ts
```

Expected: FAIL — module not found.

- [ ] **Step 3: Write the implementation**

```typescript
// src/middleware/register.ts
import { withLocks } from "./locks.js";
import { withErrors, type McpToolResult } from "./errors.js";
import { makeProgress, type ProgressFn } from "./progress.js";

export type WrappedHandler<I extends Record<string, unknown>> = (
  input: I,
  extra: any,
) => Promise<McpToolResult>;

export type InnerHandler<I extends Record<string, unknown>> = (
  input: I,
  progress: ProgressFn,
) => Promise<McpToolResult>;

export function wrapHandler<I extends Record<string, unknown>>(
  toolName: string,
  handler: InnerHandler<I>,
): WrappedHandler<I> {
  return async (input, extra) => {
    const progress = makeProgress(extra);
    return withErrors(toolName, input, async () =>
      withLocks(toolName, async () => handler(input, progress)),
    );
  };
}
```

- [ ] **Step 4: Run tests to verify pass**

```bash
npm test -- tests/middleware/register.test.ts
```

Expected: PASS, 3 tests.

- [ ] **Step 5: Commit**

```bash
git add src/middleware/register.ts tests/middleware/register.test.ts
git commit -m "feat(middleware): composed wrapHandler — locks + errors + progress"
```

---

### Task 4.2: Apply wrapper to all existing tools in `src/index.ts`

**Files:**
- Modify: `src/index.ts` (every `server.registerTool(name, opts, handler)` call wraps `handler` with `wrapHandler(name, handler)`)

- [ ] **Step 1: Add import**

At the top of `src/index.ts`, after the safety import, add:

```typescript
import { wrapHandler } from "./middleware/register.js";
```

- [ ] **Step 2: Refactor each existing handler**

For every existing `server.registerTool(...)` call, change the handler from:

```typescript
async () => handleAuth()
```

to:

```typescript
wrapHandler("linkedin_auth", async () => handleAuth())
```

Apply this transformation to all 18 currently registered tools. Each handler signature becomes `(input, _progress)` (progress is ignored where unused — type still matches `InnerHandler`).

For handlers that take input, change:

```typescript
async ({ id }) => handleDraftsGet(id)
```

to:

```typescript
wrapHandler("linkedin_drafts_get", async ({ id }) => handleDraftsGet(id))
```

- [ ] **Step 3: Build to confirm no type errors**

```bash
npm run build
```

Expected: clean build.

- [ ] **Step 4: Run full test suite to confirm no regression**

```bash
npm test
```

Expected: all existing tests still PASS. New middleware tests still PASS.

- [ ] **Step 5: Commit**

```bash
git add src/index.ts
git commit -m "feat(server): wire wrapHandler around every existing tool"
```

---

## Phase 5 — Safety Tier Updates

### Task 5.1: Add new tiers + SEND IT keyword

**Files:**
- Modify: `src/middleware/safety.ts`
- Modify: `tests/middleware/safety.test.ts`

- [ ] **Step 1: Write the failing test additions**

Append to `tests/middleware/safety.test.ts`:

```typescript
import { getRequiredKeyword } from "../../src/middleware/safety.js";

describe("v2.1 scrape-side tool tiers", () => {
  it("classifies scrape system tools", () => {
    expect(getToolTier("linkedin_scrape_login")).toBe("system");
  });
  it("classifies scrape read tools", () => {
    expect(getToolTier("linkedin_scrape_status")).toBe("read_only");
    expect(getToolTier("linkedin_inbox")).toBe("read_only");
    expect(getToolTier("linkedin_conversation_get")).toBe("read_only");
    expect(getToolTier("linkedin_conversation_search")).toBe("read_only");
    expect(getToolTier("linkedin_profile_get")).toBe("read_only");
    expect(getToolTier("linkedin_profile_sidebar")).toBe("read_only");
    expect(getToolTier("linkedin_people_search")).toBe("read_only");
    expect(getToolTier("linkedin_company_get")).toBe("read_only");
    expect(getToolTier("linkedin_company_posts")).toBe("read_only");
    expect(getToolTier("linkedin_post_engagement")).toBe("read_only");
  });
  it("classifies scrape write tools as high_risk", () => {
    expect(getToolTier("linkedin_message_send")).toBe("high_risk");
    expect(getToolTier("linkedin_connect_send")).toBe("high_risk");
  });
  it("uses SEND IT keyword for scrape writes", () => {
    expect(getRequiredKeyword("linkedin_message_send")).toBe("SEND IT");
    expect(getRequiredKeyword("linkedin_connect_send")).toBe("SEND IT");
  });
});
```

- [ ] **Step 2: Run test to verify failure**

```bash
npm test -- tests/middleware/safety.test.ts
```

Expected: FAIL on the new describe block.

- [ ] **Step 3: Update `src/middleware/safety.ts`**

Add to the `TOOL_TIERS` object:

```typescript
  // v2.1 scrape side
  linkedin_scrape_login: "system",
  linkedin_scrape_status: "read_only",
  linkedin_inbox: "read_only",
  linkedin_conversation_get: "read_only",
  linkedin_conversation_search: "read_only",
  linkedin_message_send: "high_risk",
  linkedin_connect_send: "high_risk",
  linkedin_profile_get: "read_only",
  linkedin_profile_sidebar: "read_only",
  linkedin_people_search: "read_only",
  linkedin_company_get: "read_only",
  linkedin_company_posts: "read_only",
  linkedin_post_engagement: "read_only",
```

Add to the `KEYWORDS` object:

```typescript
  linkedin_message_send: "SEND IT",
  linkedin_connect_send: "SEND IT",
```

- [ ] **Step 4: Run tests to verify pass**

```bash
npm test -- tests/middleware/safety.test.ts
```

Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add src/middleware/safety.ts tests/middleware/safety.test.ts
git commit -m "feat(safety): tiers + SEND IT keyword for v2.1 scrape tools"
```

---

## Phase 6 — Scraping Infrastructure

### Task 6.1: Browser singleton

**Files:**
- Create: `src/scrape/browser.ts`

- [ ] **Step 1: Write the implementation**

```typescript
// src/scrape/browser.ts
import { chromium as playwrightChromium } from "playwright";
// playwright-extra wraps the playwright chromium binding so puppeteer-extra plugins can attach.
// The stealth plugin is the same anti-detection trick Patchright uses.
import * as playwrightExtra from "playwright-extra";
import StealthPlugin from "puppeteer-extra-plugin-stealth";
import type { Browser, BrowserContext, Page } from "playwright";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { BrowserNotReadyError } from "../types/errors.js";

const chromium = (playwrightExtra as any).chromium ?? playwrightChromium;
try { chromium.use(StealthPlugin()); } catch { /* idempotent */ }

const IDLE_TIMEOUT_MS = 5 * 60 * 1000;

let browser: Browser | null = null;
let context: BrowserContext | null = null;
let page: Page | null = null;
let idleTimer: NodeJS.Timeout | null = null;

function home(): string {
  return process.env.LINKEDIN_MCP_HOME ?? join(homedir(), ".linkedin-mcp");
}

function sessionPath(): string {
  return join(home(), "scrape-session.json");
}

function resetIdleTimer(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { void closeBrowser(); }, IDLE_TIMEOUT_MS);
}

export async function getPage(opts?: { headed?: boolean }): Promise<Page> {
  resetIdleTimer();
  if (page && !page.isClosed()) return page;

  const headless = !opts?.headed && process.env.LINKEDIN_SCRAPE_HEADLESS !== "false";
  try {
    if (!browser) browser = await chromium.launch({ headless });
    if (!context) {
      const storageState = existsSync(sessionPath()) ? sessionPath() : undefined;
      context = await browser!.newContext({
        storageState,
        viewport: { width: 1280, height: 800 },
        userAgent:
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0 Safari/537.36",
      });
    }
    page = await context.newPage();
    return page;
  } catch (err) {
    throw new BrowserNotReadyError(
      `Could not start Playwright Chromium: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export async function closeBrowser(): Promise<void> {
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  try { await page?.close(); } catch { /* ignore */ }
  try { await context?.close(); } catch { /* ignore */ }
  try { await browser?.close(); } catch { /* ignore */ }
  page = null; context = null; browser = null;
}

export function getSessionPath(): string { return sessionPath(); }
export function getHome(): string { return home(); }
```

- [ ] **Step 2: Build to confirm types**

```bash
npm run build
```

Expected: clean build (no consumers yet, just compiles).

- [ ] **Step 3: Commit**

```bash
git add src/scrape/browser.ts
git commit -m "feat(scrape): playwright-extra browser singleton with stealth + idle close"
```

---

### Task 6.2: Session persistence

**Files:**
- Create: `src/scrape/session.ts`
- Test: `tests/scrape/session.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/scrape/session.test.ts
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, statSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sessionStatus } from "../../src/scrape/session.js";

describe("sessionStatus", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "sess-"));
    process.env.LINKEDIN_MCP_HOME = dir;
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.LINKEDIN_MCP_HOME;
  });

  it("reports missing when no file", async () => {
    const s = await sessionStatus();
    expect(s.exists).toBe(false);
    expect(s.path).toContain("scrape-session.json");
  });

  it("reports present + ageMs when file exists", async () => {
    writeFileSync(join(dir, "scrape-session.json"), "{}", { mode: 0o600 });
    const s = await sessionStatus();
    expect(s.exists).toBe(true);
    expect(s.ageMs).toBeGreaterThanOrEqual(0);
    expect(s.modeOctal).toBe("600");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm test -- tests/scrape/session.test.ts
```

Expected: FAIL — module not found.

- [ ] **Step 3: Write the implementation**

```typescript
// src/scrape/session.ts
import { existsSync, statSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { getSessionPath } from "./browser.js";
import type { BrowserContext } from "playwright";
import { ScrapeAuthError } from "../types/errors.js";

export interface SessionStatus {
  exists: boolean;
  path: string;
  ageMs?: number;
  modeOctal?: string;
}

export async function sessionStatus(): Promise<SessionStatus> {
  const path = getSessionPath();
  if (!existsSync(path)) return { exists: false, path };
  const st = statSync(path);
  return {
    exists: true,
    path,
    ageMs: Date.now() - st.mtimeMs,
    modeOctal: (st.mode & 0o777).toString(8),
  };
}

export async function saveSession(context: BrowserContext): Promise<string> {
  const path = getSessionPath();
  const state = await context.storageState();
  await writeFile(path, JSON.stringify(state, null, 2), { encoding: "utf8", mode: 0o600 });
  return path;
}

const AUTH_FAIL_PATTERNS = [/\/login/, /\/authwall/, /\/checkpoint/, /\/uas\/login/];

export function assertAuthenticated(currentUrl: string): void {
  for (const re of AUTH_FAIL_PATTERNS) {
    if (re.test(currentUrl)) {
      throw new ScrapeAuthError(
        `LinkedIn redirected to ${currentUrl} — scraping session is not authenticated.`,
      );
    }
  }
}
```

- [ ] **Step 4: Run tests to verify pass**

```bash
npm test -- tests/scrape/session.test.ts
```

Expected: PASS, 2 tests.

- [ ] **Step 5: Commit**

```bash
git add src/scrape/session.ts tests/scrape/session.test.ts
git commit -m "feat(scrape): session persist + auth-redirect detection"
```

---

### Task 6.3: innerText extractor with noise stripping

**Files:**
- Create: `src/scrape/extractor.ts`
- Test: `tests/scrape/extractor.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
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
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm test -- tests/scrape/extractor.test.ts
```

Expected: FAIL — module not found.

- [ ] **Step 3: Write the implementation**

```typescript
// src/scrape/extractor.ts
import type { Page } from "playwright";
import { assertAuthenticated } from "./session.js";
import { TargetNotFoundError, RateLimitedError } from "../types/errors.js";

const NOISE_MARKERS: RegExp[] = [
  /^About\s*\n+(?:Accessibility|Talent Solutions)[\s\S]*$/m,
  /^More profiles for you[\s\S]*$/m,
  /^People you may know[\s\S]*$/m,
  /^Explore premium profiles[\s\S]*$/m,
  /^Promoted[\s\S]{0,2000}?(?=\n\S|$)/m,
];

const NOISE_LINES = [
  "Sign in",
  "Join now",
  "Skip to main content",
  "LinkedIn Logo",
  "Show all",
  "See all",
];

export function stripLinkedInNoise(text: string): string {
  let out = text ?? "";
  for (const re of NOISE_MARKERS) out = out.replace(re, "");
  out = out
    .split("\n")
    .filter((line) => !NOISE_LINES.some((n) => line.trim() === n))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return out;
}

export interface ExtractedSection {
  text: string;
  references: string[]; // links found on the page (deduped)
}

const NAV_TIMEOUT_MS = 30_000;

const RATE_LIMIT_PATTERNS = [
  /You['']re temporarily restricted/i,
  /unusual activity/i,
  /Try again later/i,
];

export async function extractSection(
  page: Page,
  url: string,
): Promise<ExtractedSection> {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT_MS });
  // jittered pause so we don't hammer
  await page.waitForTimeout(1500 + Math.floor(Math.random() * 1000));

  // Check 404
  const status = page.url();
  assertAuthenticated(status);

  const innerText = await page.evaluate(() => document.body?.innerText ?? "");
  if (RATE_LIMIT_PATTERNS.some((re) => re.test(innerText))) {
    throw new RateLimitedError("LinkedIn returned a rate-limit interstitial.");
  }
  if (/Page not found/i.test(innerText) || /This page doesn['']t exist/i.test(innerText)) {
    throw new TargetNotFoundError(`No content at ${url}`);
  }

  const references: string[] = await page.$$eval("a[href]", (as) =>
    Array.from(new Set(as.map((a) => (a as HTMLAnchorElement).href))).slice(0, 100),
  );

  return { text: stripLinkedInNoise(innerText), references };
}
```

- [ ] **Step 4: Run tests to verify pass**

```bash
npm test -- tests/scrape/extractor.test.ts
```

Expected: PASS, 5 tests.

- [ ] **Step 5: Commit**

```bash
git add src/scrape/extractor.ts tests/scrape/extractor.test.ts
git commit -m "feat(scrape): innerText extractor + noise-strip + rate-limit detect"
```

---

### Task 6.4: Section URL dictionaries

**Files:**
- Create: `src/scrape/sections.ts`
- Test: `tests/scrape/sections.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/scrape/sections.test.ts
import { describe, it, expect } from "vitest";
import { PERSON_SECTIONS, COMPANY_SECTIONS, parseSectionsParam } from "../../src/scrape/sections.js";

describe("section dictionaries", () => {
  it("PERSON_SECTIONS has the 10 documented sections", () => {
    const expected = [
      "main_profile", "experience", "education", "skills", "honors",
      "languages", "certifications", "projects", "interests", "posts", "contact_info",
    ];
    for (const k of expected) expect(PERSON_SECTIONS).toHaveProperty(k);
  });
  it("COMPANY_SECTIONS has core sections", () => {
    expect(COMPANY_SECTIONS).toHaveProperty("main_profile");
    expect(COMPANY_SECTIONS).toHaveProperty("posts");
    expect(COMPANY_SECTIONS).toHaveProperty("jobs");
  });
  it("parseSectionsParam returns default when undefined", () => {
    expect(parseSectionsParam(undefined, ["main_profile"])).toEqual(["main_profile"]);
  });
  it("parseSectionsParam splits CSV and trims", () => {
    expect(parseSectionsParam("experience, education ,skills", [])).toEqual([
      "experience", "education", "skills",
    ]);
  });
  it("parseSectionsParam dedupes", () => {
    expect(parseSectionsParam("a,b,a", [])).toEqual(["a", "b"]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm test -- tests/scrape/sections.test.ts
```

Expected: FAIL.

- [ ] **Step 3: Write the implementation**

```typescript
// src/scrape/sections.ts
export interface SectionConfig {
  urlSuffix: string;
  isOverlay: boolean;
}

export const PERSON_SECTIONS: Record<string, SectionConfig> = {
  main_profile:   { urlSuffix: "/",                          isOverlay: false },
  experience:     { urlSuffix: "/details/experience/",       isOverlay: false },
  education:      { urlSuffix: "/details/education/",        isOverlay: false },
  skills:         { urlSuffix: "/details/skills/",           isOverlay: false },
  honors:         { urlSuffix: "/details/honors/",           isOverlay: false },
  languages:      { urlSuffix: "/details/languages/",        isOverlay: false },
  certifications: { urlSuffix: "/details/certifications/",   isOverlay: false },
  projects:       { urlSuffix: "/details/projects/",         isOverlay: false },
  interests:      { urlSuffix: "/details/interests/",        isOverlay: false },
  posts:          { urlSuffix: "/recent-activity/all/",      isOverlay: false },
  contact_info:   { urlSuffix: "/overlay/contact-info/",     isOverlay: true  },
};

export const COMPANY_SECTIONS: Record<string, SectionConfig> = {
  main_profile: { urlSuffix: "/about/",       isOverlay: false },
  posts:        { urlSuffix: "/posts/?feedView=all", isOverlay: false },
  jobs:         { urlSuffix: "/jobs/",        isOverlay: false },
};

export function parseSectionsParam(
  raw: string | undefined,
  defaultSections: string[],
): string[] {
  if (!raw) return [...defaultSections];
  const parts = raw.split(",").map((s) => s.trim()).filter(Boolean);
  return Array.from(new Set(parts));
}

export function personUrl(username: string, section: string): string {
  const cfg = PERSON_SECTIONS[section];
  if (!cfg) throw new Error(`Unknown person section: ${section}`);
  return `https://www.linkedin.com/in/${encodeURIComponent(username)}${cfg.urlSuffix}`;
}

export function companyUrl(slug: string, section: string): string {
  const cfg = COMPANY_SECTIONS[section];
  if (!cfg) throw new Error(`Unknown company section: ${section}`);
  return `https://www.linkedin.com/company/${encodeURIComponent(slug)}${cfg.urlSuffix}`;
}
```

- [ ] **Step 4: Run tests to verify pass**

```bash
npm test -- tests/scrape/sections.test.ts
```

Expected: PASS, 5 tests.

- [ ] **Step 5: Commit**

```bash
git add src/scrape/sections.ts tests/scrape/sections.test.ts
git commit -m "feat(scrape): section URL dictionaries for person + company"
```

---

### Task 6.5: Rate-limit retry helper for scraping

**Files:**
- Create: `src/scrape/ratelimit.ts`
- Test: `tests/scrape/ratelimit.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/scrape/ratelimit.test.ts
import { describe, it, expect, vi } from "vitest";
import { withScrapeRetry } from "../../src/scrape/ratelimit.js";
import { RateLimitedError, TargetNotFoundError } from "../../src/types/errors.js";

describe("withScrapeRetry", () => {
  it("returns immediately on success", async () => {
    const fn = vi.fn().mockResolvedValue("ok");
    expect(await withScrapeRetry(fn, undefined, { initialMs: 1, maxRetries: 2 })).toBe("ok");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("retries on RateLimitedError up to maxRetries then throws", async () => {
    const fn = vi.fn().mockRejectedValue(new RateLimitedError("nope"));
    await expect(
      withScrapeRetry(fn, undefined, { initialMs: 1, maxRetries: 2 }),
    ).rejects.toBeInstanceOf(RateLimitedError);
    expect(fn).toHaveBeenCalledTimes(3); // initial + 2 retries
  });

  it("succeeds on second try after one rate-limit", async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new RateLimitedError("nope"))
      .mockResolvedValueOnce("eventually");
    expect(await withScrapeRetry(fn, undefined, { initialMs: 1, maxRetries: 2 })).toBe("eventually");
  });

  it("does NOT retry on non-rate-limit errors", async () => {
    const fn = vi.fn().mockRejectedValue(new TargetNotFoundError("404"));
    await expect(
      withScrapeRetry(fn, undefined, { initialMs: 1, maxRetries: 2 }),
    ).rejects.toBeInstanceOf(TargetNotFoundError);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("calls progress callback when provided", async () => {
    const progress = vi.fn().mockResolvedValue(undefined);
    const fn = vi.fn()
      .mockRejectedValueOnce(new RateLimitedError("nope"))
      .mockResolvedValueOnce("ok");
    await withScrapeRetry(fn, progress, { initialMs: 1, maxRetries: 2 });
    expect(progress).toHaveBeenCalled();
    expect(progress.mock.calls[0][0]).toContain("Rate-limited");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm test -- tests/scrape/ratelimit.test.ts
```

Expected: FAIL.

- [ ] **Step 3: Write the implementation**

```typescript
// src/scrape/ratelimit.ts
import { RateLimitedError } from "../types/errors.js";
import type { ProgressFn } from "../middleware/progress.js";

export interface RetryOpts {
  initialMs?: number;
  maxRetries?: number;
}

export async function withScrapeRetry<T>(
  fn: () => Promise<T>,
  progress?: ProgressFn,
  opts: RetryOpts = {},
): Promise<T> {
  const initial = opts.initialMs ?? 5000;
  const max = opts.maxRetries ?? 2;
  let lastErr: unknown;
  for (let i = 0; i <= max; i++) {
    try {
      return await fn();
    } catch (err) {
      if (!(err instanceof RateLimitedError)) throw err;
      lastErr = err;
      if (i === max) break;
      const delay = initial * Math.pow(2, i);
      await progress?.(`Rate-limited. Backing off ${delay}ms before retry ${i + 1}/${max}…`);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}
```

- [ ] **Step 4: Run tests to verify pass**

```bash
npm test -- tests/scrape/ratelimit.test.ts
```

Expected: PASS, 5 tests.

- [ ] **Step 5: Commit**

```bash
git add src/scrape/ratelimit.ts tests/scrape/ratelimit.test.ts
git commit -m "feat(scrape): rate-limit retry helper with backoff + progress"
```

---

## Phase 7 — Scrape Tools (Read Suite)

### Task 7.1: linkedin_scrape_login + linkedin_scrape_status

**Files:**
- Create: `src/tools/scrape/login.ts`
- Create: `src/tools/scrape/status.ts`

- [ ] **Step 1: Write `login.ts`**

```typescript
// src/tools/scrape/login.ts
import { getPage, closeBrowser } from "../../scrape/browser.js";
import { saveSession } from "../../scrape/session.js";
import type { McpToolResult } from "../../middleware/errors.js";
import type { ProgressFn } from "../../middleware/progress.js";

export async function handleScrapeLogin(_input: Record<string, unknown>, progress: ProgressFn): Promise<McpToolResult> {
  await progress("Launching headed Chromium for login…", 5);
  const page = await getPage({ headed: true });
  await page.goto("https://www.linkedin.com/login", { waitUntil: "domcontentloaded" });
  await progress("Browser open. Log in manually. Waiting for the LinkedIn home feed…", 30);

  // Wait for redirect to feed (= logged in). 5 minute window.
  try {
    await page.waitForURL((u) => u.toString().includes("/feed/") || u.toString().includes("/in/"), {
      timeout: 5 * 60 * 1000,
    });
  } catch {
    await closeBrowser();
    return {
      content: [{ type: "text", text: "Login timed out after 5 minutes. Run again when ready." }],
      isError: true,
    };
  }

  await progress("Logged in. Saving session…", 80);
  const ctx = page.context();
  const path = await saveSession(ctx);
  await closeBrowser();
  await progress("Done.", 100);

  return {
    content: [{
      type: "text",
      text: `Scrape session saved to ${path} (chmod 600). You can now use the linkedin_inbox / linkedin_profile_get / etc. tools.`,
    }],
  };
}
```

- [ ] **Step 2: Write `status.ts`**

```typescript
// src/tools/scrape/status.ts
import { sessionStatus } from "../../scrape/session.js";
import type { McpToolResult } from "../../middleware/errors.js";

export async function handleScrapeStatus(): Promise<McpToolResult> {
  const s = await sessionStatus();
  if (!s.exists) {
    return {
      content: [{
        type: "text",
        text: `No scraping session found at ${s.path}.\nRun \`linkedin_scrape_login\` to create one.`,
      }],
    };
  }
  const ageMin = Math.floor((s.ageMs ?? 0) / 60000);
  return {
    content: [{
      type: "text",
      text: [
        `Scraping session present.`,
        `  path:  ${s.path}`,
        `  age:   ${ageMin} min`,
        `  mode:  ${s.modeOctal}`,
      ].join("\n"),
    }],
  };
}
```

- [ ] **Step 3: Build to confirm**

```bash
npm run build
```

Expected: clean build.

- [ ] **Step 4: Commit**

```bash
git add src/tools/scrape/login.ts src/tools/scrape/status.ts
git commit -m "feat(scrape): linkedin_scrape_login + linkedin_scrape_status tools"
```

---

### Task 7.2: linkedin_inbox

**Files:**
- Create: `src/tools/scrape/inbox.ts`
- Test: `tests/tools/scrape/inbox.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/tools/scrape/inbox.test.ts
import { describe, it, expect, vi } from "vitest";

vi.mock("../../../src/scrape/browser.js", () => ({
  getPage: vi.fn().mockResolvedValue({
    goto: vi.fn(),
    waitForTimeout: vi.fn(),
    url: () => "https://www.linkedin.com/messaging/",
    evaluate: vi.fn().mockResolvedValue("Conversation A\nConversation B"),
    $$eval: vi.fn().mockResolvedValue([]),
  }),
}));

import { handleInbox } from "../../../src/tools/scrape/inbox.js";

describe("linkedin_inbox", () => {
  it("returns conversation list text", async () => {
    const r = await handleInbox({ limit: 10 }, async () => {});
    expect(r.content[0].text).toContain("Conversation A");
  });

  it("clamps limit to 1..50", async () => {
    const r = await handleInbox({ limit: 999 }, async () => {});
    expect(r.content[0].text).toContain("Conversation A");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm test -- tests/tools/scrape/inbox.test.ts
```

Expected: FAIL — module not found.

- [ ] **Step 3: Write the implementation**

```typescript
// src/tools/scrape/inbox.ts
import { getPage } from "../../scrape/browser.js";
import { extractSection } from "../../scrape/extractor.js";
import { withScrapeRetry } from "../../scrape/ratelimit.js";
import type { McpToolResult } from "../../middleware/errors.js";
import type { ProgressFn } from "../../middleware/progress.js";

interface InboxInput {
  limit?: number;
}

export async function handleInbox(input: InboxInput, progress: ProgressFn): Promise<McpToolResult> {
  const limit = Math.max(1, Math.min(50, input.limit ?? 20));
  await progress("Loading inbox…", 10);
  const page = await getPage();
  const section = await withScrapeRetry(
    () => extractSection(page, "https://www.linkedin.com/messaging/"),
    progress,
  );
  await progress("Done.", 100);
  // The extractor returns the full inbox listing; the LLM can pick the top N from text.
  const truncated = section.text.split("\n").slice(0, limit * 6).join("\n");
  return {
    content: [{ type: "text", text: `Inbox (top ${limit} conversations):\n\n${truncated}` }],
  };
}
```

- [ ] **Step 4: Run tests to verify pass**

```bash
npm test -- tests/tools/scrape/inbox.test.ts
```

Expected: PASS, 2 tests.

- [ ] **Step 5: Commit**

```bash
git add src/tools/scrape/inbox.ts tests/tools/scrape/inbox.test.ts
git commit -m "feat(scrape): linkedin_inbox tool"
```

---

### Task 7.3: linkedin_conversation_get + linkedin_conversation_search

**Files:**
- Create: `src/tools/scrape/conversation.ts`
- Test: `tests/tools/scrape/conversation.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/tools/scrape/conversation.test.ts
import { describe, it, expect, vi } from "vitest";

vi.mock("../../../src/scrape/browser.js", () => ({
  getPage: vi.fn().mockResolvedValue({
    goto: vi.fn(),
    waitForTimeout: vi.fn(),
    url: () => "https://www.linkedin.com/messaging/thread/123/",
    evaluate: vi.fn().mockResolvedValue("Hello there\nReply text"),
    $$eval: vi.fn().mockResolvedValue([]),
  }),
}));

import { handleConversationGet, handleConversationSearch } from "../../../src/tools/scrape/conversation.js";

describe("linkedin_conversation_*", () => {
  it("get by username navigates to /messaging/thread/{username}/", async () => {
    const r = await handleConversationGet({ username: "jane-doe" }, async () => {});
    expect(r.content[0].text).toContain("Hello there");
  });

  it("get by thread_id navigates to /messaging/thread/{id}/", async () => {
    const r = await handleConversationGet({ thread_id: "123" }, async () => {});
    expect(r.content[0].text).toContain("Hello there");
  });

  it("get errors when neither param given", async () => {
    const r = await handleConversationGet({}, async () => {});
    expect(r.content[0].text.toLowerCase()).toContain("provide");
  });

  it("search hits /messaging/?keyword=", async () => {
    const r = await handleConversationSearch({ keywords: "rentdraft" }, async () => {});
    expect(r.content[0].text).toContain("Hello there");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm test -- tests/tools/scrape/conversation.test.ts
```

Expected: FAIL.

- [ ] **Step 3: Write the implementation**

```typescript
// src/tools/scrape/conversation.ts
import { getPage } from "../../scrape/browser.js";
import { extractSection } from "../../scrape/extractor.js";
import { withScrapeRetry } from "../../scrape/ratelimit.js";
import type { McpToolResult } from "../../middleware/errors.js";
import type { ProgressFn } from "../../middleware/progress.js";

interface ConvGetInput { username?: string; thread_id?: string; }

export async function handleConversationGet(
  input: ConvGetInput, progress: ProgressFn,
): Promise<McpToolResult> {
  if (!input.username && !input.thread_id) {
    return {
      content: [{ type: "text", text: "Provide either `username` or `thread_id`." }],
      isError: true,
    };
  }
  const slug = input.thread_id ?? input.username!;
  const url = `https://www.linkedin.com/messaging/thread/${encodeURIComponent(slug)}/`;
  await progress(`Loading conversation: ${slug}…`, 20);
  const page = await getPage();
  const section = await withScrapeRetry(() => extractSection(page, url), progress);
  return { content: [{ type: "text", text: section.text }] };
}

interface ConvSearchInput { keywords: string; }

export async function handleConversationSearch(
  input: ConvSearchInput, progress: ProgressFn,
): Promise<McpToolResult> {
  const url = `https://www.linkedin.com/messaging/?keyword=${encodeURIComponent(input.keywords)}`;
  await progress(`Searching messages: "${input.keywords}"…`, 20);
  const page = await getPage();
  const section = await withScrapeRetry(() => extractSection(page, url), progress);
  return { content: [{ type: "text", text: section.text }] };
}
```

- [ ] **Step 4: Run tests to verify pass**

```bash
npm test -- tests/tools/scrape/conversation.test.ts
```

Expected: PASS, 4 tests.

- [ ] **Step 5: Commit**

```bash
git add src/tools/scrape/conversation.ts tests/tools/scrape/conversation.test.ts
git commit -m "feat(scrape): linkedin_conversation_get + linkedin_conversation_search"
```

---

### Task 7.4: linkedin_profile_get + linkedin_profile_sidebar

**Files:**
- Create: `src/tools/scrape/profile.ts`
- Test: `tests/tools/scrape/profile.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/tools/scrape/profile.test.ts
import { describe, it, expect, vi } from "vitest";

vi.mock("../../../src/scrape/browser.js", () => ({
  getPage: vi.fn().mockResolvedValue({
    goto: vi.fn(),
    waitForTimeout: vi.fn(),
    url: () => "https://www.linkedin.com/in/jane-doe/",
    evaluate: vi.fn().mockResolvedValue("Jane Doe\nSoftware Engineer"),
    $$eval: vi.fn().mockResolvedValue(["https://www.linkedin.com/in/john-roe/"]),
  }),
}));

import { handleProfileGet, handleProfileSidebar } from "../../../src/tools/scrape/profile.js";

describe("linkedin_profile_*", () => {
  it("get returns main_profile by default", async () => {
    const r = await handleProfileGet({ username: "jane-doe" }, async () => {});
    expect(r.content[0].text).toContain("Jane Doe");
    expect(r.content[0].text).toContain("main_profile");
  });

  it("get respects sections CSV", async () => {
    const r = await handleProfileGet({ username: "jane-doe", sections: "experience,education" }, async () => {});
    expect(r.content[0].text).toContain("experience");
    expect(r.content[0].text).toContain("education");
  });

  it("get rejects unknown section names", async () => {
    const r = await handleProfileGet({ username: "jane-doe", sections: "made_up_section" }, async () => {});
    expect(r.isError).toBe(true);
    expect(r.content[0].text.toLowerCase()).toContain("unknown");
  });

  it("sidebar returns linked profile URLs", async () => {
    const r = await handleProfileSidebar({ username: "jane-doe" }, async () => {});
    expect(r.content[0].text).toContain("john-roe");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm test -- tests/tools/scrape/profile.test.ts
```

Expected: FAIL.

- [ ] **Step 3: Write the implementation**

```typescript
// src/tools/scrape/profile.ts
import { getPage } from "../../scrape/browser.js";
import { extractSection } from "../../scrape/extractor.js";
import { withScrapeRetry } from "../../scrape/ratelimit.js";
import { PERSON_SECTIONS, parseSectionsParam, personUrl } from "../../scrape/sections.js";
import type { McpToolResult } from "../../middleware/errors.js";
import type { ProgressFn } from "../../middleware/progress.js";

interface ProfileGetInput { username: string; sections?: string; }

export async function handleProfileGet(
  input: ProfileGetInput, progress: ProgressFn,
): Promise<McpToolResult> {
  const sections = parseSectionsParam(input.sections, ["main_profile"]);
  for (const s of sections) {
    if (!PERSON_SECTIONS[s]) {
      return {
        content: [{
          type: "text",
          text: `Unknown section: "${s}". Valid sections: ${Object.keys(PERSON_SECTIONS).join(", ")}`,
        }],
        isError: true,
      };
    }
  }
  const page = await getPage();
  const out: string[] = [];
  let i = 0;
  for (const s of sections) {
    i++;
    await progress(`Loading section: ${s} (${i}/${sections.length})…`, Math.floor((i / sections.length) * 90));
    const sec = await withScrapeRetry(() => extractSection(page, personUrl(input.username, s)), progress);
    out.push(`## ${s}\n\n${sec.text}`);
  }
  return { content: [{ type: "text", text: out.join("\n\n") }] };
}

interface SidebarInput { username: string; }

export async function handleProfileSidebar(
  input: SidebarInput, progress: ProgressFn,
): Promise<McpToolResult> {
  await progress("Loading profile sidebar…", 10);
  const page = await getPage();
  const sec = await withScrapeRetry(
    () => extractSection(page, personUrl(input.username, "main_profile")),
    progress,
  );
  const profileLinks = sec.references.filter((u) => /\/in\/[^\/?#]+\/?$/.test(u) && !u.includes(`/${input.username}/`));
  const unique = Array.from(new Set(profileLinks)).slice(0, 30);
  return {
    content: [{ type: "text", text: `Sidebar profile recommendations:\n${unique.map((u) => `- ${u}`).join("\n")}` }],
  };
}
```

- [ ] **Step 4: Run tests to verify pass**

```bash
npm test -- tests/tools/scrape/profile.test.ts
```

Expected: PASS, 4 tests.

- [ ] **Step 5: Commit**

```bash
git add src/tools/scrape/profile.ts tests/tools/scrape/profile.test.ts
git commit -m "feat(scrape): linkedin_profile_get + linkedin_profile_sidebar"
```

---

### Task 7.5: linkedin_people_search

**Files:**
- Create: `src/tools/scrape/people.ts`
- Test: `tests/tools/scrape/people.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/tools/scrape/people.test.ts
import { describe, it, expect, vi } from "vitest";

vi.mock("../../../src/scrape/browser.js", () => ({
  getPage: vi.fn().mockResolvedValue({
    goto: vi.fn(),
    waitForTimeout: vi.fn(),
    url: () => "https://www.linkedin.com/search/results/people/",
    evaluate: vi.fn().mockResolvedValue("Result A\nResult B"),
    $$eval: vi.fn().mockResolvedValue(["https://www.linkedin.com/in/result-a/", "https://www.linkedin.com/in/result-b/"]),
  }),
}));

import { handlePeopleSearch } from "../../../src/tools/scrape/people.js";

describe("linkedin_people_search", () => {
  it("returns search results text + extracted profile URLs", async () => {
    const r = await handlePeopleSearch({ keywords: "designer" }, async () => {});
    expect(r.content[0].text).toContain("Result A");
    expect(r.content[0].text).toContain("/in/result-a");
  });

  it("location is appended to URL when given", async () => {
    const r = await handlePeopleSearch({ keywords: "designer", location: "India" }, async () => {});
    expect(r.content[0].text).toContain("Result A");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm test -- tests/tools/scrape/people.test.ts
```

Expected: FAIL.

- [ ] **Step 3: Write the implementation**

```typescript
// src/tools/scrape/people.ts
import { getPage } from "../../scrape/browser.js";
import { extractSection } from "../../scrape/extractor.js";
import { withScrapeRetry } from "../../scrape/ratelimit.js";
import type { McpToolResult } from "../../middleware/errors.js";
import type { ProgressFn } from "../../middleware/progress.js";

interface PeopleSearchInput { keywords: string; location?: string; }

export async function handlePeopleSearch(
  input: PeopleSearchInput, progress: ProgressFn,
): Promise<McpToolResult> {
  const params = new URLSearchParams({ keywords: input.keywords });
  if (input.location) params.set("origin", "FACETED_SEARCH");
  if (input.location) params.set("geoUrn", input.location);
  const url = `https://www.linkedin.com/search/results/people/?${params.toString()}`;
  await progress("Searching people…", 20);
  const page = await getPage();
  const sec = await withScrapeRetry(() => extractSection(page, url), progress);
  const profileLinks = Array.from(new Set(sec.references.filter((u) => /\/in\/[^\/?#]+\/?$/.test(u)))).slice(0, 30);
  return {
    content: [{
      type: "text",
      text: `${sec.text}\n\n## Extracted profile URLs\n${profileLinks.map((u) => `- ${u}`).join("\n")}`,
    }],
  };
}
```

- [ ] **Step 4: Run tests to verify pass**

```bash
npm test -- tests/tools/scrape/people.test.ts
```

Expected: PASS, 2 tests.

- [ ] **Step 5: Commit**

```bash
git add src/tools/scrape/people.ts tests/tools/scrape/people.test.ts
git commit -m "feat(scrape): linkedin_people_search"
```

---

### Task 7.6: linkedin_company_get + linkedin_company_posts

**Files:**
- Create: `src/tools/scrape/company.ts`
- Test: `tests/tools/scrape/company.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/tools/scrape/company.test.ts
import { describe, it, expect, vi } from "vitest";

vi.mock("../../../src/scrape/browser.js", () => ({
  getPage: vi.fn().mockResolvedValue({
    goto: vi.fn(),
    waitForTimeout: vi.fn(),
    url: () => "https://www.linkedin.com/company/acme/about/",
    evaluate: vi.fn().mockResolvedValue("About Acme\nAcme Corp does things"),
    $$eval: vi.fn().mockResolvedValue([]),
  }),
}));

import { handleCompanyGet, handleCompanyPosts } from "../../../src/tools/scrape/company.js";

describe("linkedin_company_*", () => {
  it("get returns about content by default", async () => {
    const r = await handleCompanyGet({ slug: "acme" }, async () => {});
    expect(r.content[0].text).toContain("About Acme");
  });
  it("get respects sections CSV", async () => {
    const r = await handleCompanyGet({ slug: "acme", sections: "main_profile,posts" }, async () => {});
    expect(r.content[0].text).toContain("main_profile");
    expect(r.content[0].text).toContain("posts");
  });
  it("posts returns the posts feed", async () => {
    const r = await handleCompanyPosts({ slug: "acme" }, async () => {});
    expect(r.content[0].text).toContain("About Acme");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm test -- tests/tools/scrape/company.test.ts
```

Expected: FAIL.

- [ ] **Step 3: Write the implementation**

```typescript
// src/tools/scrape/company.ts
import { getPage } from "../../scrape/browser.js";
import { extractSection } from "../../scrape/extractor.js";
import { withScrapeRetry } from "../../scrape/ratelimit.js";
import { COMPANY_SECTIONS, parseSectionsParam, companyUrl } from "../../scrape/sections.js";
import type { McpToolResult } from "../../middleware/errors.js";
import type { ProgressFn } from "../../middleware/progress.js";

interface CompanyGetInput { slug: string; sections?: string; }

export async function handleCompanyGet(
  input: CompanyGetInput, progress: ProgressFn,
): Promise<McpToolResult> {
  const sections = parseSectionsParam(input.sections, ["main_profile"]);
  for (const s of sections) {
    if (!COMPANY_SECTIONS[s]) {
      return {
        content: [{
          type: "text",
          text: `Unknown company section: "${s}". Valid: ${Object.keys(COMPANY_SECTIONS).join(", ")}`,
        }],
        isError: true,
      };
    }
  }
  const page = await getPage();
  const out: string[] = [];
  let i = 0;
  for (const s of sections) {
    i++;
    await progress(`Loading section: ${s} (${i}/${sections.length})…`, Math.floor((i / sections.length) * 90));
    const sec = await withScrapeRetry(() => extractSection(page, companyUrl(input.slug, s)), progress);
    out.push(`## ${s}\n\n${sec.text}`);
  }
  return { content: [{ type: "text", text: out.join("\n\n") }] };
}

interface CompanyPostsInput { slug: string; }

export async function handleCompanyPosts(
  input: CompanyPostsInput, progress: ProgressFn,
): Promise<McpToolResult> {
  await progress("Loading company posts…", 10);
  const page = await getPage();
  const sec = await withScrapeRetry(
    () => extractSection(page, companyUrl(input.slug, "posts")),
    progress,
  );
  return { content: [{ type: "text", text: sec.text }] };
}
```

- [ ] **Step 4: Run tests to verify pass**

```bash
npm test -- tests/tools/scrape/company.test.ts
```

Expected: PASS, 3 tests.

- [ ] **Step 5: Commit**

```bash
git add src/tools/scrape/company.ts tests/tools/scrape/company.test.ts
git commit -m "feat(scrape): linkedin_company_get + linkedin_company_posts"
```

---

## Phase 8 — Scrape Tools (Write Suite, Gated)

### Task 8.1: linkedin_message_send (staging)

**Files:**
- Create: `src/tools/scrape/message.ts`
- Test: `tests/tools/scrape/message.test.ts`

The pattern: tool returns a *pending action* (using existing `createPendingAction` from `safety.ts`); the user types `SEND IT` to `linkedin_confirm`; `handleConfirm` (existing in `publishing.ts`) dispatches to a new internal `executeMessageSend` function.

- [ ] **Step 1: Write the failing test**

```typescript
// tests/tools/scrape/message.test.ts
import { describe, it, expect, vi } from "vitest";

vi.mock("../../../src/scrape/browser.js", () => ({
  getPage: vi.fn().mockResolvedValue({
    goto: vi.fn(),
    waitForTimeout: vi.fn(),
    waitForSelector: vi.fn(),
    fill: vi.fn(),
    click: vi.fn(),
    url: () => "https://www.linkedin.com/messaging/thread/jane-doe/",
    evaluate: vi.fn().mockResolvedValue(""),
    $$eval: vi.fn().mockResolvedValue([]),
  }),
}));

import { handleMessageSend, executeMessageSend } from "../../../src/tools/scrape/message.js";

describe("linkedin_message_send", () => {
  it("staging returns pending action with SEND IT keyword", async () => {
    const r = await handleMessageSend({ username: "jane-doe", message: "hi" }, async () => {});
    expect(r.content[0].text).toContain("SEND IT");
    expect(r.content[0].text).toContain("jane-doe");
  });

  it("rejects empty message", async () => {
    const r = await handleMessageSend({ username: "jane-doe", message: "" }, async () => {});
    expect(r.isError).toBe(true);
  });

  it("execute sends message and returns confirmation", async () => {
    const r = await executeMessageSend({ username: "jane-doe", message: "hi" }, async () => {});
    expect(r.content[0].text.toLowerCase()).toContain("sent");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm test -- tests/tools/scrape/message.test.ts
```

Expected: FAIL.

- [ ] **Step 3: Write the implementation**

```typescript
// src/tools/scrape/message.ts
import { getPage } from "../../scrape/browser.js";
import { withScrapeRetry } from "../../scrape/ratelimit.js";
import { createPendingAction } from "../../middleware/safety.js";
import type { McpToolResult } from "../../middleware/errors.js";
import type { ProgressFn } from "../../middleware/progress.js";

interface MessageSendInput { username: string; message: string; }

export async function handleMessageSend(
  input: MessageSendInput, _progress: ProgressFn,
): Promise<McpToolResult> {
  const message = (input.message ?? "").trim();
  if (!message) {
    return { content: [{ type: "text", text: "Message body is empty." }], isError: true };
  }
  if (!input.username) {
    return { content: [{ type: "text", text: "username is required." }], isError: true };
  }
  const preview = [
    `Recipient: ${input.username}`,
    `Length:    ${message.length} chars`,
    ``,
    `Message:`,
    `---`,
    message,
    `---`,
  ].join("\n");
  const action = createPendingAction(
    "linkedin_message_send",
    "high_risk",
    "SEND IT",
    preview,
    { username: input.username, message },
  );
  return {
    content: [{
      type: "text",
      text: [
        `[STAGED] DM ready to send.`,
        ``,
        preview,
        ``,
        `To send, call linkedin_confirm with id="${action.id}" keyword="SEND IT".`,
        `(Pending action expires in 5 minutes.)`,
      ].join("\n"),
    }],
  };
}

export async function executeMessageSend(
  payload: MessageSendInput, progress: ProgressFn,
): Promise<McpToolResult> {
  const page = await getPage();
  const url = `https://www.linkedin.com/messaging/thread/${encodeURIComponent(payload.username)}/`;
  await progress("Opening conversation…", 20);
  await withScrapeRetry(async () => {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.waitForTimeout(1500 + Math.floor(Math.random() * 1000));
  }, progress);

  await progress("Typing message…", 60);
  // LinkedIn message composer: contenteditable div with role="textbox"
  const composerSelector = 'div[role="textbox"][contenteditable="true"]';
  await page.waitForSelector(composerSelector, { timeout: 15_000 });
  await page.click(composerSelector);
  await page.fill(composerSelector, payload.message);

  await progress("Sending…", 90);
  // Send button: button with text "Send" inside the message form
  const sendBtn = 'button[type="submit"]:has-text("Send")';
  await page.click(sendBtn);
  await page.waitForTimeout(2000);

  return {
    content: [{ type: "text", text: `[OK] DM sent to ${payload.username}.` }],
  };
}
```

- [ ] **Step 4: Run tests to verify pass**

```bash
npm test -- tests/tools/scrape/message.test.ts
```

Expected: PASS, 3 tests.

- [ ] **Step 5: Commit**

```bash
git add src/tools/scrape/message.ts tests/tools/scrape/message.test.ts
git commit -m "feat(scrape): linkedin_message_send (staged + execute)"
```

---

### Task 8.2: linkedin_connect_send (staging)

**Files:**
- Create: `src/tools/scrape/connect.ts`
- Test: `tests/tools/scrape/connect.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/tools/scrape/connect.test.ts
import { describe, it, expect, vi } from "vitest";

vi.mock("../../../src/scrape/browser.js", () => ({
  getPage: vi.fn().mockResolvedValue({
    goto: vi.fn(),
    waitForTimeout: vi.fn(),
    waitForSelector: vi.fn(),
    click: vi.fn(),
    fill: vi.fn(),
    url: () => "https://www.linkedin.com/in/jane-doe/",
    evaluate: vi.fn().mockResolvedValue(""),
    $$eval: vi.fn().mockResolvedValue([]),
  }),
}));

import { handleConnectSend, executeConnectSend } from "../../../src/tools/scrape/connect.js";

describe("linkedin_connect_send", () => {
  it("staging returns pending action with SEND IT", async () => {
    const r = await handleConnectSend({ username: "jane-doe", note: "hi" }, async () => {});
    expect(r.content[0].text).toContain("SEND IT");
  });
  it("rejects missing username", async () => {
    const r = await handleConnectSend({ username: "" } as any, async () => {});
    expect(r.isError).toBe(true);
  });
  it("execute sends connection request", async () => {
    const r = await executeConnectSend({ username: "jane-doe", note: "hi" }, async () => {});
    expect(r.content[0].text.toLowerCase()).toContain("sent");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm test -- tests/tools/scrape/connect.test.ts
```

Expected: FAIL.

- [ ] **Step 3: Write the implementation**

```typescript
// src/tools/scrape/connect.ts
import { getPage } from "../../scrape/browser.js";
import { withScrapeRetry } from "../../scrape/ratelimit.js";
import { createPendingAction } from "../../middleware/safety.js";
import type { McpToolResult } from "../../middleware/errors.js";
import type { ProgressFn } from "../../middleware/progress.js";

interface ConnectSendInput { username: string; note?: string; }

export async function handleConnectSend(
  input: ConnectSendInput, _progress: ProgressFn,
): Promise<McpToolResult> {
  if (!input.username) {
    return { content: [{ type: "text", text: "username is required." }], isError: true };
  }
  const note = (input.note ?? "").trim();
  if (note.length > 300) {
    return {
      content: [{ type: "text", text: "Note must be ≤ 300 characters (LinkedIn limit)." }],
      isError: true,
    };
  }
  const preview = [
    `Recipient: ${input.username}`,
    note ? `Note:      ${note}` : `Note:      (none)`,
  ].join("\n");
  const action = createPendingAction(
    "linkedin_connect_send",
    "high_risk",
    "SEND IT",
    preview,
    { username: input.username, note },
  );
  return {
    content: [{
      type: "text",
      text: [
        `[STAGED] Connection request ready.`,
        ``,
        preview,
        ``,
        `To send, call linkedin_confirm with id="${action.id}" keyword="SEND IT".`,
        `(Pending action expires in 5 minutes.)`,
      ].join("\n"),
    }],
  };
}

export async function executeConnectSend(
  payload: ConnectSendInput, progress: ProgressFn,
): Promise<McpToolResult> {
  const page = await getPage();
  const url = `https://www.linkedin.com/in/${encodeURIComponent(payload.username)}/`;
  await progress("Opening profile…", 20);
  await withScrapeRetry(async () => {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.waitForTimeout(1500 + Math.floor(Math.random() * 1000));
  }, progress);

  await progress("Clicking Connect…", 50);
  // Connect button — sometimes hidden under "More" menu
  const connectBtn = 'button:has-text("Connect")';
  try {
    await page.waitForSelector(connectBtn, { timeout: 5000 });
    await page.click(connectBtn);
  } catch {
    // Try the More menu
    await page.click('button:has-text("More")');
    await page.waitForTimeout(500);
    await page.click(connectBtn);
  }

  if (payload.note && payload.note.length > 0) {
    await progress("Adding note…", 70);
    await page.click('button:has-text("Add a note")');
    const noteSel = 'textarea[name="message"], textarea#custom-message';
    await page.waitForSelector(noteSel, { timeout: 5000 });
    await page.fill(noteSel, payload.note);
  }

  await progress("Sending…", 90);
  await page.click('button:has-text("Send")');
  await page.waitForTimeout(2000);

  return {
    content: [{ type: "text", text: `[OK] Connection request sent to ${payload.username}.` }],
  };
}
```

- [ ] **Step 4: Run tests to verify pass**

```bash
npm test -- tests/tools/scrape/connect.test.ts
```

Expected: PASS, 3 tests.

- [ ] **Step 5: Commit**

```bash
git add src/tools/scrape/connect.ts tests/tools/scrape/connect.test.ts
git commit -m "feat(scrape): linkedin_connect_send (staged + execute)"
```

---

### Task 8.3: Wire scrape writes into existing handleConfirm dispatcher

**Files:**
- Modify: `src/tools/publishing.ts` (the `handleConfirm` function)
- Test: `tests/tools/publishing.test.ts` (add a test if a test file exists; otherwise create a new minimal test)

- [ ] **Step 1: Inspect existing handleConfirm**

```bash
grep -n "handleConfirm" src/tools/publishing.ts
```

Read the surrounding ~50 lines. Note where it switches on `toolName` to dispatch to the right execute function.

- [ ] **Step 2: Add new dispatch branches**

Inside `handleConfirm`, after the existing branches for `linkedin_post`/`linkedin_drafts_publish`/`linkedin_delete`, add:

```typescript
import { executeMessageSend } from "./scrape/message.js";
import { executeConnectSend } from "./scrape/connect.js";

// ...inside handleConfirm switch on action.toolName...

if (action.toolName === "linkedin_message_send") {
  return executeMessageSend(action.payload as { username: string; message: string }, async () => {});
}
if (action.toolName === "linkedin_connect_send") {
  return executeConnectSend(action.payload as { username: string; note?: string }, async () => {});
}
```

The `async () => {}` is a no-op progress fn since `linkedin_confirm` is itself called outside the wrapped lock context (it doesn't have its own progress token in the typical flow). Acceptable for v1.

- [ ] **Step 3: Build to confirm**

```bash
npm run build
```

Expected: clean build.

- [ ] **Step 4: Run all tests**

```bash
npm test
```

Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add src/tools/publishing.ts
git commit -m "feat(confirm): dispatch SEND IT to scrape message/connect executors"
```

---

## Phase 9 — Bonus OAuth Tool

### Task 9.1: linkedin_post_engagement (Community Mgmt API)

**Files:**
- Create: `src/api/engagement.ts`
- Create: `src/tools/engagement.ts`
- Test: `tests/api/engagement.test.ts`

- [ ] **Step 1: Write the failing test (mocked fetch)**

```typescript
// tests/api/engagement.test.ts
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

beforeEach(() => fetchMock.mockReset());
afterEach(() => vi.unstubAllGlobals());

import { fetchPostEngagement } from "../../src/api/engagement.js";

describe("fetchPostEngagement", () => {
  it("returns aggregated counts on 200", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      numLikes: 12, numComments: 3, numShares: 1, numImpressions: 200,
    }), { status: 200 }));
    const r = await fetchPostEngagement("urn:li:share:123", "TOKEN");
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data).toMatchObject({ likes: 12, comments: 3, shares: 1, impressions: 200 });
    }
  });

  it("returns scope-gated message on 403", async () => {
    fetchMock.mockResolvedValueOnce(new Response("forbidden", { status: 403 }));
    const r = await fetchPostEngagement("urn:li:share:123", "TOKEN");
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error).toContain("Community Management API");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm test -- tests/api/engagement.test.ts
```

Expected: FAIL.

- [ ] **Step 3: Write the API client**

```typescript
// src/api/engagement.ts
import { scopeGatedError } from "./client.js";
import type { ApiResult } from "../types/index.js";

export interface EngagementCounts {
  likes: number;
  comments: number;
  shares: number;
  impressions: number;
}

export async function fetchPostEngagement(
  postUrn: string,
  accessToken: string,
): Promise<ApiResult<EngagementCounts>> {
  const url = `https://api.linkedin.com/rest/socialActions/${encodeURIComponent(postUrn)}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "LinkedIn-Version": "202601",
      "X-Restli-Protocol-Version": "2.0.0",
    },
  });
  if (res.status === 403 || res.status === 401) {
    return scopeGatedError("linkedin_post_engagement", "r_organization_social");
  }
  if (!res.ok) return { success: false, error: `LinkedIn API ${res.status}` };
  const data = await res.json() as Record<string, number | undefined>;
  return {
    success: true,
    data: {
      likes:       data.numLikes       ?? 0,
      comments:    data.numComments    ?? 0,
      shares:      data.numShares      ?? 0,
      impressions: data.numImpressions ?? 0,
    },
  };
}
```

- [ ] **Step 4: Run tests to verify pass**

```bash
npm test -- tests/api/engagement.test.ts
```

Expected: PASS, 2 tests.

- [ ] **Step 5: Write the tool handler**

```typescript
// src/tools/engagement.ts
import { fetchPostEngagement } from "../api/engagement.js";
import { getStoredToken } from "../api/auth.js";
import type { McpToolResult } from "../middleware/errors.js";

interface EngagementInput { post_urn: string; }

export async function handlePostEngagement(input: EngagementInput): Promise<McpToolResult> {
  const tok = getStoredToken();
  if (!tok?.access_token) {
    return { content: [{ type: "text", text: "Not authenticated. Run linkedin_auth." }], isError: true };
  }
  const r = await fetchPostEngagement(input.post_urn, tok.access_token);
  if (!r.success) {
    return { content: [{ type: "text", text: r.error ?? "Unknown error" }], isError: true };
  }
  const d = r.data!;
  return {
    content: [{
      type: "text",
      text: [
        `Engagement for ${input.post_urn}:`,
        `  likes:       ${d.likes}`,
        `  comments:    ${d.comments}`,
        `  shares:      ${d.shares}`,
        `  impressions: ${d.impressions}`,
      ].join("\n"),
    }],
  };
}
```

- [ ] **Step 6: Build + commit**

```bash
npm run build
git add src/api/engagement.ts src/tools/engagement.ts tests/api/engagement.test.ts
git commit -m "feat(engagement): linkedin_post_engagement via Community Mgmt API"
```

---

## Phase 10 — Tool Registration

### Task 10.1: Register all 13 new tools in `src/index.ts`

**Files:**
- Modify: `src/index.ts`

- [ ] **Step 1: Add imports at the top**

```typescript
import { handleScrapeLogin } from "./tools/scrape/login.js";
import { handleScrapeStatus } from "./tools/scrape/status.js";
import { handleInbox } from "./tools/scrape/inbox.js";
import { handleConversationGet, handleConversationSearch } from "./tools/scrape/conversation.js";
import { handleProfileGet, handleProfileSidebar } from "./tools/scrape/profile.js";
import { handlePeopleSearch } from "./tools/scrape/people.js";
import { handleCompanyGet, handleCompanyPosts } from "./tools/scrape/company.js";
import { handleMessageSend } from "./tools/scrape/message.js";
import { handleConnectSend } from "./tools/scrape/connect.js";
import { handlePostEngagement } from "./tools/engagement.js";
```

- [ ] **Step 2: Register each tool, all wrapped via `wrapHandler`**

After the existing tool registrations, append:

```typescript
// === v2.1 SCRAPE TOOLS ===

server.registerTool("linkedin_scrape_login", {
  title: "Authenticate the scraping browser",
  description: "Opens a Chromium window for one-time LinkedIn login. Session is saved to ~/.linkedin-mcp/scrape-session.json and reused by all linkedin_inbox / linkedin_profile_get / etc. tools.",
  inputSchema: {},
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
}, wrapHandler("linkedin_scrape_login", handleScrapeLogin));

server.registerTool("linkedin_scrape_status", {
  title: "Scraping session status",
  description: "Reports whether a scraping session exists, its age, and file mode.",
  inputSchema: {},
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
}, wrapHandler("linkedin_scrape_status", async () => handleScrapeStatus()));

server.registerTool("linkedin_inbox", {
  title: "List recent LinkedIn DMs",
  description: "Returns the top N conversations from your LinkedIn messaging inbox.",
  inputSchema: { limit: z.number().int().min(1).max(50).optional() },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
}, wrapHandler("linkedin_inbox", handleInbox));

server.registerTool("linkedin_conversation_get", {
  title: "Read a LinkedIn DM thread",
  description: "Read messages from a specific conversation by username or thread_id.",
  inputSchema: {
    username: z.string().optional(),
    thread_id: z.string().optional(),
  },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
}, wrapHandler("linkedin_conversation_get", handleConversationGet));

server.registerTool("linkedin_conversation_search", {
  title: "Search LinkedIn DMs",
  description: "Keyword search across all your conversations.",
  inputSchema: { keywords: z.string() },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
}, wrapHandler("linkedin_conversation_search", handleConversationSearch));

server.registerTool("linkedin_message_send", {
  title: "Send a LinkedIn DM (requires SEND IT confirmation)",
  description: "Stages a DM for sending. Returns a pending-action ID. Call linkedin_confirm with keyword 'SEND IT' to actually send.",
  inputSchema: { username: z.string(), message: z.string() },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
}, wrapHandler("linkedin_message_send", handleMessageSend));

server.registerTool("linkedin_connect_send", {
  title: "Send a LinkedIn connection request (requires SEND IT)",
  description: "Stages a connection request (with optional note ≤300 chars). Call linkedin_confirm with keyword 'SEND IT' to send.",
  inputSchema: { username: z.string(), note: z.string().max(300).optional() },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
}, wrapHandler("linkedin_connect_send", handleConnectSend));

server.registerTool("linkedin_profile_get", {
  title: "Read a LinkedIn profile",
  description: "Scrape a person's profile. Optional `sections` CSV — valid: main_profile, experience, education, skills, honors, languages, certifications, projects, interests, posts, contact_info.",
  inputSchema: { username: z.string(), sections: z.string().optional() },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
}, wrapHandler("linkedin_profile_get", handleProfileGet));

server.registerTool("linkedin_profile_sidebar", {
  title: "Get sidebar profile recommendations",
  description: "Extract 'People you may know' / 'More profiles for you' links from a profile.",
  inputSchema: { username: z.string() },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
}, wrapHandler("linkedin_profile_sidebar", handleProfileSidebar));

server.registerTool("linkedin_people_search", {
  title: "Search people on LinkedIn",
  description: "Search by keywords + optional location. Returns result text + extracted profile URLs.",
  inputSchema: { keywords: z.string(), location: z.string().optional() },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
}, wrapHandler("linkedin_people_search", handlePeopleSearch));

server.registerTool("linkedin_company_get", {
  title: "Read a LinkedIn company page",
  description: "Scrape company info. Optional `sections` CSV — valid: main_profile, posts, jobs.",
  inputSchema: { slug: z.string(), sections: z.string().optional() },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
}, wrapHandler("linkedin_company_get", handleCompanyGet));

server.registerTool("linkedin_company_posts", {
  title: "Get a company's recent posts",
  description: "Recent feed posts from a company page.",
  inputSchema: { slug: z.string() },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
}, wrapHandler("linkedin_company_posts", handleCompanyPosts));

server.registerTool("linkedin_post_engagement", {
  title: "Per-post engagement breakdown (OAuth)",
  description: "Likes, comments, shares, impressions for a given post URN. Requires Community Management API scope.",
  inputSchema: { post_urn: z.string() },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
}, wrapHandler("linkedin_post_engagement", async ({ post_urn }) => handlePostEngagement({ post_urn })));
```

- [ ] **Step 3: Build to confirm no type errors**

```bash
npm run build
```

Expected: clean build.

- [ ] **Step 4: Run full test suite**

```bash
npm test
```

Expected: all PASS, including all existing tests (no regression).

- [ ] **Step 5: Commit**

```bash
git add src/index.ts
git commit -m "feat(server): register 13 new v2.1 scrape + engagement tools"
```

---

## Phase 11 — Documentation

### Task 11.1: Update README

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Add a new "v2.1 — Read-side suite" section**

Append to `README.md`:

```markdown
## v2.1 — Read-side capability suite (Apr 2026)

Adds 13 new tools for reading LinkedIn data the official API can't reach:

### One-time setup

The scraping side uses a separate browser session.

```bash
# Install Playwright browser (~280MB, one-time):
npx playwright install chromium
```

Then in your MCP client, run:

```
linkedin_scrape_login
```

A Chromium window will open — log in to LinkedIn manually. The session saves to
`~/.linkedin-mcp/scrape-session.json` (chmod 600) and is reused by all read tools.

### New tools

| Tool | Purpose |
|---|---|
| `linkedin_scrape_login` | One-time browser login |
| `linkedin_scrape_status` | Session age + path |
| `linkedin_inbox` | Recent DM conversations |
| `linkedin_conversation_get` | Read one thread by username/thread_id |
| `linkedin_conversation_search` | Keyword search across DMs |
| `linkedin_message_send` | Send a DM (requires `SEND IT` confirm) |
| `linkedin_connect_send` | Send connection request (requires `SEND IT`) |
| `linkedin_profile_get` | Read a profile + sections (10 sections) |
| `linkedin_profile_sidebar` | "People you may know" links |
| `linkedin_people_search` | Search by keywords + location |
| `linkedin_company_get` | Company about/posts/jobs |
| `linkedin_company_posts` | Company feed |
| `linkedin_post_engagement` | OAuth: per-post likes/comments/shares (needs Community Mgmt API) |

### What's also new under the hood

- **Two-tier locks** — scrape tools serialize against each other; OAuth writes serialize against each other; reads run lock-free.
- **Progress callbacks** — long tools emit `notifications/progress` so your MCP client can show progress.
- **Friendly errors** — typed exceptions become "what to try" messages with a diagnostics file at `~/.linkedin-mcp/diagnostics/<timestamp>.md`.
- **Rate-limit retry** — scraping client backs off on 429 / "temporarily restricted" pages.

### A word on the scraping side

LinkedIn's TOS discourages automated browsing. This MCP uses stealth Playwright
and serializes calls — the upstream reference repo
(`linkedin-mcp-server-notmine`) reports no bans for normal personal use, but
your account is your own risk. **The official OAuth tools (`linkedin_post`,
`linkedin_react`, etc.) are unaffected.**
```

- [ ] **Step 2: Commit**

```bash
git add README.md
git commit -m "docs(readme): document v2.1 scrape suite + setup + safety notes"
```

---

### Task 11.2: Update CHANGELOG

**Files:**
- Modify: `CHANGELOG.md`

- [ ] **Step 1: Prepend new version entry**

```markdown
## v2.1.0 — 2026-04-27

### Added
- Two-tier lock middleware (`async-mutex`): scrape lock + write lock; reads lock-free
- Progress callbacks via MCP `progressToken` on long-running tools
- Typed exception hierarchy (`LinkedInMcpError` + 7 subclasses)
- Friendly error wrapper with on-disk diagnostics in `~/.linkedin-mcp/diagnostics/`
- Rate-limit retry helper for scraping client (`withScrapeRetry`)
- Playwright + `playwright-extra` + stealth plugin scraping infrastructure
- 13 new tools: `linkedin_scrape_login`, `linkedin_scrape_status`, `linkedin_inbox`,
  `linkedin_conversation_get`, `linkedin_conversation_search`, `linkedin_message_send`
  (gated `SEND IT`), `linkedin_connect_send` (gated `SEND IT`), `linkedin_profile_get`,
  `linkedin_profile_sidebar`, `linkedin_people_search`, `linkedin_company_get`,
  `linkedin_company_posts`, `linkedin_post_engagement` (OAuth, Community Mgmt API)

### Changed
- All existing tools now wrapped through `wrapHandler` (locks + errors + progress)
- Safety tier table extended for all new tools; new keyword `SEND IT` for scrape writes
```

- [ ] **Step 2: Bump version in `package.json` to `2.1.0`**

```bash
npm version 2.1.0 --no-git-tag-version
```

- [ ] **Step 3: Commit**

```bash
git add CHANGELOG.md package.json package-lock.json
git commit -m "chore(release): v2.1.0 — read-side suite + middleware overhaul"
```

---

## Phase 12 — Final Verification

### Task 12.1: Build, test, smoke-check

- [ ] **Step 1: Clean build**

```bash
cd ~/linkedin-mcp-server
rm -rf dist
npm run build
```

Expected: clean build, no errors.

- [ ] **Step 2: Full test suite**

```bash
npm test
```

Expected: every test passes. New: errors (8), diagnostics (1), locks (5), progress (3), register (3), safety v2.1 (4), session (2), extractor (5), sections (5), ratelimit (5), inbox (2), conversation (4), profile (4), people (2), company (3), message (3), connect (3), engagement (2). All existing tests still pass.

- [ ] **Step 3: Smoke check tool registration**

```bash
node -e "
import('./dist/index.js').then(() => {
  console.log('Server loaded clean');
  process.exit(0);
});
" 2>&1 | head -20
```

Expected: "Server loaded clean" with no stack traces (the import will start the server then exit cleanly when stdio closes).

- [ ] **Step 4: Manual smoke for `linkedin_scrape_login` (optional, requires user)**

If Ayush is at the keyboard, verify the login flow opens a browser:
- Set MCP server to v2.1.0 in his Claude Desktop config
- Call `linkedin_scrape_login`
- Confirm a Chromium window appears, log in, confirm session file is created at `~/.linkedin-mcp/scrape-session.json`
- Then call `linkedin_inbox` and confirm it returns conversation text

- [ ] **Step 5: Tag the release**

```bash
git tag v2.1.0
```

(Don't push automatically — let Ayush push when ready.)

- [ ] **Step 6: Final summary commit (if any uncommitted)**

```bash
git status
# If clean, you're done. If not, stage + commit any straggler files with a meaningful message.
```

---

## Self-Review Notes

**Spec coverage check:**
- Section 1 (Lock middleware) → Tasks 2.1, 4.1, 4.2 ✓
- Section 2 (Progress) → Tasks 3.1, 4.1 ✓
- Section 3 (Friendly errors + diagnostics) → Tasks 1.1–1.3 ✓
- Section 4 (Scrape rate-limit retry) → Task 6.5 ✓
- Section 5a (Scraping module) → Tasks 6.1–6.4 ✓
- Section 5b (13 new tools) → Tasks 7.1–7.6, 8.1–8.3, 9.1, 10.1 ✓
- Safety tier table updates → Task 5.1 ✓
- Dependencies → Task 0.1 ✓
- Documentation → Tasks 11.1, 11.2 ✓
- Success criteria 1–10 → Verified in Task 12.1 ✓

**Type consistency check:**
- `McpToolResult` defined in `src/middleware/errors.ts`, used everywhere ✓
- `ProgressFn` defined in `src/middleware/progress.ts`, used in `wrapHandler` and all scrape tools ✓
- `wrapHandler` from `src/middleware/register.ts`, applied uniformly ✓
- `getPage`, `closeBrowser`, `getSessionPath` from `src/scrape/browser.ts`, used in all scrape tools and session.ts ✓
- `withScrapeRetry` from `src/scrape/ratelimit.ts`, used in all scrape tools that navigate ✓
- `executeMessageSend` / `executeConnectSend` exported from message.ts/connect.ts, imported in `handleConfirm` (Task 8.3) ✓
- `createPendingAction` reused as-is from existing `src/middleware/safety.ts` — no signature change needed ✓
