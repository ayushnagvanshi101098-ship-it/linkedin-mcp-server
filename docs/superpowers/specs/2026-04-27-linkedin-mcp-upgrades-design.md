# LinkedIn MCP — v2.1 Upgrade Design

**Date:** 2026-04-27
**Author:** Ayush + Claude
**Source:** Comparative analysis of `linkedin-mcp-server-notmine` (Patchright/FastMCP scraping MCP) vs current `~/linkedin-mcp-server` (TS/OAuth MCP)
**Status:** Awaiting approval

---

## Goal

Land five upgrades in one cohesive release:

1. **Sequential-execution middleware** — prevent race conditions with two-tier locking (scrape lock + write lock).
2. **Progress callbacks** — every long-running tool reports progress to the MCP client.
3. **Friendly error handler** — typed exceptions mapped to actionable messages with diagnostic file output.
4. **Rate-limit retry parity** — scraping client gets the same retry-with-backoff treatment the OAuth client already has.
5. **Read-side capability suite** — full hybrid: official API where viable, Playwright-stealth scraping for the rest. Adds 13 new tools.

---

## Decisions Locked In

| # | Question | Decision |
|---|---|---|
| Q1 | Data source | (c) Hybrid — official API + scraping |
| Q2 | Scraping runtime | (a) Same TS codebase, `playwright` + `playwright-extra` + stealth plugin |
| Q3 | v1 read-side scope | (c) Full read suite — messaging + profile + people search + company |
| Q4 | Send-message safety | (a) Reuse `linkedin_confirm` flow with new keyword `SEND IT` |
| Q5 | Lock granularity | (b) Two locks — scrape (universal) + OAuth-write (mutual) — reads lock-free |
| — | Connect-requests | Yes — `linkedin_connect_send` included, gated with `SEND IT` |

---

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────┐
│  src/index.ts — MCP server entry                            │
│  registerTool(...) wrapped by withMiddleware()              │
└────────────────────┬────────────────────────────────────────┘
                     │
        ┌────────────▼────────────┐
        │  src/middleware/        │
        │   safety.ts (existing)  │
        │   locks.ts      (NEW)   │ ← 2 async locks: scrape, write
        │   errors.ts     (NEW)   │ ← typed exception → friendly text
        │   progress.ts   (NEW)   │ ← ctx.report_progress helper
        └────────────┬────────────┘
                     │
   ┌─────────────────┼─────────────────┐
   │                 │                 │
┌──▼────────┐  ┌─────▼─────────┐  ┌────▼──────────────┐
│ tools/    │  │ tools/        │  │ tools/scrape/     │ (NEW dir)
│ (existing │  │ (existing)    │  │   inbox.ts        │
│  OAuth    │  │  +messaging.ts│  │   conversation.ts │
│  side)    │  │  (NEW, OAuth  │  │   profile.ts      │
└──┬────────┘  │   path where  │  │   people.ts       │
   │           │   possible)   │  │   company.ts      │
   │           └─────┬─────────┘  │   message.ts      │
   │                 │            │   connect.ts      │
   │                 │            └────┬──────────────┘
   │                 │                 │
┌──▼─────────────────▼─────────┐  ┌────▼──────────────────┐
│ src/api/                     │  │ src/scrape/   (NEW)   │
│   client.ts (existing)       │  │   browser.ts          │ ← singleton Playwright
│   posts/comments/reactions/  │  │   session.ts          │ ← cookie persist
│   media/analytics/auth.ts    │  │   extractor.ts        │ ← innerText + noise strip
│                              │  │   sections.ts         │ ← url config dicts
│                              │  │   ratelimit.ts        │ ← retry helper
└──────────────────────────────┘  └───────────────────────┘
```

---

## Section 1 — Lock Middleware (`src/middleware/locks.ts`)

**Two `AsyncLock` instances** (use `async-mutex` package — battle-tested, ~5KB):

- `scrapeLock` — held by every tool in `tools/scrape/`. Universal serialize because they share one Playwright page.
- `writeLock` — held by OAuth write tools: `linkedin_post`, `linkedin_drafts_publish`, `linkedin_delete`, `linkedin_comment`, `linkedin_react`, plus the new `linkedin_message_send`/`linkedin_connect_send` once they fire (after confirm). Prevents double-post races and DB write contention.
- **Read tools and system tools take no lock** — `linkedin_lint`, `linkedin_drafts_list`, `linkedin_drafts_get`, `linkedin_status`, `linkedin_posts_history`, `linkedin_schedule_list`, `linkedin_preview`, `linkedin_perf_poll`, `linkedin_scheduler_status`.

**Implementation:**

```typescript
// src/middleware/locks.ts
import { Mutex } from "async-mutex";

const scrapeLock = new Mutex();
const writeLock = new Mutex();

const SCRAPE_TOOLS = new Set([
  "linkedin_inbox", "linkedin_conversation_get", "linkedin_conversation_search",
  "linkedin_message_send", "linkedin_connect_send",
  "linkedin_profile_get", "linkedin_profile_sidebar",
  "linkedin_people_search", "linkedin_company_get", "linkedin_company_posts",
]);
const WRITE_TOOLS = new Set([
  "linkedin_post", "linkedin_drafts_publish", "linkedin_delete",
  "linkedin_comment", "linkedin_react",
]);

export async function withLocks<T>(toolName: string, fn: () => Promise<T>): Promise<T> {
  const isScrape = SCRAPE_TOOLS.has(toolName);
  const isWrite = WRITE_TOOLS.has(toolName);
  if (!isScrape && !isWrite) return fn(); // lock-free
  const lock = isScrape ? scrapeLock : writeLock;
  return lock.runExclusive(fn);
}
```

**Wrapper applied at registration time** in `src/index.ts` via a new `registerToolWithMiddleware()` helper that wraps every handler in `withLocks` + `withErrors` + sets up progress callback context.

---

## Section 2 — Progress Callbacks (`src/middleware/progress.ts`)

MCP TS SDK 1.12 supports `_meta.progressToken` on requests; server emits `notifications/progress`.

```typescript
// src/middleware/progress.ts
import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";

export function makeProgress(extra: RequestHandlerExtra) {
  const token = extra._meta?.progressToken;
  if (!token) return async (_msg: string, _pct?: number) => {};
  return async (message: string, progress = 0, total = 100) => {
    await extra.sendNotification({
      method: "notifications/progress",
      params: { progressToken: token, progress, total, message },
    });
  };
}
```

**Tools that report progress** (others stay silent):
- `linkedin_auth` — "Opening browser…", "Waiting for OAuth callback…"
- `linkedin_post` — "Validating", "Uploading media (1/3)…", "Publishing"
- `linkedin_message_send`, `linkedin_connect_send` — "Acquiring browser…", "Navigating", "Sending"
- `linkedin_inbox`, `linkedin_conversation_*` — "Loading inbox…", "Page X of Y"
- `linkedin_profile_get` — "Loading section: experience…" (one per section)
- `linkedin_people_search`, `linkedin_company_*` — page progress
- `linkedin_perf_poll` — analytics fetch progress

Lock middleware also emits a "Queued — waiting for lock" message before acquiring.

---

## Section 3 — Friendly Error Handler (`src/middleware/errors.ts`)

**Typed exception hierarchy** (new file `src/types/errors.ts`):

```typescript
export class LinkedInMcpError extends Error {
  constructor(message: string, public hint?: string, public diagnosticsPath?: string) {
    super(message);
  }
}
export class AuthExpiredError extends LinkedInMcpError {}
export class ScrapeAuthError extends LinkedInMcpError {}
export class RateLimitedError extends LinkedInMcpError {}
export class ScopeGatedError extends LinkedInMcpError {}
export class BrowserNotReadyError extends LinkedInMcpError {}
export class TargetNotFoundError extends LinkedInMcpError {}     // profile/company/user 404
export class ConfirmationRequiredError extends LinkedInMcpError {}
```

**Wrapper** catches each, returns MCP-compliant error content:

```
[ERROR] Could not load profile: account 'jane-doe' not found.

What to try:
  • Verify the username in your browser: https://linkedin.com/in/jane-doe
  • If LinkedIn returned a redirect, the account may be private or suspended
  • If this looks wrong, file an issue with diagnostics from:
    ~/.linkedin-mcp/diagnostics/2026-04-27-153012-abc123.md
```

**Diagnostics file** is auto-written for every error: timestamp, tool name, sanitized inputs, stack trace, runtime info, last 200 chars of any HTML LinkedIn returned. Stored under `~/.linkedin-mcp/diagnostics/`. **Never logged to MCP transport** (would leak to model context).

---

## Section 4 — Rate-Limit Retry for Scraping Client (`src/scrape/ratelimit.ts`)

Mirrors the OAuth client pattern. Scraping rate-limits show up as:

- Page text containing `"You're temporarily restricted"` / `"Try again later"`
- HTTP 429 if intercepted at network layer (not always visible in browser)
- Sudden redirect to `/checkpoint/challenge`

```typescript
const NAV_DELAY_MS = 2000;          // baseline between navigations
const RATE_LIMIT_BACKOFF_MS = 5000; // initial backoff
const MAX_RETRIES = 2;

export async function withScrapeRetry<T>(
  fn: () => Promise<T>,
  reportProgress?: (msg: string) => Promise<void>
): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i <= MAX_RETRIES; i++) {
    try { return await fn(); }
    catch (err) {
      if (!(err instanceof RateLimitedError)) throw err;
      lastErr = err;
      const delay = RATE_LIMIT_BACKOFF_MS * Math.pow(2, i);
      await reportProgress?.(`Rate-limited. Waiting ${delay}ms before retry ${i+1}/${MAX_RETRIES}…`);
      await new Promise(r => setTimeout(r, delay));
    }
  }
  throw lastErr;
}
```

Plus a baseline 2s delay between every page navigation, jittered ±500ms.

---

## Section 5 — Read-Side Capability Suite

### Section 5a — Scraping Module (`src/scrape/`)

**Browser singleton** (`src/scrape/browser.ts`):
- `playwright` 1.x + `playwright-extra` + `puppeteer-extra-plugin-stealth` (Node port works on Playwright via the bridge plugin).
- Single `BrowserContext` reused across all scraping calls; one `Page` per context.
- Headless by default; env var `LINKEDIN_SCRAPE_HEADLESS=false` opens a window for first-run login.
- Lazy init — browser only spawns on first scraping tool call.
- Auto-close after 5 min of idle.

**Session persistence** (`src/scrape/session.ts`):
- Storage state (cookies + localStorage) saved to `~/.linkedin-mcp/scrape-session.json` (chmod 600).
- New tool `linkedin_scrape_login` triggers a non-headless browser, user logs in manually, session is saved.
- Auto-detects expired session by URL pattern (`/login`, `/checkpoint`, `/authwall`) and throws `ScrapeAuthError` with hint to re-run `linkedin_scrape_login`.

**Extractor** (`src/scrape/extractor.ts`):
- Adopts the other repo's `innerText` + noise-strip philosophy verbatim. Port `_NOISE_MARKERS` and `_NOISE_LINES` regexes.
- Returns `{ sections: Record<string, string>, references: string[] }` shape.

**Section dictionaries** (`src/scrape/sections.ts`):
- `PERSON_SECTIONS`, `COMPANY_SECTIONS` mapping each section name → `{ urlSuffix, isOverlay }`.
- Tool accepts `sections: string` (CSV) — only requested sections get loaded.

### Section 5b — New Tools (13)

All registered with proper safety tier and lock category (see Q4/Q5).

| Tool | Tier | Lock | Path | Purpose |
|---|---|---|---|---|
| `linkedin_scrape_login` | system | scrape | tools/scrape/login.ts | One-time browser login → session.json |
| `linkedin_scrape_status` | read_only | none | tools/scrape/status.ts | Report session age, last-used, expiry |
| `linkedin_inbox` | read_only | scrape | tools/scrape/inbox.ts | List recent N conversations |
| `linkedin_conversation_get` | read_only | scrape | tools/scrape/conversation.ts | Read one thread by username or thread_id |
| `linkedin_conversation_search` | read_only | scrape | tools/scrape/conversation.ts | Keyword search across messages |
| `linkedin_message_send` | high_risk | scrape | tools/scrape/message.ts | Send DM. Confirm keyword: `SEND IT` |
| `linkedin_connect_send` | high_risk | scrape | tools/scrape/connect.ts | Send connection request (optional note). Confirm: `SEND IT` |
| `linkedin_profile_get` | read_only | scrape | tools/scrape/profile.ts | Profile + section CSV (10 sections) |
| `linkedin_profile_sidebar` | read_only | scrape | tools/scrape/profile.ts | Sidebar recommendations |
| `linkedin_people_search` | read_only | scrape | tools/scrape/people.ts | Search people by keywords + location |
| `linkedin_company_get` | read_only | scrape | tools/scrape/company.ts | Company profile + section CSV |
| `linkedin_company_posts` | read_only | scrape | tools/scrape/company.ts | Recent company feed posts |
| `linkedin_post_engagement` | read_only | none | tools/engagement.ts | OAuth path: per-post likes/comments breakdown via Community Mgmt API. Returns `scopeGatedError` if app tier insufficient (no scrape fallback in v1) |

**Tier additions to `safety.ts`:**
```typescript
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

**Keyword additions:**
```typescript
linkedin_message_send: "SEND IT",
linkedin_connect_send: "SEND IT",
```

---

## Dependencies to Add

```json
{
  "async-mutex": "^0.5.0",
  "playwright": "^1.48.0",
  "playwright-extra": "^4.3.6",
  "puppeteer-extra-plugin-stealth": "^2.11.2"
}
```

`playwright-extra` is the bridge that lets puppeteer-extra plugins (including stealth) attach to Playwright pages — same anti-detection trick as Patchright, in Node.

Install size: ~280MB (Chromium binary, fetched lazily via `playwright install chromium` on first scrape call). One-time. README will note this.

---

## File Inventory

**New files (15):**
- `src/middleware/locks.ts`
- `src/middleware/errors.ts`
- `src/middleware/progress.ts`
- `src/types/errors.ts`
- `src/scrape/browser.ts`
- `src/scrape/session.ts`
- `src/scrape/extractor.ts`
- `src/scrape/sections.ts`
- `src/scrape/ratelimit.ts`
- `src/tools/scrape/login.ts`
- `src/tools/scrape/status.ts`
- `src/tools/scrape/inbox.ts`
- `src/tools/scrape/conversation.ts`
- `src/tools/scrape/profile.ts`
- `src/tools/scrape/people.ts`
- `src/tools/scrape/company.ts`
- `src/tools/scrape/message.ts`
- `src/tools/scrape/connect.ts`
- `src/tools/engagement.ts`

**Modified files (4):**
- `src/index.ts` — register new tools through `registerToolWithMiddleware()` wrapper
- `src/middleware/safety.ts` — add tiers + keywords for new tools
- `src/api/client.ts` — emit progress on retry attempts (small addition)
- `package.json` — new deps
- `README.md` — new tools, scrape login flow, install size note

---

## Testing Strategy

- **Unit tests** for each middleware (lock concurrency, error mapping, progress emission) using `vitest`.
- **Mock Playwright** for scraping tool tests via `playwright`'s built-in `route` interception — record fixture HTML once, replay.
- **Live integration test** for `linkedin_scrape_login` (manual; gated behind env var).
- **No live tests for write actions** (DM/connect) — too risky, manual smoke only.

---

## Out of Scope (Defer)

- Job search / job details (skip until you have a use case)
- Multi-account support (single LinkedIn user assumed)
- Encrypted session storage (chmod 600 deemed sufficient for personal machine)
- Scrape-side OAuth API parity (e.g. official Messaging API) — revisit if LinkedIn TOS pressure increases
- UI/CLI for managing diagnostics files (just dump to disk for now)

---

## Risks & Mitigations

| Risk | Mitigation |
|---|---|
| LinkedIn TOS — scraping detection | Stealth plugin, jittered nav delays, per-tool serialization, 5-min idle browser shutdown |
| Cookie file leak | chmod 600, `.gitignore`, never logged to MCP transport |
| 280MB browser dep bloat | One-time, documented; `playwright install chromium` is opt-in, lazy spawn |
| Confirm bypass via Claude setting `confirm_send=true` itself | Not a risk — we use the existing `linkedin_confirm` two-step gate, not a boolean param |
| Lock starvation if scrape call hangs | `runExclusive` with 60s timeout; throws `BrowserNotReadyError` → diagnostics |
| Scraping breaks when LinkedIn changes DOM | innerText + noise-strip pattern is resilient; section-dict lets us patch one URL at a time |

---

## Success Criteria

1. All existing tools work unchanged (no regression).
2. `npm run build` clean, all unit tests pass.
3. `linkedin_scrape_login` walks user through one-time browser login.
4. New tools all appear in `linkedin_status` output with their tier.
5. A staged `linkedin_message_send` requires `SEND IT` to fire, identical UX to `linkedin_post`.
6. Two parallel `linkedin_drafts_list` calls run simultaneously (no lock).
7. Two parallel `linkedin_post` calls serialize.
8. A scraping call during a posting call doesn't block the post.
9. Errors land friendly text in MCP output + a diagnostics file on disk.
10. README updated with new tools, login flow, and TOS disclaimer for scraping side.
