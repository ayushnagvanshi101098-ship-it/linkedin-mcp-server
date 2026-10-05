# LinkedIn MCP Server v2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the LinkedIn MCP server from 3 tools into a 16-tool content management system with structural safety middleware, SQLite storage for drafts/scheduling/history, and a scope-aware API client.

**Architecture:** Modular clean rebuild. Safety middleware intercepts all tool calls and enforces a two-call confirmation pattern (preview → keyword confirm). Storage uses SQLite via better-sqlite3. API client is scope-aware — consumer-tier tools work now, community-management-tier tools exist as shells that return upgrade instructions.

**Tech Stack:** TypeScript, Node.js (ES2022), MCP SDK (`@modelcontextprotocol/sdk`), Zod, better-sqlite3, vitest

**Spec:** `docs/superpowers/specs/2026-03-22-linkedin-mcp-v2-design.md`

---

## File Map

### New Files to Create

| File | Responsibility |
|---|---|
| `src/types/index.ts` | All shared types: SafetyTier, PendingAction, Draft, ScheduledPost, PostHistoryEntry, PostContent, ApiTier, Config |
| `src/config.ts` | Load/validate `~/.linkedin-mcp/config.json`, auto-create with defaults |
| `src/storage/db.ts` | SQLite connection, schema init (3 tables + index), directory creation, health check |
| `src/storage/drafts.ts` | Draft CRUD: create, getById, list (with tag filter), update, delete |
| `src/storage/schedule.ts` | Schedule CRUD: add, list, remove, getDue, updateStatus |
| `src/storage/history.ts` | History: insert, list (with date range + content type + limit filters) |
| `src/middleware/safety.ts` | Safety tier map, PendingAction store, wrapTool() function, confirmation handler |
| `src/api/client.ts` | Base HTTP client: auth headers, LinkedIn-Version, rate limit detection, error normalization |
| `src/api/auth.ts` | OAuth flow (migrated from v1), token read/write/validate |
| `src/api/posts.ts` | Create post (text, image, multi-image, document, poll), delete post |
| `src/api/media.ts` | Image upload pipeline, document upload, video upload (chunked) |
| `src/api/comments.ts` | Scope-gated shell: returns upgrade instructions on consumer tier |
| `src/api/reactions.ts` | Scope-gated shell: returns upgrade instructions on consumer tier |
| `src/api/analytics.ts` | Scope-gated shell: returns upgrade instructions on consumer tier |
| `src/tools/auth.ts` | linkedin_auth tool handler |
| `src/tools/status.ts` | linkedin_status tool handler (includes DB health check + schedule reminders) |
| `src/tools/publishing.ts` | linkedin_post, linkedin_delete, linkedin_confirm, linkedin_drafts_publish handlers |
| `src/tools/drafts.ts` | linkedin_drafts_save, linkedin_drafts_list, linkedin_drafts_get, linkedin_drafts_delete handlers |
| `src/tools/scheduling.ts` | linkedin_schedule_add, linkedin_schedule_list, linkedin_schedule_remove handlers |
| `src/tools/comments.ts` | linkedin_comment handler (scope-gated) |
| `src/tools/reactions.ts` | linkedin_react handler (scope-gated) |
| `src/index.ts` | Server setup, register all 16 tools (thin wiring) — replaces existing |
| `tests/middleware/safety.test.ts` | Safety tier routing, confirmation, expiry, keyword validation |
| `tests/storage/drafts.test.ts` | Draft CRUD |
| `tests/storage/schedule.test.ts` | Schedule CRUD |
| `tests/storage/history.test.ts` | History CRUD |
| `tests/tools/publishing.test.ts` | Media validation, draft flag handling |
| `tests/api/scope-gating.test.ts` | Consumer vs community_management tier responses |

### Files to Delete (after rebuild)

| File | Reason |
|---|---|
| `src/services/linkedin-api.ts` | Replaced by `src/api/` modules |

### Files Modified

| File | Change |
|---|---|
| `package.json` | Add better-sqlite3, vitest; add test script |
| `tsconfig.json` | Add tests include path |
| `.gitignore` | Add `~/.linkedin-mcp/` data files note |

---

## Task 1: Project Setup — Dependencies & Config

**Files:**
- Modify: `package.json`
- Modify: `tsconfig.json`
- Create: `src/types/index.ts`
- Create: `src/config.ts`
- Test: `tests/config.test.ts` (simple smoke test)

- [ ] **Step 1: Install new dependencies**

```bash
cd /Users/ayush.nagvanshi/linkedin-mcp-server
npm install better-sqlite3
npm install -D @types/better-sqlite3 vitest
```

Note: ID generation uses `crypto.randomUUID()` from Node.js — no `uuid` package needed.

- [ ] **Step 2: Update tsconfig.json to include tests**

Keep `tsconfig.json` as-is (with `rootDir: "./src"`) for production builds. Create a separate `vitest.config.ts` for tests:

```typescript
// vitest.config.ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
  },
});
```

This avoids changing `rootDir` which would break `dist/index.js` output paths.

Add to `package.json` scripts:

```json
"test": "vitest run",
"test:watch": "vitest"
```

- [ ] **Step 3: Create shared types**

Create `src/types/index.ts`:

```typescript
export type SafetyTier = "system" | "read_only" | "low_risk" | "high_risk";

export interface PendingAction {
  id: string;
  toolName: string;
  tier: "low_risk" | "high_risk";
  requiredKeyword: string; // "CONFIRM" | "POST IT" | "DELETE IT"
  preview: string;
  payload: Record<string, unknown>;
  createdAt: number;
  expiresAt: number;
}

export type ContentType = "text" | "image" | "multi_image" | "document" | "video" | "poll";
export type Visibility = "PUBLIC" | "CONNECTIONS";
export type ApiTier = "consumer" | "community_management";

export interface PostContent {
  text: string;
  content_type: ContentType;
  media_paths?: string[];
  poll_question?: string;
  poll_options?: string[];
  poll_duration_days?: number;
  visibility: Visibility;
}

export interface Draft {
  id: string;
  text: string;
  content_type: ContentType;
  media_paths: string[];
  poll_config: { question: string; options: string[]; duration_days: number } | null;
  visibility: Visibility;
  tags: string[];
  created_at: number;
  updated_at: number;
}

export interface ScheduledPost {
  id: string;
  draft_id: string;
  scheduled_for: string; // ISO 8601
  status: "pending" | "reminded" | "published" | "cancelled";
  created_at: number;
}

export interface PostHistoryEntry {
  id: string;
  linkedin_post_id: string | null;
  text: string;
  content_type: ContentType;
  media_paths: string[];
  visibility: Visibility;
  draft_id: string | null;
  published_at: number;
}

export interface Config {
  scopes: string[];
  api_tier: ApiTier;
}

export interface ToolResult {
  content: Array<{ type: "text"; text: string }>;
}

export interface ApiResult<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
}
```

- [ ] **Step 4: Create config module**

Create `src/config.ts`:

```typescript
import * as fs from "node:fs";
import * as path from "node:path";
import type { Config } from "./types/index.js";

const CONFIG_DIR = path.join(process.env.HOME || "~", ".linkedin-mcp");
const CONFIG_FILE = path.join(CONFIG_DIR, "config.json");

const DEFAULT_CONFIG: Config = {
  scopes: ["openid", "profile", "w_member_social"],
  api_tier: "consumer",
};

export function loadConfig(): Config {
  try {
    if (!fs.existsSync(CONFIG_DIR)) {
      fs.mkdirSync(CONFIG_DIR, { recursive: true });
    }

    if (!fs.existsSync(CONFIG_FILE)) {
      fs.writeFileSync(CONFIG_FILE, JSON.stringify(DEFAULT_CONFIG, null, 2), {
        mode: 0o600,
      });
      return DEFAULT_CONFIG;
    }

    const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf-8"));
    return {
      scopes: Array.isArray(raw.scopes) ? raw.scopes : DEFAULT_CONFIG.scopes,
      api_tier:
        raw.api_tier === "community_management"
          ? "community_management"
          : "consumer",
    };
  } catch {
    return DEFAULT_CONFIG;
  }
}

let _config: Config | null = null;

export function getConfig(): Config {
  if (!_config) {
    _config = loadConfig();
  }
  return _config;
}

export function isConsumerTier(): boolean {
  return getConfig().api_tier === "consumer";
}
```

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: project setup — types, config, dependencies for v2"
```

---

## Task 2: SQLite Storage Layer

**Files:**
- Create: `src/storage/db.ts`
- Create: `src/storage/drafts.ts`
- Create: `src/storage/schedule.ts`
- Create: `src/storage/history.ts`
- Test: `tests/storage/drafts.test.ts`
- Test: `tests/storage/schedule.test.ts`
- Test: `tests/storage/history.test.ts`

- [ ] **Step 1: Write failing tests for draft storage**

Create `tests/storage/drafts.test.ts`:

```typescript
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { initDb, getDb, closeDb } from "../../src/storage/db.js";
import {
  createDraft,
  getDraftById,
  listDrafts,
  updateDraft,
  deleteDraft,
} from "../../src/storage/drafts.js";

describe("Draft Storage", () => {
  beforeEach(() => {
    initDb(":memory:");
  });

  afterEach(() => {
    closeDb();
  });

  it("creates and retrieves a draft", () => {
    const id = createDraft({
      text: "Hello LinkedIn!",
      content_type: "text",
      media_paths: [],
      poll_config: null,
      visibility: "PUBLIC",
      tags: ["test"],
    });
    const draft = getDraftById(id);
    expect(draft).not.toBeNull();
    expect(draft!.text).toBe("Hello LinkedIn!");
    expect(draft!.tags).toEqual(["test"]);
  });

  it("lists drafts with tag filter", () => {
    createDraft({
      text: "Post A",
      content_type: "text",
      media_paths: [],
      poll_config: null,
      visibility: "PUBLIC",
      tags: ["carousel"],
    });
    createDraft({
      text: "Post B",
      content_type: "text",
      media_paths: [],
      poll_config: null,
      visibility: "PUBLIC",
      tags: ["thought-piece"],
    });

    const all = listDrafts();
    expect(all).toHaveLength(2);

    const filtered = listDrafts("carousel");
    expect(filtered).toHaveLength(1);
    expect(filtered[0].text).toBe("Post A");
  });

  it("updates a draft", () => {
    const id = createDraft({
      text: "Original",
      content_type: "text",
      media_paths: [],
      poll_config: null,
      visibility: "PUBLIC",
      tags: [],
    });
    updateDraft(id, { text: "Updated" });
    const draft = getDraftById(id);
    expect(draft!.text).toBe("Updated");
  });

  it("deletes a draft", () => {
    const id = createDraft({
      text: "To delete",
      content_type: "text",
      media_paths: [],
      poll_config: null,
      visibility: "PUBLIC",
      tags: [],
    });
    deleteDraft(id);
    expect(getDraftById(id)).toBeNull();
  });

  it("returns null for non-existent draft", () => {
    expect(getDraftById("nonexistent")).toBeNull();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/storage/drafts.test.ts`
Expected: FAIL — modules don't exist yet.

- [ ] **Step 3: Implement db.ts**

Create `src/storage/db.ts`:

```typescript
import Database from "better-sqlite3";
import * as fs from "node:fs";
import * as path from "node:path";

const DB_DIR = path.join(process.env.HOME || "~", ".linkedin-mcp");
const DB_PATH = path.join(DB_DIR, "data.db");

let db: Database.Database | null = null;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS drafts (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  content_type TEXT NOT NULL DEFAULT 'text',
  media_paths TEXT DEFAULT '[]',
  poll_config TEXT DEFAULT NULL,
  visibility TEXT NOT NULL DEFAULT 'PUBLIC',
  tags TEXT DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS scheduled (
  id TEXT PRIMARY KEY,
  draft_id TEXT NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
  scheduled_for TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS post_history (
  id TEXT PRIMARY KEY,
  linkedin_post_id TEXT,
  text TEXT NOT NULL,
  content_type TEXT NOT NULL,
  media_paths TEXT DEFAULT '[]',
  visibility TEXT NOT NULL,
  draft_id TEXT,
  published_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_post_history_published_at ON post_history(published_at);
`;

export function initDb(dbPath?: string): void {
  const targetPath = dbPath || DB_PATH;

  if (targetPath !== ":memory:") {
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  db = new Database(targetPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA);
}

export function getDb(): Database.Database {
  if (!db) {
    initDb();
  }
  return db!;
}

export function closeDb(): void {
  if (db) {
    db.close();
    db = null;
  }
}

export function isDbHealthy(): boolean {
  try {
    const result = getDb().prepare("SELECT 1").get();
    return result !== undefined;
  } catch {
    return false;
  }
}
```

- [ ] **Step 4: Implement drafts.ts storage**

Create `src/storage/drafts.ts`:

```typescript
import { randomUUID } from "node:crypto";
import { getDb } from "./db.js";
import type { Draft, ContentType, Visibility } from "../types/index.js";

interface CreateDraftInput {
  text: string;
  content_type: ContentType;
  media_paths: string[];
  poll_config: { question: string; options: string[]; duration_days: number } | null;
  visibility: Visibility;
  tags: string[];
}

interface UpdateDraftInput {
  text?: string;
  content_type?: ContentType;
  media_paths?: string[];
  poll_config?: { question: string; options: string[]; duration_days: number } | null;
  visibility?: Visibility;
  tags?: string[];
}

export function createDraft(input: CreateDraftInput): string {
  const id = randomUUID();
  const now = Date.now();
  const db = getDb();

  db.prepare(
    `INSERT INTO drafts (id, text, content_type, media_paths, poll_config, visibility, tags, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.text,
    input.content_type,
    JSON.stringify(input.media_paths),
    input.poll_config ? JSON.stringify(input.poll_config) : null,
    input.visibility,
    JSON.stringify(input.tags),
    now,
    now
  );

  return id;
}

export function getDraftById(id: string): Draft | null {
  const db = getDb();
  const row = db.prepare("SELECT * FROM drafts WHERE id = ?").get(id) as Record<string, unknown> | undefined;

  if (!row) return null;

  return {
    id: row.id as string,
    text: row.text as string,
    content_type: row.content_type as ContentType,
    media_paths: JSON.parse(row.media_paths as string),
    poll_config: row.poll_config ? JSON.parse(row.poll_config as string) : null,
    visibility: row.visibility as Visibility,
    tags: JSON.parse(row.tags as string),
    created_at: row.created_at as number,
    updated_at: row.updated_at as number,
  };
}

export function listDrafts(tag?: string): Draft[] {
  const db = getDb();
  const rows = db.prepare("SELECT * FROM drafts ORDER BY updated_at DESC").all() as Record<string, unknown>[];

  const drafts = rows.map((row) => ({
    id: row.id as string,
    text: row.text as string,
    content_type: row.content_type as ContentType,
    media_paths: JSON.parse(row.media_paths as string),
    poll_config: row.poll_config ? JSON.parse(row.poll_config as string) : null,
    visibility: row.visibility as Visibility,
    tags: JSON.parse(row.tags as string),
    created_at: row.created_at as number,
    updated_at: row.updated_at as number,
  }));

  if (tag) {
    return drafts.filter((d) => d.tags.includes(tag));
  }

  return drafts;
}

export function updateDraft(id: string, input: UpdateDraftInput): boolean {
  const existing = getDraftById(id);
  if (!existing) return false;

  const db = getDb();
  const now = Date.now();

  db.prepare(
    `UPDATE drafts SET text = ?, content_type = ?, media_paths = ?, poll_config = ?, visibility = ?, tags = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    input.text ?? existing.text,
    input.content_type ?? existing.content_type,
    input.media_paths ? JSON.stringify(input.media_paths) : JSON.stringify(existing.media_paths),
    input.poll_config !== undefined
      ? input.poll_config ? JSON.stringify(input.poll_config) : null
      : existing.poll_config ? JSON.stringify(existing.poll_config) : null,
    input.visibility ?? existing.visibility,
    input.tags ? JSON.stringify(input.tags) : JSON.stringify(existing.tags),
    now,
    id
  );

  return true;
}

export function deleteDraft(id: string): boolean {
  const db = getDb();
  const result = db.prepare("DELETE FROM drafts WHERE id = ?").run(id);
  return result.changes > 0;
}
```

- [ ] **Step 5: Run draft tests to verify they pass**

Run: `npx vitest run tests/storage/drafts.test.ts`
Expected: All 5 tests PASS.

- [ ] **Step 6: Write failing tests for schedule storage**

Create `tests/storage/schedule.test.ts`:

```typescript
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { initDb, closeDb } from "../../src/storage/db.js";
import { createDraft } from "../../src/storage/drafts.js";
import {
  addSchedule,
  listSchedules,
  removeSchedule,
  getDueSchedules,
  updateScheduleStatus,
} from "../../src/storage/schedule.js";

describe("Schedule Storage", () => {
  let draftId: string;

  beforeEach(() => {
    initDb(":memory:");
    draftId = createDraft({
      text: "Scheduled post",
      content_type: "text",
      media_paths: [],
      poll_config: null,
      visibility: "PUBLIC",
      tags: [],
    });
  });

  afterEach(() => {
    closeDb();
  });

  it("adds and lists a schedule entry", () => {
    addSchedule(draftId, "2026-03-25T15:30:00+05:30");
    const list = listSchedules();
    expect(list).toHaveLength(1);
    expect(list[0].draft_id).toBe(draftId);
    expect(list[0].status).toBe("pending");
  });

  it("removes a schedule entry", () => {
    const id = addSchedule(draftId, "2026-03-25T15:30:00+05:30");
    removeSchedule(id);
    expect(listSchedules()).toHaveLength(0);
  });

  it("finds due schedules", () => {
    addSchedule(draftId, "2020-01-01T00:00:00+05:30"); // past = due
    const due = getDueSchedules();
    expect(due).toHaveLength(1);
  });

  it("updates schedule status", () => {
    const id = addSchedule(draftId, "2026-03-25T15:30:00+05:30");
    updateScheduleStatus(id, "published");
    const list = listSchedules();
    expect(list[0].status).toBe("published");
  });
});
```

- [ ] **Step 7: Implement schedule.ts storage**

Create `src/storage/schedule.ts`:

```typescript
import { randomUUID } from "node:crypto";
import { getDb } from "./db.js";
import type { ScheduledPost } from "../types/index.js";

export function addSchedule(draftId: string, scheduledFor: string): string {
  const id = randomUUID();
  const now = Date.now();
  const db = getDb();

  db.prepare(
    `INSERT INTO scheduled (id, draft_id, scheduled_for, status, created_at)
     VALUES (?, ?, ?, 'pending', ?)`
  ).run(id, draftId, scheduledFor, now);

  return id;
}

export function listSchedules(): ScheduledPost[] {
  const db = getDb();
  const rows = db
    .prepare("SELECT * FROM scheduled WHERE status != 'cancelled' ORDER BY scheduled_for ASC")
    .all() as Record<string, unknown>[];

  return rows.map((row) => ({
    id: row.id as string,
    draft_id: row.draft_id as string,
    scheduled_for: row.scheduled_for as string,
    status: row.status as ScheduledPost["status"],
    created_at: row.created_at as number,
  }));
}

export function removeSchedule(id: string): boolean {
  const db = getDb();
  const result = db.prepare("DELETE FROM scheduled WHERE id = ?").run(id);
  return result.changes > 0;
}

export function getDueSchedules(): ScheduledPost[] {
  const db = getDb();
  const now = new Date().toISOString();
  const rows = db
    .prepare("SELECT * FROM scheduled WHERE status = 'pending' AND scheduled_for <= ? ORDER BY scheduled_for ASC")
    .all(now) as Record<string, unknown>[];

  return rows.map((row) => ({
    id: row.id as string,
    draft_id: row.draft_id as string,
    scheduled_for: row.scheduled_for as string,
    status: row.status as ScheduledPost["status"],
    created_at: row.created_at as number,
  }));
}

export function updateScheduleStatus(id: string, status: ScheduledPost["status"]): boolean {
  const db = getDb();
  const result = db.prepare("UPDATE scheduled SET status = ? WHERE id = ?").run(status, id);
  return result.changes > 0;
}
```

- [ ] **Step 8: Run schedule tests**

Run: `npx vitest run tests/storage/schedule.test.ts`
Expected: All 4 tests PASS.

- [ ] **Step 9: Write failing tests for history storage**

Create `tests/storage/history.test.ts`:

```typescript
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { initDb, closeDb } from "../../src/storage/db.js";
import { insertHistory, listHistory } from "../../src/storage/history.js";

describe("History Storage", () => {
  beforeEach(() => {
    initDb(":memory:");
  });

  afterEach(() => {
    closeDb();
  });

  it("inserts and retrieves a history entry", () => {
    insertHistory({
      linkedin_post_id: "urn:li:share:123",
      text: "My post",
      content_type: "text",
      media_paths: [],
      visibility: "PUBLIC",
      draft_id: null,
    });
    const list = listHistory();
    expect(list).toHaveLength(1);
    expect(list[0].linkedin_post_id).toBe("urn:li:share:123");
  });

  it("filters by content type", () => {
    insertHistory({
      linkedin_post_id: "1",
      text: "Text post",
      content_type: "text",
      media_paths: [],
      visibility: "PUBLIC",
      draft_id: null,
    });
    insertHistory({
      linkedin_post_id: "2",
      text: "Image post",
      content_type: "image",
      media_paths: ["/path/to/img.jpg"],
      visibility: "PUBLIC",
      draft_id: null,
    });

    const images = listHistory({ content_type: "image" });
    expect(images).toHaveLength(1);
    expect(images[0].content_type).toBe("image");
  });

  it("respects limit parameter", () => {
    for (let i = 0; i < 5; i++) {
      insertHistory({
        linkedin_post_id: `post-${i}`,
        text: `Post ${i}`,
        content_type: "text",
        media_paths: [],
        visibility: "PUBLIC",
        draft_id: null,
      });
    }
    const limited = listHistory({ limit: 2 });
    expect(limited).toHaveLength(2);
  });
});
```

- [ ] **Step 10: Implement history.ts storage**

Create `src/storage/history.ts`:

```typescript
import { randomUUID } from "node:crypto";
import { getDb } from "./db.js";
import type { PostHistoryEntry, ContentType, Visibility } from "../types/index.js";

interface InsertHistoryInput {
  linkedin_post_id: string | null;
  text: string;
  content_type: ContentType;
  media_paths: string[];
  visibility: Visibility;
  draft_id: string | null;
}

interface ListHistoryFilters {
  content_type?: ContentType;
  from?: number; // timestamp
  to?: number; // timestamp
  limit?: number;
}

export function insertHistory(input: InsertHistoryInput): string {
  const id = randomUUID();
  const now = Date.now();
  const db = getDb();

  db.prepare(
    `INSERT INTO post_history (id, linkedin_post_id, text, content_type, media_paths, visibility, draft_id, published_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.linkedin_post_id,
    input.text,
    input.content_type,
    JSON.stringify(input.media_paths),
    input.visibility,
    input.draft_id,
    now
  );

  return id;
}

export function listHistory(filters: ListHistoryFilters = {}): PostHistoryEntry[] {
  const db = getDb();
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (filters.content_type) {
    conditions.push("content_type = ?");
    params.push(filters.content_type);
  }
  if (filters.from) {
    conditions.push("published_at >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    conditions.push("published_at <= ?");
    params.push(filters.to);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const limit = filters.limit || 20;

  const rows = db
    .prepare(`SELECT * FROM post_history ${where} ORDER BY published_at DESC LIMIT ?`)
    .all([...params, limit]) as Record<string, unknown>[];

  return rows.map((row) => ({
    id: row.id as string,
    linkedin_post_id: row.linkedin_post_id as string | null,
    text: row.text as string,
    content_type: row.content_type as ContentType,
    media_paths: JSON.parse(row.media_paths as string),
    visibility: row.visibility as Visibility,
    draft_id: row.draft_id as string | null,
    published_at: row.published_at as number,
  }));
}
```

- [ ] **Step 11: Run all storage tests**

Run: `npx vitest run tests/storage/`
Expected: All tests PASS (5 drafts + 4 schedule + 3 history = 12 tests).

- [ ] **Step 12: Commit**

```bash
git add -A
git commit -m "feat: SQLite storage layer — drafts, schedule, history with full CRUD"
```

---

## Task 3: Safety Middleware

**Files:**
- Create: `src/middleware/safety.ts`
- Test: `tests/middleware/safety.test.ts`

- [ ] **Step 1: Write failing safety middleware tests**

Create `tests/middleware/safety.test.ts`:

```typescript
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  TOOL_TIERS,
  createPendingAction,
  confirmAction,
  getPendingAction,
  type SafetyWrappedResult,
} from "../../src/middleware/safety.js";

describe("Safety Middleware", () => {
  describe("Tool tier classification", () => {
    it("classifies system tools", () => {
      expect(TOOL_TIERS.linkedin_auth).toBe("system");
      expect(TOOL_TIERS.linkedin_confirm).toBe("system");
    });

    it("classifies read-only tools", () => {
      expect(TOOL_TIERS.linkedin_status).toBe("read_only");
      expect(TOOL_TIERS.linkedin_drafts_list).toBe("read_only");
      expect(TOOL_TIERS.linkedin_drafts_get).toBe("read_only");
      expect(TOOL_TIERS.linkedin_posts_history).toBe("read_only");
      expect(TOOL_TIERS.linkedin_schedule_list).toBe("read_only");
    });

    it("classifies low-risk tools", () => {
      expect(TOOL_TIERS.linkedin_drafts_save).toBe("low_risk");
      expect(TOOL_TIERS.linkedin_drafts_delete).toBe("low_risk");
      expect(TOOL_TIERS.linkedin_schedule_add).toBe("low_risk");
      expect(TOOL_TIERS.linkedin_schedule_remove).toBe("low_risk");
      expect(TOOL_TIERS.linkedin_react).toBe("low_risk");
      expect(TOOL_TIERS.linkedin_comment).toBe("low_risk");
    });

    it("classifies high-risk tools", () => {
      expect(TOOL_TIERS.linkedin_post).toBe("high_risk");
      expect(TOOL_TIERS.linkedin_drafts_publish).toBe("high_risk");
      expect(TOOL_TIERS.linkedin_delete).toBe("high_risk");
    });
  });

  describe("Pending action lifecycle", () => {
    it("creates and retrieves a pending action", () => {
      const action = createPendingAction("linkedin_post", "high_risk", "POST IT", "Preview text", { text: "hello" });
      expect(action.id).toBeDefined();
      expect(getPendingAction(action.id)).not.toBeNull();
    });

    it("confirms with correct keyword and returns toolName", () => {
      const action = createPendingAction("linkedin_post", "high_risk", "POST IT", "Preview", { text: "hello" });
      const result = confirmAction(action.id, "POST IT");
      expect(result.success).toBe(true);
      expect(result.toolName).toBe("linkedin_post");
      expect(result.payload).toEqual({ text: "hello" });
    });

    it("rejects wrong keyword but keeps action pending", () => {
      const action = createPendingAction("linkedin_post", "high_risk", "POST IT", "Preview", { text: "hello" });
      const result = confirmAction(action.id, "wrong");
      expect(result.success).toBe(false);
      expect(result.error).toContain("POST IT");
      // Action should still be available for retry
      expect(getPendingAction(action.id)).not.toBeNull();
    });

    it("consumes action after successful confirmation", () => {
      const action = createPendingAction("linkedin_post", "high_risk", "POST IT", "Preview", { text: "hello" });
      confirmAction(action.id, "POST IT");
      expect(getPendingAction(action.id)).toBeNull();
    });

    it("rejects expired actions", () => {
      const action = createPendingAction("linkedin_post", "high_risk", "POST IT", "Preview", { text: "hello" });
      // Manually expire it
      const stored = getPendingAction(action.id)!;
      stored.expiresAt = Date.now() - 1000;
      const result = confirmAction(action.id, "POST IT");
      expect(result.success).toBe(false);
      expect(result.error).toContain("expired");
    });

    it("rejects non-existent action ID", () => {
      const result = confirmAction("nonexistent", "POST IT");
      expect(result.success).toBe(false);
    });
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/middleware/safety.test.ts`
Expected: FAIL — module doesn't exist.

- [ ] **Step 3: Implement safety middleware**

Create `src/middleware/safety.ts`:

```typescript
import { randomUUID } from "node:crypto";
import type { SafetyTier, PendingAction } from "../types/index.js";

export const TOOL_TIERS: Record<string, SafetyTier> = {
  // System
  linkedin_auth: "system",
  linkedin_confirm: "system",
  // Read-only
  linkedin_status: "read_only",
  linkedin_drafts_list: "read_only",
  linkedin_drafts_get: "read_only",
  linkedin_posts_history: "read_only",
  linkedin_schedule_list: "read_only",
  // Low-risk
  linkedin_drafts_save: "low_risk",
  linkedin_drafts_delete: "low_risk",
  linkedin_schedule_add: "low_risk",
  linkedin_schedule_remove: "low_risk",
  linkedin_react: "low_risk",
  linkedin_comment: "low_risk",
  // High-risk
  linkedin_post: "high_risk",
  linkedin_drafts_publish: "high_risk",
  linkedin_delete: "high_risk",
};

export const KEYWORDS: Record<string, string> = {
  linkedin_post: "POST IT",
  linkedin_drafts_publish: "POST IT",
  linkedin_delete: "DELETE IT",
};

const LOW_RISK_KEYWORD = "CONFIRM";
const EXPIRY_MS = 5 * 60 * 1000; // 5 minutes

// In-memory pending action store
const pendingActions = new Map<string, PendingAction>();

export function createPendingAction(
  toolName: string,
  tier: "low_risk" | "high_risk",
  requiredKeyword: string,
  preview: string,
  payload: Record<string, unknown>
): PendingAction {
  const now = Date.now();
  const action: PendingAction = {
    id: randomUUID(),
    toolName,
    tier,
    requiredKeyword,
    preview,
    payload,
    createdAt: now,
    expiresAt: now + EXPIRY_MS,
  };
  pendingActions.set(action.id, action);
  return action;
}

export function getPendingAction(id: string): PendingAction | null {
  return pendingActions.get(id) || null;
}

export interface ConfirmResult {
  success: boolean;
  toolName?: string;
  payload?: Record<string, unknown>;
  error?: string;
}

export function confirmAction(id: string, keyword: string): ConfirmResult {
  const action = pendingActions.get(id);

  if (!action) {
    return { success: false, error: "No pending action found with that ID. It may have expired or already been used." };
  }

  if (Date.now() > action.expiresAt) {
    pendingActions.delete(id);
    return { success: false, error: "This pending action has expired. Please re-invoke the original tool." };
  }

  if (keyword !== action.requiredKeyword) {
    return {
      success: false,
      error: `Wrong confirmation keyword. Expected "${action.requiredKeyword}", got "${keyword}". Action is still pending — try again with the correct keyword.`,
    };
  }

  // Consume the action
  pendingActions.delete(id);
  return { success: true, toolName: action.toolName, payload: action.payload };
}

export function getToolTier(toolName: string): SafetyTier {
  return TOOL_TIERS[toolName] || "high_risk"; // default to highest safety for unknown tools
}

export function getRequiredKeyword(toolName: string): string {
  return KEYWORDS[toolName] || LOW_RISK_KEYWORD;
}

export function cleanupExpired(): void {
  const now = Date.now();
  for (const [id, action] of pendingActions) {
    if (now > action.expiresAt) {
      pendingActions.delete(id);
    }
  }
}

export type SafetyWrappedResult = {
  type: "execute";
} | {
  type: "pending";
  pendingAction: PendingAction;
} | {
  type: "confirmed";
  payload: Record<string, unknown>;
} | {
  type: "rejected";
  error: string;
};
```

- [ ] **Step 4: Run safety middleware tests**

Run: `npx vitest run tests/middleware/safety.test.ts`
Expected: All 7 tests PASS.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: safety middleware — tier classification, pending actions, keyword confirmation"
```

---

## Task 4: API Client Layer

**Files:**
- Create: `src/api/client.ts`
- Create: `src/api/auth.ts`
- Create: `src/api/posts.ts`
- Create: `src/api/media.ts`
- Create: `src/api/comments.ts`
- Create: `src/api/reactions.ts`
- Create: `src/api/analytics.ts`
- Test: `tests/api/scope-gating.test.ts`

- [ ] **Step 1: Write failing scope gating tests**

Create `tests/api/scope-gating.test.ts`:

```typescript
import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock config before importing modules
vi.mock("../../src/config.js", () => ({
  getConfig: vi.fn(() => ({ scopes: ["openid", "profile", "w_member_social"], api_tier: "consumer" })),
  isConsumerTier: vi.fn(() => true),
}));

import { getComments, postComment } from "../../src/api/comments.js";
import { reactToPost } from "../../src/api/reactions.js";
import { getPostAnalytics, getFollowerStats } from "../../src/api/analytics.js";
import { isConsumerTier } from "../../src/config.js";

describe("Scope Gating — Consumer Tier", () => {
  it("blocks comments with upgrade message", async () => {
    const result = await getComments("some-post-id");
    expect(result.success).toBe(false);
    expect(result.error).toContain("Community Management API");
    expect(result.error).toContain("upgrade");
  });

  it("blocks posting comments with upgrade message", async () => {
    const result = await postComment("some-post-id", "Nice post!");
    expect(result.success).toBe(false);
    expect(result.error).toContain("Community Management API");
  });

  it("blocks reactions with upgrade message", async () => {
    const result = await reactToPost("some-post-id", "LIKE");
    expect(result.success).toBe(false);
    expect(result.error).toContain("Community Management API");
  });

  it("blocks analytics with upgrade message", async () => {
    const result = await getPostAnalytics("some-post-id");
    expect(result.success).toBe(false);
    expect(result.error).toContain("Community Management API");
  });

  it("blocks follower stats with upgrade message", async () => {
    const result = await getFollowerStats();
    expect(result.success).toBe(false);
    expect(result.error).toContain("Community Management API");
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/api/scope-gating.test.ts`
Expected: FAIL — modules don't exist.

- [ ] **Step 3: Implement base HTTP client**

Create `src/api/client.ts`:

```typescript
import type { ApiResult } from "../types/index.js";

const LINKEDIN_API = "https://api.linkedin.com";
const API_VERSION = "202601";

interface RequestOptions {
  method?: string;
  path: string;
  body?: unknown;
  accessToken: string;
  contentType?: string;
  rawBody?: Buffer;
}

export async function linkedinRequest<T = unknown>(options: RequestOptions): Promise<ApiResult<T>> {
  const { method = "GET", path, body, accessToken, contentType, rawBody } = options;

  const url = path.startsWith("http") ? path : `${LINKEDIN_API}${path}`;

  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    "LinkedIn-Version": API_VERSION,
    "X-Restli-Protocol-Version": "2.0.0",
  };

  if (contentType) {
    headers["Content-Type"] = contentType;
  } else if (body) {
    headers["Content-Type"] = "application/json";
  }

  try {
    const res = await fetch(url, {
      method,
      headers,
      body: rawBody || (body ? JSON.stringify(body) : undefined),
    });

    // Rate limiting
    if (res.status === 429) {
      const retryAfter = res.headers.get("retry-after") || "60";
      return {
        success: false,
        error: `Rate limited by LinkedIn. Try again in ${retryAfter} seconds.`,
      };
    }

    // Success
    if (res.status >= 200 && res.status < 300) {
      const postId = res.headers.get("x-restli-id");
      if (res.status === 201 || res.status === 204) {
        return { success: true, data: { postId } as unknown as T };
      }
      const data = await res.json().catch(() => ({}));
      return { success: true, data: data as T };
    }

    // Error
    const errorBody = await res.text().catch(() => "Unknown error");
    return {
      success: false,
      error: `LinkedIn API error ${res.status}: ${errorBody}`,
    };
  } catch (err) {
    return {
      success: false,
      error: `Network error: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export function scopeGatedError(feature: string, requiredScope: string): ApiResult {
  return {
    success: false,
    error: [
      `${feature} requires the Community Management API (scope: ${requiredScope}).`,
      "To upgrade:",
      "1. Register a LinkedIn Developer App under a business entity",
      "2. Apply for Community Management API at developer.linkedin.com",
      "3. Update ~/.linkedin-mcp/config.json with new scopes and api_tier",
      "4. Re-run linkedin_auth to get a new token with updated scopes",
    ].join("\n"),
  };
}
```

- [ ] **Step 4: Implement auth API (migrated from v1)**

Create `src/api/auth.ts`:

```typescript
import * as fs from "node:fs";
import * as path from "node:path";
import * as http from "node:http";

const TOKEN_FILE = path.join(process.env.HOME || "~", ".linkedin-mcp-tokens.json");

interface TokenData {
  access_token: string;
  expires_at: number;
  refresh_token?: string;
}

interface LinkedInProfile {
  sub: string;
  name: string;
  email?: string;
}

export function getStoredToken(): TokenData | null {
  try {
    if (!fs.existsSync(TOKEN_FILE)) return null;
    const data = JSON.parse(fs.readFileSync(TOKEN_FILE, "utf-8"));
    if (data.expires_at && Date.now() > data.expires_at) return null;
    return data;
  } catch {
    return null;
  }
}

function saveToken(token: TokenData): void {
  fs.writeFileSync(TOKEN_FILE, JSON.stringify(token, null, 2), { mode: 0o600 });
}

export async function startOAuthFlow(
  clientId: string,
  clientSecret: string,
  redirectUri: string
): Promise<string> {
  const scopes = "openid profile w_member_social";
  const state = Math.random().toString(36).substring(2);

  const authUrl =
    `https://www.linkedin.com/oauth/v2/authorization?` +
    `response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&scope=${encodeURIComponent(scopes)}&state=${state}`;

  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      if (!req.url?.startsWith("/callback")) return;

      const url = new URL(req.url, "http://localhost:8585");
      const code = url.searchParams.get("code");
      const error = url.searchParams.get("error");

      if (error || !code) {
        res.writeHead(400, { "Content-Type": "text/html" });
        res.end("<html><body><h1>Authorization failed</h1><p>You can close this tab.</p></body></html>");
        server.close();
        reject(new Error(`OAuth error: ${error || "no code received"}`));
        return;
      }

      try {
        const tokenResponse = await fetch("https://www.linkedin.com/oauth/v2/accessToken", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code,
            redirect_uri: redirectUri,
            client_id: clientId,
            client_secret: clientSecret,
          }),
        });

        const tokenData = await tokenResponse.json();

        if (!tokenData.access_token) {
          throw new Error(`Token exchange failed: ${JSON.stringify(tokenData)}`);
        }

        const token: TokenData = {
          access_token: tokenData.access_token,
          expires_at: Date.now() + tokenData.expires_in * 1000,
          refresh_token: tokenData.refresh_token,
        };

        saveToken(token);

        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(
          '<html><body style="font-family:system-ui;text-align:center;padding:60px">' +
          "<h1>Connected to LinkedIn!</h1>" +
          "<p>You can close this tab and go back to Claude Code.</p>" +
          "</body></html>"
        );

        server.close();
        resolve("Authentication successful! Token saved.");
      } catch (err) {
        res.writeHead(500, { "Content-Type": "text/html" });
        res.end("<html><body><h1>Error</h1><p>Token exchange failed.</p></body></html>");
        server.close();
        reject(err);
      }
    });

    server.listen(8585, () => {
      resolve(authUrl);
    });

    setTimeout(() => {
      server.close();
      reject(new Error("OAuth timed out after 2 minutes"));
    }, 120000);
  });
}

export async function getProfile(accessToken: string): Promise<LinkedInProfile> {
  const res = await fetch("https://api.linkedin.com/v2/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!res.ok) {
    throw new Error(`Failed to get profile: ${res.status} ${await res.text()}`);
  }

  return res.json() as Promise<LinkedInProfile>;
}
```

- [ ] **Step 5: Implement posts API**

Create `src/api/posts.ts`:

```typescript
import { linkedinRequest } from "./client.js";
import type { ApiResult } from "../types/index.js";

export async function createTextPost(
  accessToken: string,
  personUrn: string,
  text: string,
  visibility: string = "PUBLIC"
): Promise<ApiResult<{ postId: string }>> {
  return linkedinRequest({
    method: "POST",
    path: "/rest/posts",
    accessToken,
    body: {
      author: `urn:li:person:${personUrn}`,
      commentary: text,
      visibility,
      distribution: {
        feedDistribution: "MAIN_FEED",
        targetEntities: [],
        thirdPartyDistributionChannels: [],
      },
      lifecycleState: "PUBLISHED",
    },
  });
}

export async function createImagePost(
  accessToken: string,
  personUrn: string,
  text: string,
  imageUrn: string,
  visibility: string = "PUBLIC"
): Promise<ApiResult<{ postId: string }>> {
  return linkedinRequest({
    method: "POST",
    path: "/rest/posts",
    accessToken,
    body: {
      author: `urn:li:person:${personUrn}`,
      commentary: text,
      visibility,
      distribution: {
        feedDistribution: "MAIN_FEED",
        targetEntities: [],
        thirdPartyDistributionChannels: [],
      },
      lifecycleState: "PUBLISHED",
      content: {
        media: { title: "Image", id: imageUrn },
      },
    },
  });
}

export async function createMultiImagePost(
  accessToken: string,
  personUrn: string,
  text: string,
  imageUrns: string[],
  visibility: string = "PUBLIC"
): Promise<ApiResult<{ postId: string }>> {
  return linkedinRequest({
    method: "POST",
    path: "/rest/posts",
    accessToken,
    body: {
      author: `urn:li:person:${personUrn}`,
      commentary: text,
      visibility,
      distribution: {
        feedDistribution: "MAIN_FEED",
        targetEntities: [],
        thirdPartyDistributionChannels: [],
      },
      lifecycleState: "PUBLISHED",
      content: {
        multiImage: {
          images: imageUrns.map((urn) => ({ id: urn })),
        },
      },
    },
  });
}

export async function createDocumentPost(
  accessToken: string,
  personUrn: string,
  text: string,
  documentUrn: string,
  visibility: string = "PUBLIC"
): Promise<ApiResult<{ postId: string }>> {
  return linkedinRequest({
    method: "POST",
    path: "/rest/posts",
    accessToken,
    body: {
      author: `urn:li:person:${personUrn}`,
      commentary: text,
      visibility,
      distribution: {
        feedDistribution: "MAIN_FEED",
        targetEntities: [],
        thirdPartyDistributionChannels: [],
      },
      lifecycleState: "PUBLISHED",
      content: {
        media: { title: "Document", id: documentUrn },
      },
    },
  });
}

export async function createPollPost(
  accessToken: string,
  personUrn: string,
  text: string,
  question: string,
  options: string[],
  durationDays: number = 3,
  visibility: string = "PUBLIC"
): Promise<ApiResult<{ postId: string }>> {
  // Map duration to LinkedIn API enum
  const durationMap: Record<number, string> = {
    1: "ONE_DAY",
    3: "THREE_DAYS",
    7: "ONE_WEEK",
    14: "TWO_WEEKS",
  };

  return linkedinRequest({
    method: "POST",
    path: "/rest/posts",
    accessToken,
    body: {
      author: `urn:li:person:${personUrn}`,
      commentary: text,
      visibility,
      distribution: {
        feedDistribution: "MAIN_FEED",
        targetEntities: [],
        thirdPartyDistributionChannels: [],
      },
      lifecycleState: "PUBLISHED",
      content: {
        poll: {
          question,
          options: options.map((o) => ({ text: o })),
          settings: { duration: durationMap[durationDays] || "THREE_DAYS" },
        },
      },
    },
  });
}

export async function createVideoPost(
  accessToken: string,
  personUrn: string,
  text: string,
  videoUrn: string,
  visibility: string = "PUBLIC"
): Promise<ApiResult<{ postId: string }>> {
  return linkedinRequest({
    method: "POST",
    path: "/rest/posts",
    accessToken,
    body: {
      author: `urn:li:person:${personUrn}`,
      commentary: text,
      visibility,
      distribution: {
        feedDistribution: "MAIN_FEED",
        targetEntities: [],
        thirdPartyDistributionChannels: [],
      },
      lifecycleState: "PUBLISHED",
      content: {
        media: { title: "Video", id: videoUrn },
      },
    },
  });
}

export async function deletePost(
  accessToken: string,
  postId: string
): Promise<ApiResult> {
  return linkedinRequest({
    method: "DELETE",
    path: `/rest/posts/${postId}`,
    accessToken,
  });
}
```

- [ ] **Step 6: Implement media upload API**

Create `src/api/media.ts`:

```typescript
import * as fs from "node:fs";
import * as path from "node:path";
import { linkedinRequest } from "./client.js";
import type { ApiResult } from "../types/index.js";

const CONTENT_TYPE_MAP: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
};

interface MediaValidation {
  valid: boolean;
  error?: string;
  resolvedPath: string;
  contentType: string;
  sizeBytes: number;
}

export function resolvePath(filePath: string): string {
  return filePath.replace(/^~/, process.env.HOME || "");
}

export function validateMedia(
  filePath: string,
  allowedExts: string[],
  maxSizeBytes: number
): MediaValidation {
  const resolvedPath = resolvePath(filePath);
  const ext = path.extname(resolvedPath).toLowerCase();
  const contentType = CONTENT_TYPE_MAP[ext];

  if (!contentType || !allowedExts.includes(ext)) {
    return {
      valid: false,
      error: `Unsupported format: ${ext}. Allowed: ${allowedExts.join(", ")}`,
      resolvedPath,
      contentType: "",
      sizeBytes: 0,
    };
  }

  if (!fs.existsSync(resolvedPath)) {
    return {
      valid: false,
      error: `File not found: ${resolvedPath}`,
      resolvedPath,
      contentType,
      sizeBytes: 0,
    };
  }

  const stats = fs.statSync(resolvedPath);
  if (stats.size > maxSizeBytes) {
    const maxMB = Math.round(maxSizeBytes / 1024 / 1024);
    const actualMB = (stats.size / 1024 / 1024).toFixed(1);
    return {
      valid: false,
      error: `File too large: ${actualMB}MB (max ${maxMB}MB)`,
      resolvedPath,
      contentType,
      sizeBytes: stats.size,
    };
  }

  return { valid: true, resolvedPath, contentType, sizeBytes: stats.size };
}

export async function uploadImage(
  accessToken: string,
  personUrn: string,
  filePath: string
): Promise<ApiResult<{ imageUrn: string }>> {
  const validation = validateMedia(filePath, [".jpg", ".jpeg", ".png", ".gif"], 10 * 1024 * 1024);
  if (!validation.valid) {
    return { success: false, error: validation.error };
  }

  // Step 1: Initialize upload
  const initResult = await linkedinRequest<{ value: { uploadUrl: string; image: string } }>({
    method: "POST",
    path: "/rest/images?action=initializeUpload",
    accessToken,
    body: {
      initializeUploadRequest: {
        owner: `urn:li:person:${personUrn}`,
      },
    },
  });

  if (!initResult.success || !initResult.data) {
    return { success: false, error: `Image upload init failed: ${initResult.error}` };
  }

  const { uploadUrl, image: imageUrn } = initResult.data.value;

  // Step 2: Upload binary
  const imageBuffer = fs.readFileSync(validation.resolvedPath);
  const uploadResult = await linkedinRequest({
    method: "PUT",
    path: uploadUrl,
    accessToken,
    contentType: validation.contentType,
    rawBody: imageBuffer,
  });

  if (!uploadResult.success) {
    return { success: false, error: `Image upload failed: ${uploadResult.error}` };
  }

  return { success: true, data: { imageUrn } };
}

export async function uploadDocument(
  accessToken: string,
  personUrn: string,
  filePath: string
): Promise<ApiResult<{ documentUrn: string }>> {
  const validation = validateMedia(filePath, [".pdf"], 100 * 1024 * 1024);
  if (!validation.valid) {
    return { success: false, error: validation.error };
  }

  // Initialize document upload
  const initResult = await linkedinRequest<{ value: { uploadUrl: string; document: string } }>({
    method: "POST",
    path: "/rest/documents?action=initializeUpload",
    accessToken,
    body: {
      initializeUploadRequest: {
        owner: `urn:li:person:${personUrn}`,
      },
    },
  });

  if (!initResult.success || !initResult.data) {
    return { success: false, error: `Document upload init failed: ${initResult.error}` };
  }

  const { uploadUrl, document: documentUrn } = initResult.data.value;

  // Upload binary
  const docBuffer = fs.readFileSync(validation.resolvedPath);
  const uploadResult = await linkedinRequest({
    method: "PUT",
    path: uploadUrl,
    accessToken,
    contentType: validation.contentType,
    rawBody: docBuffer,
  });

  if (!uploadResult.success) {
    return { success: false, error: `Document upload failed: ${uploadResult.error}` };
  }

  return { success: true, data: { documentUrn } };
}

// Video upload uses a different chunked pipeline — placeholder for implementation
export async function uploadVideo(
  accessToken: string,
  personUrn: string,
  filePath: string
): Promise<ApiResult<{ videoUrn: string }>> {
  const validation = validateMedia(filePath, [".mp4", ".mov"], 200 * 1024 * 1024);
  if (!validation.valid) {
    return { success: false, error: validation.error };
  }

  // Step 1: Initialize video upload
  const fileSize = validation.sizeBytes;
  const initResult = await linkedinRequest<{ value: { uploadUrl: string; video: string } }>({
    method: "POST",
    path: "/rest/videos?action=initializeUpload",
    accessToken,
    body: {
      initializeUploadRequest: {
        owner: `urn:li:person:${personUrn}`,
        fileSizeBytes: fileSize,
      },
    },
  });

  if (!initResult.success || !initResult.data) {
    return { success: false, error: `Video upload init failed: ${initResult.error}` };
  }

  const { uploadUrl, video: videoUrn } = initResult.data.value;

  // Step 2: Upload binary (single-part for files under 200MB)
  const videoBuffer = fs.readFileSync(validation.resolvedPath);
  const uploadResult = await linkedinRequest({
    method: "PUT",
    path: uploadUrl,
    accessToken,
    contentType: validation.contentType,
    rawBody: videoBuffer,
  });

  if (!uploadResult.success) {
    return { success: false, error: `Video upload failed: ${uploadResult.error}` };
  }

  return { success: true, data: { videoUrn } };
}
```

- [ ] **Step 7: Implement scope-gated shells (comments, reactions, analytics)**

Create `src/api/comments.ts`:

```typescript
import { isConsumerTier } from "../config.js";
import { scopeGatedError } from "./client.js";
import type { ApiResult } from "../types/index.js";

export async function getComments(postId: string): Promise<ApiResult> {
  if (isConsumerTier()) {
    return scopeGatedError("Reading comments", "r_member_social");
  }
  // Community Management implementation would go here
  return { success: false, error: "Not implemented yet — waiting for API tier upgrade." };
}

export async function postComment(postId: string, text: string): Promise<ApiResult> {
  if (isConsumerTier()) {
    return scopeGatedError("Posting comments", "r_member_social");
  }
  return { success: false, error: "Not implemented yet — waiting for API tier upgrade." };
}
```

Create `src/api/reactions.ts`:

```typescript
import { isConsumerTier } from "../config.js";
import { scopeGatedError } from "./client.js";
import type { ApiResult } from "../types/index.js";

export async function reactToPost(postId: string, reactionType: string): Promise<ApiResult> {
  if (isConsumerTier()) {
    return scopeGatedError("Reactions", "r_member_social");
  }
  return { success: false, error: "Not implemented yet — waiting for API tier upgrade." };
}
```

Create `src/api/analytics.ts`:

```typescript
import { isConsumerTier } from "../config.js";
import { scopeGatedError } from "./client.js";
import type { ApiResult } from "../types/index.js";

export async function getPostAnalytics(postId: string): Promise<ApiResult> {
  if (isConsumerTier()) {
    return scopeGatedError("Post analytics", "r_member_social");
  }
  return { success: false, error: "Not implemented yet — waiting for API tier upgrade." };
}

export async function getFollowerStats(): Promise<ApiResult> {
  if (isConsumerTier()) {
    return scopeGatedError("Follower statistics", "r_member_social");
  }
  return { success: false, error: "Not implemented yet — waiting for API tier upgrade." };
}
```

- [ ] **Step 8: Run scope gating tests**

Run: `npx vitest run tests/api/scope-gating.test.ts`
Expected: All 5 tests PASS.

- [ ] **Step 9: Commit**

```bash
git add -A
git commit -m "feat: API client layer — base client, auth, posts, media, scope-gated shells"
```

---

## Task 5: Tool Handlers

**Files:**
- Create: `src/tools/auth.ts`
- Create: `src/tools/status.ts`
- Create: `src/tools/publishing.ts`
- Create: `src/tools/drafts.ts`
- Create: `src/tools/scheduling.ts`
- Create: `src/tools/comments.ts`
- Create: `src/tools/reactions.ts`
- Test: `tests/tools/publishing.test.ts`

- [ ] **Step 1: Write failing publishing tests (media validation + draft flag)**

Create `tests/tools/publishing.test.ts`:

```typescript
import { describe, it, expect, beforeEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { validatePublishInput } from "../../src/tools/publishing.js";

describe("Publishing — Input Validation", () => {
  const tmpDir = path.join(os.tmpdir(), "linkedin-mcp-test");

  beforeEach(() => {
    if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
  });

  it("validates text-only post", () => {
    const result = validatePublishInput({ text: "Hello!", content_type: "text", visibility: "PUBLIC" });
    expect(result.valid).toBe(true);
  });

  it("rejects empty text", () => {
    const result = validatePublishInput({ text: "", content_type: "text", visibility: "PUBLIC" });
    expect(result.valid).toBe(false);
    expect(result.error).toContain("text");
  });

  it("rejects text over 3000 chars", () => {
    const result = validatePublishInput({ text: "x".repeat(3001), content_type: "text", visibility: "PUBLIC" });
    expect(result.valid).toBe(false);
  });

  it("rejects image post with missing file", () => {
    const result = validatePublishInput({
      text: "Hello!",
      content_type: "image",
      media_paths: ["/nonexistent/file.jpg"],
      visibility: "PUBLIC",
    });
    expect(result.valid).toBe(false);
    expect(result.error).toContain("not found");
  });

  it("rejects image post with wrong format", () => {
    const txtFile = path.join(tmpDir, "test.txt");
    fs.writeFileSync(txtFile, "not an image");
    const result = validatePublishInput({
      text: "Hello!",
      content_type: "image",
      media_paths: [txtFile],
      visibility: "PUBLIC",
    });
    expect(result.valid).toBe(false);
    expect(result.error).toContain("Unsupported");
  });

  it("validates poll with correct options", () => {
    const result = validatePublishInput({
      text: "What do you think?",
      content_type: "poll",
      poll_question: "Best language?",
      poll_options: ["TypeScript", "Python", "Rust"],
      poll_duration_days: 3,
      visibility: "PUBLIC",
    });
    expect(result.valid).toBe(true);
  });

  it("rejects poll with less than 2 options", () => {
    const result = validatePublishInput({
      text: "What do you think?",
      content_type: "poll",
      poll_question: "Best language?",
      poll_options: ["TypeScript"],
      poll_duration_days: 3,
      visibility: "PUBLIC",
    });
    expect(result.valid).toBe(false);
  });

  it("rejects multi_image with more than 20 files", () => {
    const result = validatePublishInput({
      text: "Gallery",
      content_type: "multi_image",
      media_paths: Array(21).fill("/some/path.jpg"),
      visibility: "PUBLIC",
    });
    expect(result.valid).toBe(false);
    expect(result.error).toContain("20");
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/tools/publishing.test.ts`
Expected: FAIL — module doesn't exist.

- [ ] **Step 3: Implement tool handlers — auth.ts**

Create `src/tools/auth.ts`:

```typescript
import { getStoredToken, startOAuthFlow, getProfile } from "../api/auth.js";
import type { ToolResult } from "../types/index.js";

const CLIENT_ID = process.env.LINKEDIN_CLIENT_ID;
const CLIENT_SECRET = process.env.LINKEDIN_CLIENT_SECRET;
const REDIRECT_URI = "http://localhost:8585/callback";

export async function handleAuth(): Promise<ToolResult> {
  if (!CLIENT_ID || !CLIENT_SECRET) {
    return {
      content: [{
        type: "text",
        text: "Error: LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET environment variables are not set.",
      }],
    };
  }

  const existingToken = getStoredToken();
  if (existingToken) {
    try {
      const profile = await getProfile(existingToken.access_token);
      return {
        content: [{
          type: "text",
          text: `Already authenticated as ${profile.name}. Token is valid.`,
        }],
      };
    } catch {
      // Token invalid, proceed with new auth
    }
  }

  try {
    const authUrl = await startOAuthFlow(CLIENT_ID, CLIENT_SECRET, REDIRECT_URI);
    if (authUrl.startsWith("http")) {
      return {
        content: [{
          type: "text",
          text: `Please open this URL in your browser to authorize LinkedIn:\n\n${authUrl}\n\nWaiting for authorization... (callback server on port 8585)`,
        }],
      };
    }
    return { content: [{ type: "text", text: authUrl }] };
  } catch (err) {
    return {
      content: [{
        type: "text",
        text: `Authentication failed: ${err instanceof Error ? err.message : String(err)}`,
      }],
    };
  }
}
```

- [ ] **Step 4: Implement tool handlers — status.ts**

Create `src/tools/status.ts`:

```typescript
import { getStoredToken, getProfile } from "../api/auth.js";
import { isDbHealthy } from "../storage/db.js";
import { getDueSchedules } from "../storage/schedule.js";
import type { ToolResult } from "../types/index.js";

export async function handleStatus(): Promise<ToolResult> {
  const lines: string[] = [];

  // Auth status
  const token = getStoredToken();
  if (!token) {
    lines.push("LinkedIn: Not connected. Run linkedin_auth to connect.");
  } else {
    try {
      const profile = await getProfile(token.access_token);
      const expiresIn = Math.round((token.expires_at - Date.now()) / 1000 / 60 / 60 / 24);
      lines.push(`LinkedIn: Connected as ${profile.name} (token expires in ${expiresIn} days)`);
    } catch {
      lines.push("LinkedIn: Token exists but is invalid or expired. Run linkedin_auth to reconnect.");
    }
  }

  // DB health
  const dbOk = isDbHealthy();
  lines.push(`Database: ${dbOk ? "Healthy" : "Error — check ~/.linkedin-mcp/data.db"}`);

  // Due schedules
  try {
    const due = getDueSchedules();
    if (due.length > 0) {
      lines.push(`\nScheduled posts due: ${due.length}. Use linkedin_schedule_list to review and publish.`);
    }
  } catch {
    // Storage not initialized yet, skip
  }

  return { content: [{ type: "text", text: lines.join("\n") }] };
}
```

- [ ] **Step 5: Implement tool handlers — publishing.ts**

Create `src/tools/publishing.ts`:

```typescript
import * as fs from "node:fs";
import * as path from "node:path";
import { getStoredToken, getProfile } from "../api/auth.js";
import { createTextPost, createImagePost, createMultiImagePost, createDocumentPost, createVideoPost, createPollPost, deletePost } from "../api/posts.js";
import { handleDraftsSave, handleDraftsDelete } from "./drafts.js";
import { handleScheduleAdd, handleScheduleRemove } from "./scheduling.js";
import { handleComment } from "./comments.js";
import { handleReact } from "./reactions.js";
import { uploadImage, uploadDocument, uploadVideo, resolvePath, validateMedia } from "../api/media.js";
import { createPendingAction, confirmAction, getRequiredKeyword } from "../middleware/safety.js";
import { createDraft } from "../storage/drafts.js";
import { getDraftById } from "../storage/drafts.js";
import { insertHistory } from "../storage/history.js";
import { listHistory } from "../storage/history.js";
import { updateScheduleStatus } from "../storage/schedule.js";
import { listSchedules } from "../storage/schedule.js";
import type { ToolResult, ContentType, Visibility } from "../types/index.js";

interface PublishInput {
  text: string;
  content_type: ContentType;
  media_paths?: string[];
  poll_question?: string;
  poll_options?: string[];
  poll_duration_days?: number;
  visibility: Visibility;
  draft?: boolean;
}

interface ValidationResult {
  valid: boolean;
  error?: string;
}

export function validatePublishInput(input: PublishInput): ValidationResult {
  // Text validation
  if (!input.text || input.text.length === 0) {
    return { valid: false, error: "Post text cannot be empty." };
  }
  if (input.text.length > 3000) {
    return { valid: false, error: `Post text is ${input.text.length} chars (max 3000).` };
  }

  // Media validation by content type
  if (input.content_type === "image") {
    if (!input.media_paths || input.media_paths.length !== 1) {
      return { valid: false, error: "Image post requires exactly 1 media path." };
    }
    const v = validateMedia(input.media_paths[0], [".jpg", ".jpeg", ".png", ".gif"], 10 * 1024 * 1024);
    if (!v.valid) return { valid: false, error: v.error };
  }

  if (input.content_type === "multi_image") {
    if (!input.media_paths || input.media_paths.length === 0) {
      return { valid: false, error: "Multi-image post requires at least 1 media path." };
    }
    if (input.media_paths.length > 20) {
      return { valid: false, error: `Too many images: ${input.media_paths.length} (max 20).` };
    }
    for (const p of input.media_paths) {
      const v = validateMedia(p, [".jpg", ".jpeg", ".png", ".gif"], 10 * 1024 * 1024);
      if (!v.valid) return { valid: false, error: v.error };
    }
  }

  if (input.content_type === "document") {
    if (!input.media_paths || input.media_paths.length !== 1) {
      return { valid: false, error: "Document post requires exactly 1 PDF path." };
    }
    const v = validateMedia(input.media_paths[0], [".pdf"], 100 * 1024 * 1024);
    if (!v.valid) return { valid: false, error: v.error };
  }

  if (input.content_type === "video") {
    if (!input.media_paths || input.media_paths.length !== 1) {
      return { valid: false, error: "Video post requires exactly 1 video path." };
    }
    const v = validateMedia(input.media_paths[0], [".mp4", ".mov"], 200 * 1024 * 1024);
    if (!v.valid) return { valid: false, error: v.error };
  }

  if (input.content_type === "poll") {
    if (!input.poll_question) {
      return { valid: false, error: "Poll requires a question." };
    }
    if (!input.poll_options || input.poll_options.length < 2 || input.poll_options.length > 4) {
      return { valid: false, error: "Poll requires 2-4 options." };
    }
    const validDurations = [1, 3, 7, 14];
    if (input.poll_duration_days && !validDurations.includes(input.poll_duration_days)) {
      return { valid: false, error: `Invalid poll duration: ${input.poll_duration_days}. Use: ${validDurations.join(", ")}` };
    }
  }

  return { valid: true };
}

function buildPreview(input: PublishInput): string {
  const lines: string[] = ["--- PUBLISH PREVIEW ---"];
  lines.push(`Text (${input.text.length} chars):`);
  lines.push(`  ${input.text}`);
  lines.push("");
  lines.push(`Format: ${input.content_type}`);

  if (input.media_paths && input.media_paths.length > 0) {
    for (const p of input.media_paths) {
      const resolved = resolvePath(p);
      try {
        const size = (fs.statSync(resolved).size / 1024 / 1024).toFixed(1);
        lines.push(`Media: ${p} (${size} MB)`);
      } catch {
        lines.push(`Media: ${p}`);
      }
    }
  }

  if (input.content_type === "poll") {
    lines.push(`Poll: "${input.poll_question}"`);
    lines.push(`Options: ${input.poll_options?.join(", ")}`);
    lines.push(`Duration: ${input.poll_duration_days || 3} days`);
  }

  lines.push(`Visibility: ${input.visibility}`);
  return lines.join("\n");
}

export async function handlePost(input: PublishInput): Promise<ToolResult> {
  // Draft shortcut — bypass safety, save locally
  if (input.draft) {
    const id = createDraft({
      text: input.text,
      content_type: input.content_type || "text",
      media_paths: input.media_paths || [],
      poll_config: input.content_type === "poll" && input.poll_question
        ? { question: input.poll_question, options: input.poll_options || [], duration_days: input.poll_duration_days || 3 }
        : null,
      visibility: input.visibility || "PUBLIC",
      tags: [],
    });
    return { content: [{ type: "text", text: `Draft saved. ID: ${id}` }] };
  }

  // Validate
  const validation = validatePublishInput(input);
  if (!validation.valid) {
    return { content: [{ type: "text", text: `Validation error: ${validation.error}` }] };
  }

  // Create pending action
  const preview = buildPreview(input);
  const keyword = getRequiredKeyword("linkedin_post");
  const action = createPendingAction("linkedin_post", "high_risk", keyword, preview, input as Record<string, unknown>);

  return {
    content: [{
      type: "text",
      text: `${preview}\n\nType "${keyword}" to publish.\nPending action expires in 5 minutes.\nID: ${action.id}`,
    }],
  };
}

export async function handleDraftsPublish(draftId: string): Promise<ToolResult> {
  const draft = getDraftById(draftId);
  if (!draft) {
    return { content: [{ type: "text", text: `Draft not found: ${draftId}` }] };
  }

  const input: PublishInput = {
    text: draft.text,
    content_type: draft.content_type,
    media_paths: draft.media_paths,
    poll_question: draft.poll_config?.question,
    poll_options: draft.poll_config?.options,
    poll_duration_days: draft.poll_config?.duration_days,
    visibility: draft.visibility,
  };

  // Validate media at publish time
  const validation = validatePublishInput(input);
  if (!validation.valid) {
    return { content: [{ type: "text", text: `Validation error: ${validation.error}` }] };
  }

  const preview = buildPreview(input);
  const keyword = getRequiredKeyword("linkedin_drafts_publish");
  const payload = { ...input, draft_id: draftId } as Record<string, unknown>;
  const action = createPendingAction("linkedin_drafts_publish", "high_risk", keyword, preview, payload);

  return {
    content: [{
      type: "text",
      text: `${preview}\n\n(Publishing from draft: ${draftId})\nType "${keyword}" to publish.\nPending action expires in 5 minutes.\nID: ${action.id}`,
    }],
  };
}

export async function handleDelete(postId: string): Promise<ToolResult> {
  // Look up in history for preview context
  const history = listHistory({ limit: 100 });
  const entry = history.find((h) => h.linkedin_post_id === postId);

  const preview = [
    "--- DELETE PREVIEW ---",
    `Post ID: ${postId}`,
    entry ? `Published: ${new Date(entry.published_at).toISOString()}` : "",
    entry ? `Text preview: "${entry.text.substring(0, 100)}..."` : "",
  ].filter(Boolean).join("\n");

  const keyword = getRequiredKeyword("linkedin_delete");
  const action = createPendingAction("linkedin_delete", "high_risk", keyword, preview, { post_id: postId });

  return {
    content: [{
      type: "text",
      text: `${preview}\n\nType "${keyword}" to permanently delete.\nPending action expires in 5 minutes.\nID: ${action.id}`,
    }],
  };
}

export async function handleConfirm(pendingActionId: string, confirmation: string): Promise<ToolResult> {
  const result = confirmAction(pendingActionId, confirmation);

  if (!result.success) {
    return { content: [{ type: "text", text: result.error || "Confirmation failed." }] };
  }

  const payload = result.payload!;
  const toolName = result.toolName!;

  try {
    // ─── LOW-RISK TOOL DISPATCH ───
    // These tools don't touch LinkedIn API, just local storage
    switch (toolName) {
      case "linkedin_drafts_save":
        return handleDraftsSaveFromPayload(payload);
      case "linkedin_drafts_delete":
        return handleDraftsDeleteFromPayload(payload);
      case "linkedin_schedule_add":
        return handleScheduleAddFromPayload(payload);
      case "linkedin_schedule_remove":
        return handleScheduleRemoveFromPayload(payload);
      case "linkedin_react":
        return await handleReactFromPayload(payload);
      case "linkedin_comment":
        return await handleCommentFromPayload(payload);
    }

    // ─── HIGH-RISK TOOL DISPATCH ───
    // These tools require LinkedIn API auth
    const token = getStoredToken();
    if (!token) {
      return { content: [{ type: "text", text: "Not authenticated. Run linkedin_auth first." }] };
    }

    const profile = await getProfile(token.access_token);
    const personUrn = profile.sub;
    const accessToken = token.access_token;

    // Delete
    if (toolName === "linkedin_delete") {
      const delResult = await deletePost(accessToken, payload.post_id as string);
      if (delResult.success) {
        return { content: [{ type: "text", text: `Post deleted: ${payload.post_id}` }] };
      }
      return { content: [{ type: "text", text: `Delete failed: ${delResult.error}` }] };
    }

    // Publish (linkedin_post or linkedin_drafts_publish)
    const contentType = (payload.content_type as string) || "text";
    const text = payload.text as string;
    const visibility = (payload.visibility as string) || "PUBLIC";
    const mediaPaths = (payload.media_paths as string[]) || [];
    let postResult;

    switch (contentType) {
      case "text":
        postResult = await createTextPost(accessToken, personUrn, text, visibility);
        break;

      case "image": {
        const upload = await uploadImage(accessToken, personUrn, mediaPaths[0]);
        if (!upload.success) return { content: [{ type: "text", text: `Upload failed: ${upload.error}` }] };
        postResult = await createImagePost(accessToken, personUrn, text, upload.data!.imageUrn, visibility);
        break;
      }

      case "multi_image": {
        const urns: string[] = [];
        for (const p of mediaPaths) {
          const upload = await uploadImage(accessToken, personUrn, p);
          if (!upload.success) return { content: [{ type: "text", text: `Upload failed for ${p}: ${upload.error}` }] };
          urns.push(upload.data!.imageUrn);
        }
        postResult = await createMultiImagePost(accessToken, personUrn, text, urns, visibility);
        break;
      }

      case "document": {
        const upload = await uploadDocument(accessToken, personUrn, mediaPaths[0]);
        if (!upload.success) return { content: [{ type: "text", text: `Upload failed: ${upload.error}` }] };
        postResult = await createDocumentPost(accessToken, personUrn, text, upload.data!.documentUrn, visibility);
        break;
      }

      case "video": {
        const upload = await uploadVideo(accessToken, personUrn, mediaPaths[0]);
        if (!upload.success) return { content: [{ type: "text", text: `Upload failed: ${upload.error}` }] };
        postResult = await createVideoPost(accessToken, personUrn, text, upload.data!.videoUrn, visibility);
        break;
      }

      case "poll":
        postResult = await createPollPost(
          accessToken, personUrn, text,
          payload.poll_question as string,
          payload.poll_options as string[],
          (payload.poll_duration_days as number) || 3,
          visibility
        );
        break;

      default:
        return { content: [{ type: "text", text: `Unknown content type: ${contentType}` }] };
    }

    if (postResult.success) {
      const postId = (postResult.data as Record<string, unknown>)?.postId as string || "unknown";

      // Record in history
      insertHistory({
        linkedin_post_id: postId,
        text,
        content_type: contentType as ContentType,
        media_paths: mediaPaths,
        visibility: visibility as Visibility,
        draft_id: (payload.draft_id as string) || null,
      });

      // Update schedule if this was from a draft
      if (payload.draft_id) {
        const schedules = listSchedules();
        const match = schedules.find((s) => s.draft_id === payload.draft_id);
        if (match) {
          updateScheduleStatus(match.id, "published");
        }
      }

      return {
        content: [{
          type: "text",
          text: `Post published successfully to ${profile.name}'s LinkedIn profile!\nPost ID: ${postId}`,
        }],
      };
    }

    return { content: [{ type: "text", text: `Post failed: ${postResult.error}` }] };
  } catch (err) {
    return {
      content: [{
        type: "text",
        text: `Error: ${err instanceof Error ? err.message : String(err)}`,
      }],
    };
  }
}

// ─── Low-risk dispatch helpers ───
// These unwrap the payload and call the appropriate handler

function handleDraftsSaveFromPayload(payload: Record<string, unknown>): ToolResult {
  return handleDraftsSave(payload as Parameters<typeof handleDraftsSave>[0]);
}

function handleDraftsDeleteFromPayload(payload: Record<string, unknown>): ToolResult {
  return handleDraftsDelete(payload.id as string);
}

function handleScheduleAddFromPayload(payload: Record<string, unknown>): ToolResult {
  return handleScheduleAdd(payload.draft_id as string, payload.scheduled_for as string);
}

function handleScheduleRemoveFromPayload(payload: Record<string, unknown>): ToolResult {
  return handleScheduleRemove(payload.id as string);
}

async function handleReactFromPayload(payload: Record<string, unknown>): Promise<ToolResult> {
  return handleReact(payload.post_id as string, payload.reaction_type as string);
}

async function handleCommentFromPayload(payload: Record<string, unknown>): Promise<ToolResult> {
  return handleComment(payload.post_id as string, payload.text as string);
}
```

- [ ] **Step 6: Implement tool handlers — drafts.ts**

Create `src/tools/drafts.ts`:

```typescript
import {
  createDraft,
  getDraftById,
  listDrafts,
  updateDraft,
  deleteDraft,
} from "../storage/drafts.js";
import type { ToolResult, ContentType, Visibility } from "../types/index.js";

export function handleDraftsSave(input: {
  id?: string;
  text: string;
  content_type?: ContentType;
  media_paths?: string[];
  poll_question?: string;
  poll_options?: string[];
  poll_duration_days?: number;
  visibility?: Visibility;
  tags?: string[];
}): ToolResult {
  try {
    if (input.id) {
      const updated = updateDraft(input.id, {
        text: input.text,
        content_type: input.content_type,
        media_paths: input.media_paths,
        poll_config: input.poll_question
          ? { question: input.poll_question, options: input.poll_options || [], duration_days: input.poll_duration_days || 3 }
          : undefined,
        visibility: input.visibility,
        tags: input.tags,
      });
      if (!updated) return { content: [{ type: "text", text: `Draft not found: ${input.id}` }] };
      return { content: [{ type: "text", text: `Draft updated: ${input.id}` }] };
    }

    const id = createDraft({
      text: input.text,
      content_type: input.content_type || "text",
      media_paths: input.media_paths || [],
      poll_config: input.poll_question
        ? { question: input.poll_question, options: input.poll_options || [], duration_days: input.poll_duration_days || 3 }
        : null,
      visibility: input.visibility || "PUBLIC",
      tags: input.tags || [],
    });
    return { content: [{ type: "text", text: `Draft created: ${id}` }] };
  } catch (err) {
    return { content: [{ type: "text", text: `Storage error: ${err instanceof Error ? err.message : String(err)}` }] };
  }
}

export function handleDraftsList(tag?: string): ToolResult {
  try {
    const drafts = listDrafts(tag);
    if (drafts.length === 0) {
      return { content: [{ type: "text", text: tag ? `No drafts with tag "${tag}".` : "No drafts saved." }] };
    }

    const lines = drafts.map((d) => {
      const preview = d.text.substring(0, 80) + (d.text.length > 80 ? "..." : "");
      const tags = d.tags.length > 0 ? ` [${d.tags.join(", ")}]` : "";
      return `- ${d.id} (${d.content_type})${tags}\n  "${preview}"`;
    });

    return { content: [{ type: "text", text: `Drafts (${drafts.length}):\n\n${lines.join("\n\n")}` }] };
  } catch (err) {
    return { content: [{ type: "text", text: `Storage error: ${err instanceof Error ? err.message : String(err)}` }] };
  }
}

export function handleDraftsGet(id: string): ToolResult {
  try {
    const draft = getDraftById(id);
    if (!draft) return { content: [{ type: "text", text: `Draft not found: ${id}` }] };

    const lines = [
      `ID: ${draft.id}`,
      `Type: ${draft.content_type}`,
      `Visibility: ${draft.visibility}`,
      `Tags: ${draft.tags.length > 0 ? draft.tags.join(", ") : "(none)"}`,
      `Created: ${new Date(draft.created_at).toISOString()}`,
      `Updated: ${new Date(draft.updated_at).toISOString()}`,
      "",
      "Text:",
      draft.text,
    ];

    if (draft.media_paths.length > 0) {
      lines.push("", "Media:", ...draft.media_paths.map((p) => `  ${p}`));
    }

    if (draft.poll_config) {
      lines.push("", `Poll: "${draft.poll_config.question}"`, `Options: ${draft.poll_config.options.join(", ")}`, `Duration: ${draft.poll_config.duration_days} days`);
    }

    return { content: [{ type: "text", text: lines.join("\n") }] };
  } catch (err) {
    return { content: [{ type: "text", text: `Storage error: ${err instanceof Error ? err.message : String(err)}` }] };
  }
}

export function handleDraftsDelete(id: string): ToolResult {
  try {
    const deleted = deleteDraft(id);
    if (!deleted) return { content: [{ type: "text", text: `Draft not found: ${id}` }] };
    return { content: [{ type: "text", text: `Draft deleted: ${id}` }] };
  } catch (err) {
    return { content: [{ type: "text", text: `Storage error: ${err instanceof Error ? err.message : String(err)}` }] };
  }
}
```

- [ ] **Step 7: Implement tool handlers — scheduling.ts**

Create `src/tools/scheduling.ts`:

```typescript
import { addSchedule, listSchedules, removeSchedule } from "../storage/schedule.js";
import { getDraftById } from "../storage/drafts.js";
import type { ToolResult } from "../types/index.js";

export function handleScheduleAdd(draftId: string, scheduledFor: string): ToolResult {
  try {
    const draft = getDraftById(draftId);
    if (!draft) return { content: [{ type: "text", text: `Draft not found: ${draftId}` }] };

    const id = addSchedule(draftId, scheduledFor);
    const preview = draft.text.substring(0, 80) + (draft.text.length > 80 ? "..." : "");
    return {
      content: [{
        type: "text",
        text: `Scheduled for ${scheduledFor}\nDraft: "${preview}"\nSchedule ID: ${id}`,
      }],
    };
  } catch (err) {
    return { content: [{ type: "text", text: `Storage error: ${err instanceof Error ? err.message : String(err)}` }] };
  }
}

export function handleScheduleList(): ToolResult {
  try {
    const schedules = listSchedules();
    if (schedules.length === 0) {
      return { content: [{ type: "text", text: "No scheduled posts." }] };
    }

    const lines = schedules.map((s) => {
      const draft = getDraftById(s.draft_id);
      const preview = draft ? draft.text.substring(0, 60) + "..." : "(draft deleted)";
      return `- ${s.id} [${s.status}] ${s.scheduled_for}\n  "${preview}"`;
    });

    return { content: [{ type: "text", text: `Scheduled posts (${schedules.length}):\n\n${lines.join("\n\n")}` }] };
  } catch (err) {
    return { content: [{ type: "text", text: `Storage error: ${err instanceof Error ? err.message : String(err)}` }] };
  }
}

export function handleScheduleRemove(id: string): ToolResult {
  try {
    const removed = removeSchedule(id);
    if (!removed) return { content: [{ type: "text", text: `Schedule entry not found: ${id}` }] };
    return { content: [{ type: "text", text: `Schedule entry removed: ${id}` }] };
  } catch (err) {
    return { content: [{ type: "text", text: `Storage error: ${err instanceof Error ? err.message : String(err)}` }] };
  }
}
```

- [ ] **Step 8: Implement tool handlers — comments.ts and reactions.ts (scope-gated)**

Create `src/tools/comments.ts`:

```typescript
import { postComment } from "../api/comments.js";
import type { ToolResult } from "../types/index.js";

export async function handleComment(postId: string, text: string): Promise<ToolResult> {
  const result = await postComment(postId, text);
  if (!result.success) {
    return { content: [{ type: "text", text: result.error || "Failed to post comment." }] };
  }
  return { content: [{ type: "text", text: "Comment posted." }] };
}
```

Create `src/tools/reactions.ts`:

```typescript
import { reactToPost } from "../api/reactions.js";
import type { ToolResult } from "../types/index.js";

export async function handleReact(postId: string, reactionType: string): Promise<ToolResult> {
  const result = await reactToPost(postId, reactionType);
  if (!result.success) {
    return { content: [{ type: "text", text: result.error || "Failed to react." }] };
  }
  return { content: [{ type: "text", text: `Reacted with ${reactionType}.` }] };
}
```

- [ ] **Step 9: Run publishing tests**

Run: `npx vitest run tests/tools/publishing.test.ts`
Expected: All 8 tests PASS.

- [ ] **Step 10: Commit**

```bash
git add -A
git commit -m "feat: all 16 tool handlers — publishing, drafts, scheduling, comments, reactions"
```

---

## Task 6: Server Wiring (index.ts)

**Files:**
- Replace: `src/index.ts` (complete rewrite)
- Delete: `src/services/linkedin-api.ts`

- [ ] **Step 1: Rewrite index.ts — register all 16 tools**

Replace `src/index.ts` with the full server wiring. This file is thin — it only registers tools and connects them to handlers via the safety middleware.

```typescript
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import { initDb } from "./storage/db.js";
import { loadConfig } from "./config.js";
import { getToolTier, getRequiredKeyword, createPendingAction } from "./middleware/safety.js";

import { handleAuth } from "./tools/auth.js";
import { handleStatus } from "./tools/status.js";
import { handlePost, handleDraftsPublish, handleDelete, handleConfirm, validatePublishInput } from "./tools/publishing.js";
import { handleDraftsSave, handleDraftsList, handleDraftsGet, handleDraftsDelete } from "./tools/drafts.js";
import { handleScheduleAdd, handleScheduleList, handleScheduleRemove } from "./tools/scheduling.js";
import { handleComment } from "./tools/comments.js";
import { handleReact } from "./tools/reactions.js";
import { listHistory } from "./storage/history.js";

// Initialize storage and config
initDb();
loadConfig();

const server = new McpServer({
  name: "linkedin-mcp-server",
  version: "2.0.0",
});

// ─── SYSTEM TOOLS ───

server.registerTool("linkedin_auth", {
  title: "Authenticate with LinkedIn",
  description: "Start the LinkedIn OAuth flow.",
  inputSchema: {},
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
}, async () => handleAuth());

server.registerTool("linkedin_confirm", {
  title: "Confirm a pending action",
  description: "Confirm a pending action (publish, delete, etc.) with the required keyword.",
  inputSchema: {
    pending_action_id: z.string().describe("UUID of the pending action to confirm"),
    confirmation: z.string().describe('The exact keyword: "CONFIRM", "POST IT", or "DELETE IT"'),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
}, async ({ pending_action_id, confirmation }) => handleConfirm(pending_action_id, confirmation));

// ─── READ-ONLY TOOLS ───

server.registerTool("linkedin_status", {
  title: "Check LinkedIn Connection",
  description: "Check auth status, profile name, token expiry, DB health, and due scheduled posts.",
  inputSchema: {},
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
}, async () => handleStatus());

server.registerTool("linkedin_drafts_list", {
  title: "List Drafts",
  description: "List all saved drafts. Optionally filter by tag.",
  inputSchema: {
    tag: z.string().optional().describe("Filter by tag"),
  },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
}, async ({ tag }) => handleDraftsList(tag));

server.registerTool("linkedin_drafts_get", {
  title: "Get Draft",
  description: "Read a specific draft by ID.",
  inputSchema: {
    id: z.string().describe("Draft UUID"),
  },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
}, async ({ id }) => handleDraftsGet(id));

server.registerTool("linkedin_posts_history", {
  title: "Post History",
  description: "List published posts from local history.",
  inputSchema: {
    content_type: z.enum(["text", "image", "multi_image", "document", "video", "poll"]).optional().describe("Filter by content type"),
    from: z.number().optional().describe("Filter: published after this timestamp (ms)"),
    to: z.number().optional().describe("Filter: published before this timestamp (ms)"),
    limit: z.number().optional().describe("Max results (default 20)"),
  },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
}, async ({ content_type, from, to, limit }) => {
  try {
    const entries = listHistory({ content_type, from, to, limit });
    if (entries.length === 0) return { content: [{ type: "text" as const, text: "No post history." }] };
    const lines = entries.map((e) => {
      const date = new Date(e.published_at).toISOString().split("T")[0];
      const preview = e.text.substring(0, 80) + (e.text.length > 80 ? "..." : "");
      return `- [${date}] ${e.content_type} | ${e.linkedin_post_id || "no-id"}\n  "${preview}"`;
    });
    return { content: [{ type: "text" as const, text: `Post history (${entries.length}):\n\n${lines.join("\n\n")}` }] };
  } catch (err) {
    return { content: [{ type: "text" as const, text: `Error: ${err instanceof Error ? err.message : String(err)}` }] };
  }
});

server.registerTool("linkedin_schedule_list", {
  title: "List Scheduled Posts",
  description: "List all scheduled/queued posts.",
  inputSchema: {},
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
}, async () => handleScheduleList());

// ─── LOW-RISK TOOLS (require "CONFIRM") ───

server.registerTool("linkedin_drafts_save", {
  title: "Save Draft",
  description: 'Create or update a draft. Requires confirmation ("CONFIRM").',
  inputSchema: {
    id: z.string().optional().describe("If provided, updates existing draft"),
    text: z.string().min(1).max(3000).describe("Post text"),
    content_type: z.enum(["text", "image", "multi_image", "document", "video", "poll"]).optional().describe("Content type"),
    media_paths: z.array(z.string()).optional().describe("File paths for media"),
    poll_question: z.string().optional().describe("Poll question"),
    poll_options: z.array(z.string()).optional().describe("Poll options (2-4)"),
    poll_duration_days: z.number().optional().describe("Poll duration: 1, 3, 7, or 14"),
    visibility: z.enum(["PUBLIC", "CONNECTIONS"]).optional().describe("Post visibility"),
    tags: z.array(z.string()).optional().describe("Labels for filtering"),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
}, async (input) => {
  const preview = `Save draft: "${input.text.substring(0, 80)}..."`;
  const action = createPendingAction("linkedin_drafts_save", "low_risk", "CONFIRM", preview, input as Record<string, unknown>);
  return { content: [{ type: "text" as const, text: `${preview}\n\nType "CONFIRM" to save.\nID: ${action.id}` }] };
});

server.registerTool("linkedin_drafts_delete", {
  title: "Delete Draft",
  description: 'Delete a draft from local storage. Requires confirmation ("CONFIRM").',
  inputSchema: {
    id: z.string().describe("Draft UUID"),
  },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
}, async ({ id }) => {
  const preview = `Delete draft: ${id}`;
  const action = createPendingAction("linkedin_drafts_delete", "low_risk", "CONFIRM", preview, { id });
  return { content: [{ type: "text" as const, text: `${preview}\n\nType "CONFIRM" to delete.\nID: ${action.id}` }] };
});

server.registerTool("linkedin_schedule_add", {
  title: "Schedule Post",
  description: 'Add a draft to the scheduled queue. Requires confirmation ("CONFIRM").',
  inputSchema: {
    draft_id: z.string().describe("Draft UUID to schedule"),
    scheduled_for: z.string().describe('ISO 8601 datetime with timezone, e.g. "2026-03-23T15:30:00+05:30"'),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
}, async ({ draft_id, scheduled_for }) => {
  const preview = `Schedule draft ${draft_id} for ${scheduled_for}`;
  const action = createPendingAction("linkedin_schedule_add", "low_risk", "CONFIRM", preview, { draft_id, scheduled_for });
  return { content: [{ type: "text" as const, text: `${preview}\n\nType "CONFIRM" to schedule.\nID: ${action.id}` }] };
});

server.registerTool("linkedin_schedule_remove", {
  title: "Remove Scheduled Post",
  description: 'Remove a post from the schedule queue. Requires confirmation ("CONFIRM").',
  inputSchema: {
    id: z.string().describe("Schedule entry UUID"),
  },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
}, async ({ id }) => {
  const preview = `Remove schedule entry: ${id}`;
  const action = createPendingAction("linkedin_schedule_remove", "low_risk", "CONFIRM", preview, { id });
  return { content: [{ type: "text" as const, text: `${preview}\n\nType "CONFIRM" to remove.\nID: ${action.id}` }] };
});

server.registerTool("linkedin_react", {
  title: "React to Post",
  description: 'React to a LinkedIn post. Requires Community Management API. Confirmation: "CONFIRM".',
  inputSchema: {
    post_id: z.string().describe("LinkedIn post ID"),
    reaction_type: z.string().describe("Reaction type: LIKE, CELEBRATE, SUPPORT, LOVE, INSIGHTFUL, FUNNY"),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
}, async ({ post_id, reaction_type }) => {
  const preview = `React to ${post_id} with ${reaction_type}`;
  const action = createPendingAction("linkedin_react", "low_risk", "CONFIRM", preview, { post_id, reaction_type });
  return { content: [{ type: "text" as const, text: `${preview}\n\nType "CONFIRM" to react.\nID: ${action.id}` }] };
});

server.registerTool("linkedin_comment", {
  title: "Comment on Post",
  description: 'Comment on a LinkedIn post. Requires Community Management API. Confirmation: "CONFIRM".',
  inputSchema: {
    post_id: z.string().describe("LinkedIn post ID"),
    text: z.string().min(1).describe("Comment text"),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
}, async ({ post_id, text }) => {
  const preview = `Comment on ${post_id}: "${text.substring(0, 80)}..."`;
  const action = createPendingAction("linkedin_comment", "low_risk", "CONFIRM", preview, { post_id, text });
  return { content: [{ type: "text" as const, text: `${preview}\n\nType "CONFIRM" to comment.\nID: ${action.id}` }] };
});

// ─── HIGH-RISK TOOLS (require "POST IT" / "DELETE IT") ───

server.registerTool("linkedin_post", {
  title: "Post to LinkedIn",
  description: 'Publish a post to LinkedIn. Shows preview first, requires "POST IT" to publish. Use draft=true to save locally without publishing.',
  inputSchema: {
    text: z.string().min(1).max(3000).describe("Post text"),
    content_type: z.enum(["text", "image", "multi_image", "document", "video", "poll"]).optional().describe("Content type"),
    media_paths: z.array(z.string()).optional().describe("Absolute file paths for media"),
    poll_question: z.string().optional().describe("Poll question"),
    poll_options: z.array(z.string()).optional().describe("Poll options (2-4)"),
    poll_duration_days: z.number().optional().describe("Poll duration: 1, 3, 7, or 14"),
    visibility: z.enum(["PUBLIC", "CONNECTIONS"]).optional().describe("Post visibility"),
    draft: z.boolean().optional().describe("Save as draft instead of publishing"),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
}, async (input) => handlePost({
  text: input.text,
  content_type: input.content_type || "text",
  media_paths: input.media_paths,
  poll_question: input.poll_question,
  poll_options: input.poll_options,
  poll_duration_days: input.poll_duration_days,
  visibility: input.visibility || "PUBLIC",
  draft: input.draft,
}));

server.registerTool("linkedin_drafts_publish", {
  title: "Publish Draft",
  description: 'Publish an existing draft to LinkedIn. Shows preview first, requires "POST IT" to publish.',
  inputSchema: {
    draft_id: z.string().describe("UUID of the draft to publish"),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
}, async ({ draft_id }) => handleDraftsPublish(draft_id));

server.registerTool("linkedin_delete", {
  title: "Delete LinkedIn Post",
  description: 'Delete a published post from LinkedIn. Shows preview first, requires "DELETE IT" to confirm.',
  inputSchema: {
    post_id: z.string().describe("LinkedIn post ID"),
  },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
}, async ({ post_id }) => handleDelete(post_id));

// ─── START SERVER ───

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("Server failed to start:", err);
  process.exit(1);
});
```

- [ ] **Step 2: Delete old service file**

```bash
rm src/services/linkedin-api.ts
rmdir src/services 2>/dev/null || true
```

- [ ] **Step 3: Build and verify compilation**

```bash
npm run build
```

Expected: No TypeScript errors. `dist/` contains compiled output.

- [ ] **Step 4: Commit**

```bash
git add -A
git commit -m "feat: server wiring — all 16 tools registered, v1 service file removed"
```

---

## Task 7: Run All Tests & Final Verification

**Files:** No new files.

- [ ] **Step 1: Run the full test suite**

```bash
npx vitest run
```

Expected: All tests pass (safety middleware + storage + publishing validation + scope gating).

- [ ] **Step 2: Build the project**

```bash
npm run build
```

Expected: Clean compilation, no errors.

- [ ] **Step 3: Verify the server starts**

```bash
echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0.0"}}}' | timeout 5 node dist/index.js 2>/dev/null || true
```

Expected: Server responds with capabilities listing all 16 tools.

- [ ] **Step 4: Commit final state**

```bash
git add -A
git commit -m "chore: all tests passing, build clean, server verified"
```

---

## Task 8: Manual Integration Testing

This task is done manually by the user. Checklist:

- [ ] Restart the MCP server in Claude Code
- [ ] Run `linkedin_status` — verify auth + DB health + no schedule reminders
- [ ] Create a draft with `linkedin_post` + `draft: true`
- [ ] List drafts with `linkedin_drafts_list`
- [ ] Schedule a draft with `linkedin_schedule_add`
- [ ] Publish a text post with `linkedin_post` → verify preview → confirm with "POST IT"
- [ ] Verify post appears on LinkedIn
- [ ] Check `linkedin_posts_history` shows the published post
- [ ] Try `linkedin_react` → verify scope-gated upgrade message
- [ ] Try wrong keyword → verify rejection
- [ ] Try publishing → let pending action expire → verify expiry message
