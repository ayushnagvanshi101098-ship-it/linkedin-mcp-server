# LinkedIn MCP v2.1 — Phase 1 (Hygiene) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Harden the LinkedIn MCP API client (token refresh, rate-limit backoff), introduce a DB migration system, and add pre-publish `linkedin_lint` + `linkedin_preview` tools enforcing Ayush's voice rules.

**Architecture:** Changes are additive — new files under `src/lint/`, `src/storage/migrations/`, plus surgical edits to `src/api/client.ts` and `src/middleware/safety.ts`. Lint is pure data + pure functions; preview is pure formatting. Publishing tools get a pre-flight gate that calls lint.

**Tech Stack:** TypeScript (Node 20), better-sqlite3, vitest. Existing patterns: ApiResult type, zod schemas in tool handlers, `:memory:` DB in tests.

**Spec:** `docs/superpowers/specs/2026-04-20-mcp-improvements-design.md` (Phase 1 section)

---

## File Structure

**Create:**
- `src/lint/rules.ts` — rule definitions (pure data)
- `src/lint/linter.ts` — runs rules against text
- `src/tools/lint.ts` — MCP tool handler
- `src/tools/preview.ts` — MCP tool handler + renderer
- `src/storage/migrate.ts` — migration runner
- `src/storage/migrations/001_initial.sql`
- `src/storage/migrations/002_scheduler_retries.sql`
- `src/storage/migrations/003_post_metadata.sql`
- `tests/lint/rules.test.ts`
- `tests/lint/linter.test.ts`
- `tests/tools/preview.test.ts`
- `tests/storage/migrate.test.ts`

**Modify:**
- `src/api/client.ts` — add token refresh + backoff
- `src/api/auth.ts` — add `refreshAccessToken()`
- `src/storage/db.ts` — invoke migration runner
- `src/middleware/safety.ts` — add `"OVERRIDE LINT"` keyword support
- `src/tools/publishing.ts` — pre-flight lint call
- `src/index.ts` — register `linkedin_lint`, `linkedin_preview`

---

## Task 1: Set up migration runner (scaffolding)

**Files:**
- Create: `src/storage/migrate.ts`
- Test: `tests/storage/migrate.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/storage/migrate.test.ts
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Database from "better-sqlite3";
import { runMigrations } from "../../src/storage/migrate.js";

describe("migration runner", () => {
  let db: Database.Database;

  beforeEach(() => { db = new Database(":memory:"); });
  afterEach(() => { db.close(); });

  it("creates schema_migrations table on first run", () => {
    runMigrations(db, []);
    const row = db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'"
    ).get();
    expect(row).toBeTruthy();
  });

  it("applies a migration and records version", () => {
    runMigrations(db, [
      { version: 1, sql: "CREATE TABLE foo (id INTEGER);" },
    ]);
    const applied = db.prepare(
      "SELECT version FROM schema_migrations"
    ).all() as { version: number }[];
    expect(applied).toEqual([{ version: 1 }]);
    const fooExists = db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='foo'"
    ).get();
    expect(fooExists).toBeTruthy();
  });

  it("skips already-applied migrations", () => {
    runMigrations(db, [{ version: 1, sql: "CREATE TABLE foo (id INTEGER);" }]);
    // Second run should not throw (CREATE TABLE would fail without IF NOT EXISTS)
    expect(() =>
      runMigrations(db, [{ version: 1, sql: "CREATE TABLE foo (id INTEGER);" }])
    ).not.toThrow();
  });

  it("applies migrations in version order", () => {
    runMigrations(db, [
      { version: 2, sql: "CREATE TABLE b (id INTEGER);" },
      { version: 1, sql: "CREATE TABLE a (id INTEGER);" },
    ]);
    const applied = db.prepare(
      "SELECT version FROM schema_migrations ORDER BY version"
    ).all() as { version: number }[];
    expect(applied.map(r => r.version)).toEqual([1, 2]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/storage/migrate.test.ts`
Expected: FAIL — `runMigrations` not found.

- [ ] **Step 3: Write minimal implementation**

```typescript
// src/storage/migrate.ts
import type Database from "better-sqlite3";

export interface Migration {
  version: number;
  sql: string;
}

export function runMigrations(db: Database.Database, migrations: Migration[]): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at INTEGER NOT NULL
    )
  `);

  const applied = new Set(
    (db.prepare("SELECT version FROM schema_migrations").all() as { version: number }[])
      .map(r => r.version)
  );

  const sorted = [...migrations].sort((a, b) => a.version - b.version);

  for (const migration of sorted) {
    if (applied.has(migration.version)) continue;
    const tx = db.transaction(() => {
      db.exec(migration.sql);
      db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)")
        .run(migration.version, Date.now());
    });
    tx();
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- tests/storage/migrate.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/storage/migrate.ts tests/storage/migrate.test.ts
git commit -m "feat(storage): add idempotent migration runner"
```

---

## Task 2: Migration files + wire into initDb

**Files:**
- Create: `src/storage/migrations/001_initial.sql`, `002_scheduler_retries.sql`, `003_post_metadata.sql`
- Modify: `src/storage/db.ts`
- Test: add case to `tests/storage/migrate.test.ts`

- [ ] **Step 1: Write migration SQL files**

`src/storage/migrations/001_initial.sql`:
```sql
CREATE TABLE IF NOT EXISTS drafts (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  content_type TEXT NOT NULL,
  media_paths TEXT NOT NULL DEFAULT '[]',
  poll_config TEXT,
  visibility TEXT NOT NULL DEFAULT 'PUBLIC',
  tags TEXT NOT NULL DEFAULT '[]',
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
  media_paths TEXT NOT NULL DEFAULT '[]',
  visibility TEXT NOT NULL DEFAULT 'PUBLIC',
  draft_id TEXT,
  published_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_scheduled_status_time
  ON scheduled(status, scheduled_for);

CREATE INDEX IF NOT EXISTS idx_post_history_published_at
  ON post_history(published_at);
```

`src/storage/migrations/002_scheduler_retries.sql`:
```sql
ALTER TABLE scheduled ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE scheduled ADD COLUMN last_error TEXT;
ALTER TABLE scheduled ADD COLUMN last_attempt_at INTEGER;
```

`src/storage/migrations/003_post_metadata.sql`:
```sql
ALTER TABLE post_history ADD COLUMN framework TEXT;
ALTER TABLE post_history ADD COLUMN pillar TEXT;
ALTER TABLE post_history ADD COLUMN persona TEXT;
ALTER TABLE post_history ADD COLUMN topic TEXT;
ALTER TABLE post_history ADD COLUMN hook_formula TEXT;
```

- [ ] **Step 2: Update `src/storage/db.ts` to load + run migrations**

Replace the `db.exec(\`CREATE TABLE ...\`)` block in `initDb()` with:

```typescript
// src/storage/db.ts — replace the inline CREATE TABLE block
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { runMigrations, type Migration } from "./migrate.js";

const DB_DIR = path.join(process.env.HOME || "~", ".linkedin-mcp");
const DB_PATH = path.join(DB_DIR, "data.db");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.join(__dirname, "migrations");

let db: Database.Database | null = null;

function loadMigrations(): Migration[] {
  if (!fs.existsSync(MIGRATIONS_DIR)) return [];
  const files = fs.readdirSync(MIGRATIONS_DIR)
    .filter(f => f.endsWith(".sql"))
    .sort();
  return files.map(f => {
    const match = f.match(/^(\d+)_/);
    if (!match) throw new Error(`Bad migration filename: ${f}`);
    return {
      version: parseInt(match[1], 10),
      sql: fs.readFileSync(path.join(MIGRATIONS_DIR, f), "utf-8"),
    };
  });
}

export function initDb(dbPath?: string): void {
  const targetPath = dbPath || DB_PATH;

  if (targetPath !== ":memory:") {
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  }

  db = new Database(targetPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");

  runMigrations(db, loadMigrations());
}

export function getDb(): Database.Database {
  if (!db) throw new Error("Database not initialized. Call initDb() first.");
  return db;
}

export function closeDb(): void {
  if (db) { db.close(); db = null; }
}

export function isDbHealthy(): boolean {
  try {
    if (!db) return false;
    db.prepare("SELECT 1").get();
    return true;
  } catch { return false; }
}
```

- [ ] **Step 3: Copy SQL migrations into `dist/` on build**

Update `package.json` `build` script:

```json
"build": "tsc && mkdir -p dist/storage/migrations && cp src/storage/migrations/*.sql dist/storage/migrations/"
```

- [ ] **Step 4: Run all tests — existing tests must still pass**

Run: `npm run build && npm test`
Expected: all existing tests PASS; migrations run inline against `:memory:` DBs without issue.

- [ ] **Step 5: Commit**

```bash
git add src/storage/migrations src/storage/db.ts package.json
git commit -m "feat(storage): migrate schema via versioned .sql files"
```

---

## Task 3: Lint rule definitions

**Files:**
- Create: `src/lint/rules.ts`, `src/lint/linter.ts`
- Test: `tests/lint/rules.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/lint/rules.test.ts
import { describe, it, expect } from "vitest";
import { runLint } from "../../src/lint/linter.js";

describe("lint rules", () => {
  describe("no_em_dash (blocking)", () => {
    it("flags em-dash character", () => {
      const result = runLint("This is a test — with an em-dash.");
      const v = result.violations.find(x => x.rule === "no_em_dash");
      expect(v).toBeDefined();
      expect(v!.severity).toBe("error");
      expect(result.passed).toBe(false);
    });

    it("passes clean text", () => {
      const result = runLint("This is a clean post. No issues here.");
      expect(result.violations.filter(v => v.severity === "error")).toHaveLength(0);
    });
  });

  describe("max_length (blocking)", () => {
    it("flags text over 3000 chars", () => {
      const result = runLint("a".repeat(3001));
      expect(result.violations.find(v => v.rule === "max_length")).toBeDefined();
      expect(result.passed).toBe(false);
    });

    it("allows exactly 3000 chars", () => {
      const result = runLint("a".repeat(3000));
      expect(result.violations.find(v => v.rule === "max_length")).toBeUndefined();
    });
  });

  describe("no_banned_phrases (blocking)", () => {
    it("flags default banned phrase", () => {
      const result = runLint("In today's fast-paced world, things happen.");
      expect(result.violations.find(v => v.rule === "no_banned_phrases")).toBeDefined();
    });
  });

  describe("hook_fold (advisory)", () => {
    it("warns when first 210 chars have no line break", () => {
      const result = runLint("a".repeat(220));
      const w = result.warnings.find(x => x.rule === "hook_fold");
      expect(w).toBeDefined();
      expect(w!.severity).toBe("warning");
    });

    it("passes when line break inside first 210 chars", () => {
      const result = runLint("Short hook.\n\nRest of the post here.");
      expect(result.warnings.find(v => v.rule === "hook_fold")).toBeUndefined();
    });
  });

  describe("repeat_flex (advisory)", () => {
    it("warns on 10,000+ images pattern", () => {
      const result = runLint("I've generated 10,000+ images this year.");
      expect(result.warnings.find(v => v.rule === "repeat_flex")).toBeDefined();
    });
  });

  describe("passed flag", () => {
    it("passed=true when no errors, even with warnings", () => {
      const result = runLint("a".repeat(220)); // only triggers hook_fold warning
      expect(result.passed).toBe(true);
      expect(result.warnings.length).toBeGreaterThan(0);
    });

    it("passed=false when any error", () => {
      const result = runLint("Post with — em-dash.");
      expect(result.passed).toBe(false);
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/lint/rules.test.ts`
Expected: FAIL — `runLint` not found.

- [ ] **Step 3: Write rules.ts (pure data)**

```typescript
// src/lint/rules.ts
export type Severity = "error" | "warning";

export interface Violation {
  rule: string;
  severity: Severity;
  excerpt: string;
  fix_hint: string;
}

export interface Rule {
  id: string;
  severity: Severity;
  check: (text: string) => Violation | null;
}

const BANNED_PHRASES = [
  "in today's fast-paced world",
  "in this digital age",
  "game-changer",
  "game changer",
  "at the end of the day",
  "move the needle",
];

const REPEAT_FLEX_PATTERNS: RegExp[] = [
  /\b10,?000\+?\s+(images?|videos?|posts?)/i,
  /\b100,?000\+?\s+(images?|videos?|posts?|followers?)/i,
];

export const RULES: Rule[] = [
  {
    id: "no_em_dash",
    severity: "error",
    check: (text) => {
      const idx = text.indexOf("\u2014");
      if (idx === -1) return null;
      const start = Math.max(0, idx - 20);
      const end = Math.min(text.length, idx + 21);
      return {
        rule: "no_em_dash",
        severity: "error",
        excerpt: text.slice(start, end),
        fix_hint: "Replace — with a period, a line break, or restructure the sentence.",
      };
    },
  },
  {
    id: "max_length",
    severity: "error",
    check: (text) => {
      if (text.length <= 3000) return null;
      return {
        rule: "max_length",
        severity: "error",
        excerpt: `Length: ${text.length}`,
        fix_hint: "LinkedIn caps posts at 3000 characters. Trim to fit.",
      };
    },
  },
  {
    id: "no_banned_phrases",
    severity: "error",
    check: (text) => {
      const lower = text.toLowerCase();
      for (const phrase of BANNED_PHRASES) {
        const idx = lower.indexOf(phrase);
        if (idx !== -1) {
          return {
            rule: "no_banned_phrases",
            severity: "error",
            excerpt: text.slice(Math.max(0, idx - 10), idx + phrase.length + 10),
            fix_hint: `Remove "${phrase}" — corporate cliché.`,
          };
        }
      }
      return null;
    },
  },
  {
    id: "hook_fold",
    severity: "warning",
    check: (text) => {
      const firstChunk = text.slice(0, 210);
      if (firstChunk.includes("\n")) return null;
      if (text.length < 210) return null;
      return {
        rule: "hook_fold",
        severity: "warning",
        excerpt: firstChunk.slice(0, 80) + "...",
        fix_hint: "Add a line break within the first 210 chars — that's where LinkedIn's 'see more' fold cuts on mobile.",
      };
    },
  },
  {
    id: "no_early_break",
    severity: "warning",
    check: (text) => {
      const lines = text.split("\n").filter(l => l.trim().length > 0);
      if (lines.length < 2) return null;
      if (lines[0].length < 120) return null;
      return {
        rule: "no_early_break",
        severity: "warning",
        excerpt: lines[0].slice(0, 80) + "...",
        fix_hint: "Break the opening line earlier — short first lines punch harder.",
      };
    },
  },
  {
    id: "repeat_flex",
    severity: "warning",
    check: (text) => {
      for (const pattern of REPEAT_FLEX_PATTERNS) {
        const match = text.match(pattern);
        if (match) {
          return {
            rule: "repeat_flex",
            severity: "warning",
            excerpt: match[0],
            fix_hint: "You've used this flex stat before. Signal experience through specificity instead.",
          };
        }
      }
      return null;
    },
  },
  {
    id: "dense_paragraph",
    severity: "warning",
    check: (text) => {
      const paragraphs = text.split(/\n\s*\n/);
      for (const p of paragraphs) {
        const lineCount = p.split("\n").length;
        if (lineCount > 4) {
          return {
            rule: "dense_paragraph",
            severity: "warning",
            excerpt: p.slice(0, 80) + "...",
            fix_hint: "Break this paragraph — 4+ lines without whitespace kills mobile readability.",
          };
        }
      }
      return null;
    },
  },
];
```

- [ ] **Step 4: Write linter.ts**

```typescript
// src/lint/linter.ts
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
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npm test -- tests/lint/rules.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/lint tests/lint
git commit -m "feat(lint): rules for em-dash, length, banned phrases, fold, flex, paragraph density"
```

---

## Task 4: `linkedin_lint` tool

**Files:**
- Create: `src/tools/lint.ts`
- Modify: `src/index.ts`

- [ ] **Step 1: Write the tool handler**

```typescript
// src/tools/lint.ts
import { runLint } from "../lint/linter.js";

export function handleLint(args: { text: string }): {
  content: { type: "text"; text: string }[];
} {
  const result = runLint(args.text);

  const lines: string[] = [];
  lines.push(result.passed ? "✓ Lint PASSED" : "✗ Lint FAILED");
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
```

- [ ] **Step 2: Register in `src/index.ts`**

Add near other tool registrations (e.g., after `linkedin_status`):

```typescript
import { handleLint } from "./tools/lint.js";

server.registerTool(
  "linkedin_lint",
  {
    title: "Lint a LinkedIn post draft",
    description:
      "Check post text against voice rules (em-dashes, banned phrases, length, fold, paragraph density). Returns errors (blocking) and warnings (advisory).",
    inputSchema: { text: z.string().min(1) },
    annotations: { readOnlyHint: true },
  },
  async (args) => handleLint(args)
);
```

- [ ] **Step 3: Build and smoke-test**

Run: `npm run build`
Expected: no TS errors.

Run manually (via Claude Code after restart) or with an ad-hoc script:
```bash
node -e "import('./dist/tools/lint.js').then(m => console.log(JSON.stringify(m.handleLint({text: 'Post with — em-dash.'}), null, 2)))"
```
Expected: JSON with `Lint FAILED` and `no_em_dash` violation.

- [ ] **Step 4: Commit**

```bash
git add src/tools/lint.ts src/index.ts
git commit -m "feat(tools): linkedin_lint MCP tool"
```

---

## Task 5: `linkedin_preview` tool

**Files:**
- Create: `src/tools/preview.ts`
- Test: `tests/tools/preview.test.ts`
- Modify: `src/index.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/tools/preview.test.ts
import { describe, it, expect } from "vitest";
import { renderPreview } from "../../src/tools/preview.js";

describe("renderPreview", () => {
  it("shows char and word count", () => {
    const out = renderPreview("Hello world.");
    expect(out).toContain("Chars: 12");
    expect(out).toContain("Words: 2");
  });

  it("marks the see-more fold at 210 chars", () => {
    const text = "a".repeat(250);
    const out = renderPreview(text);
    expect(out).toContain("…see more");
  });

  it("no fold marker for short posts", () => {
    const out = renderPreview("Short post.");
    expect(out).not.toContain("…see more");
  });

  it("preserves line breaks", () => {
    const out = renderPreview("Line 1.\n\nLine 2.");
    expect(out).toContain("Line 1.");
    expect(out).toContain("Line 2.");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/tools/preview.test.ts`
Expected: FAIL — `renderPreview` not found.

- [ ] **Step 3: Write implementation**

```typescript
// src/tools/preview.ts
const FOLD_CHARS = 210;

export function renderPreview(text: string): string {
  const chars = text.length;
  const words = text.trim().split(/\s+/).filter(w => w.length > 0).length;
  const readMinutes = Math.max(1, Math.round(words / 200));

  const lines: string[] = [];
  lines.push("┌─ LinkedIn feed preview ─────────────────────┐");
  lines.push("");

  if (chars > FOLD_CHARS) {
    const before = text.slice(0, FOLD_CHARS);
    const after = text.slice(FOLD_CHARS);
    lines.push(before);
    lines.push("────── …see more ──────");
    lines.push(after);
  } else {
    lines.push(text);
  }

  lines.push("");
  lines.push("└─────────────────────────────────────────────┘");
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- tests/tools/preview.test.ts`
Expected: PASS.

- [ ] **Step 5: Register in `src/index.ts`**

```typescript
import { handlePreview } from "./tools/preview.js";

server.registerTool(
  "linkedin_preview",
  {
    title: "Preview a LinkedIn post",
    description:
      "Renders a plain-text mockup of how the post will appear in the feed (see-more fold, char count, word count, read time).",
    inputSchema: { text: z.string().min(1) },
    annotations: { readOnlyHint: true },
  },
  async (args) => handlePreview(args)
);
```

- [ ] **Step 6: Commit**

```bash
git add src/tools/preview.ts tests/tools/preview.test.ts src/index.ts
git commit -m "feat(tools): linkedin_preview renders feed mockup with fold marker"
```

---

## Task 6: Token refresh in auth.ts

**Files:**
- Modify: `src/api/auth.ts`

- [ ] **Step 1: Add `refreshAccessToken()` to `src/api/auth.ts`**

Append to `src/api/auth.ts`:

```typescript
import { getConfig } from "../config.js";

export async function refreshAccessToken(
  refreshToken: string,
  clientId: string,
  clientSecret: string
): Promise<TokenData | null> {
  try {
    const res = await fetch("https://www.linkedin.com/oauth/v2/accessToken", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: clientId,
        client_secret: clientSecret,
      }),
    });

    if (!res.ok) return null;
    const data = await res.json() as {
      access_token?: string;
      expires_in?: number;
      refresh_token?: string;
    };
    if (!data.access_token || !data.expires_in) return null;

    const token: TokenData = {
      access_token: data.access_token,
      expires_at: Date.now() + data.expires_in * 1000,
      refresh_token: data.refresh_token || refreshToken,
    };
    saveToken(token);
    return token;
  } catch {
    return null;
  }
}
```

- [ ] **Step 2: Build**

Run: `npm run build`
Expected: no TS errors.

- [ ] **Step 3: Commit**

```bash
git add src/api/auth.ts
git commit -m "feat(auth): refreshAccessToken using stored refresh_token"
```

---

## Task 7: Client hardening (refresh + backoff)

**Files:**
- Modify: `src/api/client.ts`
- Test: `tests/api/client.test.ts` (new)

- [ ] **Step 1: Write the failing test**

```typescript
// tests/api/client.test.ts
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { linkedinRequest } from "../../src/api/client.js";

describe("linkedinRequest", () => {
  const originalFetch = global.fetch;
  afterEach(() => { global.fetch = originalFetch; vi.restoreAllMocks(); });

  it("returns success on 200", async () => {
    global.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 200 })
    );
    const r = await linkedinRequest({ url: "/test", accessToken: "t" });
    expect(r.success).toBe(true);
  });

  it("retries on 429 with backoff and eventually succeeds", async () => {
    const calls: number[] = [];
    global.fetch = vi.fn().mockImplementation(() => {
      calls.push(Date.now());
      if (calls.length < 3) {
        return Promise.resolve(new Response("rate limited", {
          status: 429,
          headers: { "retry-after": "0" },
        }));
      }
      return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    });

    const r = await linkedinRequest({ url: "/test", accessToken: "t" });
    expect(r.success).toBe(true);
    expect(calls.length).toBe(3);
  });

  it("gives up after 3 retries on 429", async () => {
    global.fetch = vi.fn().mockResolvedValue(
      new Response("rate limited", {
        status: 429,
        headers: { "retry-after": "0" },
      })
    );
    const r = await linkedinRequest({ url: "/test", accessToken: "t" });
    expect(r.success).toBe(false);
    expect(r.error).toContain("rate limit");
  });

  it("retries once on 500 and succeeds", async () => {
    let count = 0;
    global.fetch = vi.fn().mockImplementation(() => {
      count++;
      if (count === 1) return Promise.resolve(new Response("boom", { status: 500 }));
      return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    });
    const r = await linkedinRequest({ url: "/test", accessToken: "t" });
    expect(r.success).toBe(true);
    expect(count).toBe(2);
  });

  it("does not retry on 400", async () => {
    let count = 0;
    global.fetch = vi.fn().mockImplementation(() => {
      count++;
      return Promise.resolve(new Response("bad req", { status: 400 }));
    });
    const r = await linkedinRequest({ url: "/test", accessToken: "t" });
    expect(r.success).toBe(false);
    expect(count).toBe(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/api/client.test.ts`
Expected: FAIL — retry-on-429 test fails because current code returns immediately.

- [ ] **Step 3: Rewrite `src/api/client.ts` with backoff loop**

```typescript
// src/api/client.ts
import type { ApiResult } from "../types/index.js";

const LINKEDIN_API = "https://api.linkedin.com";
const MAX_RETRIES = 3;
const BASE_BACKOFF_MS = 1000;

export interface LinkedInRequestOptions {
  url: string;
  method?: "GET" | "POST" | "PUT" | "DELETE";
  accessToken: string;
  body?: Record<string, unknown>;
  rawBody?: Buffer;
  contentType?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

async function doFetch<T>(
  opts: LinkedInRequestOptions,
  accessToken: string
): Promise<{ status: number; result: ApiResult<T> | null; retryAfter?: number }> {
  const fullUrl = opts.url.startsWith("http") ? opts.url : `${LINKEDIN_API}${opts.url}`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    "LinkedIn-Version": "202601",
    "X-Restli-Protocol-Version": "2.0.0",
  };
  if (opts.rawBody) headers["Content-Type"] = opts.contentType || "application/octet-stream";
  else if (opts.body) headers["Content-Type"] = "application/json";

  const res = await fetch(fullUrl, {
    method: opts.method || "GET",
    headers,
    body: opts.rawBody
      ? new Uint8Array(opts.rawBody)
      : opts.body ? JSON.stringify(opts.body) : undefined,
  });

  if (res.status === 429) {
    const retryAfter = parseInt(res.headers.get("retry-after") || "0", 10);
    return { status: 429, result: null, retryAfter };
  }

  if (res.status >= 500) {
    return { status: res.status, result: null };
  }

  if (res.status >= 200 && res.status < 300) {
    if (res.status === 201) {
      const restliId = res.headers.get("x-restli-id");
      let data: T | undefined;
      try {
        const text = await res.text();
        data = text ? (JSON.parse(text) as T) : undefined;
      } catch { /* empty body OK */ }
      return { status: res.status, result: { success: true, data: (data || { id: restliId }) as T } };
    }
    if (res.status === 204) return { status: 204, result: { success: true } };
    try {
      const data = (await res.json()) as T;
      return { status: res.status, result: { success: true, data } };
    } catch {
      return { status: res.status, result: { success: true } };
    }
  }

  // 4xx other than 429 — don't retry
  const errorBody = await res.text();
  return {
    status: res.status,
    result: { success: false, error: `LinkedIn API error ${res.status}: ${errorBody}` },
  };
}

export async function linkedinRequest<T = unknown>(
  options: LinkedInRequestOptions
): Promise<ApiResult<T>> {
  let accessToken = options.accessToken;
  let refreshed = false;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const { status, result, retryAfter } = await doFetch<T>(options, accessToken);

      // 401: try refresh once
      if (status === 401 && !refreshed) {
        const newToken = await tryRefresh();
        if (newToken) {
          accessToken = newToken;
          refreshed = true;
          continue;
        }
        return { success: false, error: "Session expired. Run linkedin_auth." };
      }

      // Retryable: 429, 5xx
      if (status === 429 || status >= 500) {
        if (attempt >= MAX_RETRIES) {
          return {
            success: false,
            error: status === 429
              ? `LinkedIn API rate limit hit after ${MAX_RETRIES} retries.`
              : `LinkedIn API error ${status} after ${MAX_RETRIES} retries.`,
          };
        }
        const delay = retryAfter != null && retryAfter > 0
          ? retryAfter * 1000
          : BASE_BACKOFF_MS * Math.pow(2, attempt);
        await sleep(delay);
        continue;
      }

      if (result) return result;
      return { success: false, error: `Unexpected status ${status}` };
    } catch (err) {
      if (attempt >= MAX_RETRIES) {
        return {
          success: false,
          error: `Network error: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
      await sleep(BASE_BACKOFF_MS * Math.pow(2, attempt));
    }
  }

  return { success: false, error: "Max retries exceeded" };
}

async function tryRefresh(): Promise<string | null> {
  const { getStoredToken, refreshAccessToken } = await import("./auth.js");
  const stored = getStoredToken();
  if (!stored?.refresh_token) return null;
  const clientId = process.env.LINKEDIN_CLIENT_ID;
  const clientSecret = process.env.LINKEDIN_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  const refreshed = await refreshAccessToken(stored.refresh_token, clientId, clientSecret);
  return refreshed?.access_token || null;
}

export function scopeGatedError(
  feature: string,
  requiredScope: string
): ApiResult {
  return {
    success: false,
    error: [
      `${feature} requires the Community Management API.`,
      ``,
      `Your app currently has Consumer-tier access, which only supports:`,
      `  - openid, profile, w_member_social`,
      ``,
      `To upgrade:`,
      `  1. Go to https://www.linkedin.com/developers/apps`,
      `  2. Select your app → Products tab`,
      `  3. Request access to "Community Management API"`,
      `  4. Once approved, add scope "${requiredScope}" to your app`,
      `  5. Update ~/.linkedin-mcp/config.json with api_tier: "community_management"`,
    ].join("\n"),
  };
}
```

Note: `getStoredToken` already handles token expiry by returning null; the refresh path kicks in on 401, which covers both expiry and revocation cases.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- tests/api/client.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Full test suite still green**

Run: `npm test`
Expected: all tests PASS.

- [ ] **Step 6: Commit**

```bash
git add src/api/client.ts tests/api/client.test.ts
git commit -m "feat(api): token auto-refresh on 401, exponential backoff on 429/5xx"
```

---

## Task 8: OVERRIDE LINT bypass in safety middleware

**Files:**
- Modify: `src/middleware/safety.ts`

- [ ] **Step 1: Add composite keyword support**

At the top of `src/middleware/safety.ts`, add a constant and update `confirmAction`:

```typescript
// Near KEYWORDS, add:
export const BYPASS_KEYWORD = "OVERRIDE LINT";
```

Update `confirmAction` signature + logic:

```typescript
export function confirmAction(id: string, keyword: string, bypassKeyword?: string): ConfirmResult {
  const action = pendingActions.get(id);

  if (!action) {
    return { success: false, error: `No pending action found with ID: ${id}` };
  }

  if (Date.now() > action.expiresAt) {
    pendingActions.delete(id);
    return { success: false, error: `Action has expired. Please try again.` };
  }

  if (keyword !== action.requiredKeyword) {
    return {
      success: false,
      error: `Wrong keyword. Expected "${action.requiredKeyword}" to confirm this action.`,
    };
  }

  // If the pending action requires bypass, verify it
  if (action.payload.bypass_lint === true) {
    if (bypassKeyword !== BYPASS_KEYWORD) {
      return {
        success: false,
        error: `This action has bypass_lint=true. Also provide "${BYPASS_KEYWORD}" as the bypass keyword.`,
      };
    }
  }

  pendingActions.delete(id);
  return {
    success: true,
    toolName: action.toolName,
    payload: action.payload,
  };
}
```

- [ ] **Step 2: Build and run tests**

Run: `npm run build && npm test`
Expected: all PASS (no existing test covered this yet — safe).

- [ ] **Step 3: Commit**

```bash
git add src/middleware/safety.ts
git commit -m "feat(safety): OVERRIDE LINT bypass keyword for intentional lint violations"
```

---

## Task 9: Pre-publish lint gate in publishing tool

**Files:**
- Modify: `src/tools/publishing.ts`, `src/index.ts`

- [ ] **Step 1: Modify `handlePost` in `src/tools/publishing.ts` to run lint pre-flight**

Add import at top of `src/tools/publishing.ts`:

```typescript
import { runLint } from "../lint/linter.js";
```

Find the start of `handlePost` (the function body where it receives `args` including text). Right after input validation and BEFORE `createPendingAction()`, add:

```typescript
// Pre-publish lint gate
const bypass = args.bypass_lint === true;
const lintResult = runLint(args.text);
if (!lintResult.passed && !bypass) {
  const summary = lintResult.violations.map(v =>
    `  - ${v.rule}: ${v.fix_hint} (excerpt: "${v.excerpt}")`
  ).join("\n");
  return {
    content: [{
      type: "text",
      text: [
        `Lint FAILED — post blocked.`,
        ``,
        `Errors:`,
        summary,
        ``,
        `Fix the errors and try again. To intentionally bypass, pass bypass_lint=true and confirm with both "POST IT" and "OVERRIDE LINT".`,
      ].join("\n"),
    }],
  };
}

// Surface warnings in the pending action preview
const warningText = lintResult.warnings.length
  ? "\n\nLint warnings:\n" + lintResult.warnings.map(w => `  - ${w.rule}: ${w.fix_hint}`).join("\n")
  : "";
```

Then in the `preview` string passed to `createPendingAction`, append `warningText`. And include `bypass_lint: bypass` in the payload:

```typescript
const action = createPendingAction(
  "linkedin_post",
  "high_risk",
  getRequiredKeyword("linkedin_post"),
  previewStr + warningText,  // existing previewStr var, append warnings
  { text: args.text, /* other existing fields */, bypass_lint: bypass },
);
```

Apply the **same changes** to `handleDraftsPublish` (use `draft.text` for lint input instead of `args.text`).

- [ ] **Step 2: Update the `linkedin_post` zod schema in `src/index.ts`**

Find `server.registerTool("linkedin_post", ...)` and add `bypass_lint: z.boolean().optional()` to its `inputSchema`. Same for `linkedin_drafts_publish`.

- [ ] **Step 3: Update `linkedin_confirm` tool to accept an optional bypass keyword**

In `src/index.ts`, find the `linkedin_confirm` registration. Update its schema and handler:

```typescript
server.registerTool(
  "linkedin_confirm",
  {
    title: "Confirm a pending action",
    description: "Confirm a pending action with the required keyword. If the action has bypass_lint=true, also pass bypass_keyword=\"OVERRIDE LINT\".",
    inputSchema: {
      id: z.string(),
      keyword: z.string(),
      bypass_keyword: z.string().optional(),
    },
    annotations: { readOnlyHint: false },
  },
  async (args) => handleConfirm(args)
);
```

Then in `src/tools/publishing.ts`, update `handleConfirm` to pass `bypass_keyword` to `confirmAction`:

```typescript
export function handleConfirm(args: { id: string; keyword: string; bypass_keyword?: string }) {
  const result = confirmAction(args.id, args.keyword, args.bypass_keyword);
  // ... existing dispatch logic based on result.toolName
}
```

- [ ] **Step 4: Run full test suite**

Run: `npm run build && npm test`
Expected: all existing tests PASS. Build succeeds.

- [ ] **Step 5: Manual smoke test**

Restart Claude Code so MCP picks up changes. Test:

1. `linkedin_post(text: "Post with — em-dash.")` → should return "Lint FAILED".
2. `linkedin_post(text: "Post with — em-dash.", bypass_lint: true)` → should return pending action ID requiring both "POST IT" and "OVERRIDE LINT".
3. `linkedin_post(text: "Clean post about something specific.\n\nSecond paragraph.")` → pending action, confirm with "POST IT" alone.

- [ ] **Step 6: Commit**

```bash
git add src/tools/publishing.ts src/index.ts
git commit -m "feat(publishing): block posts failing lint; require OVERRIDE LINT bypass"
```

---

## Task 10: Final verification

- [ ] **Step 1: Full test suite**

Run: `npm test`
Expected: all tests PASS, no skipped.

- [ ] **Step 2: Type check**

Run: `npm run build`
Expected: clean tsc output, dist/ populated, migrations copied.

- [ ] **Step 3: Fresh DB boot**

```bash
mv ~/.linkedin-mcp/data.db ~/.linkedin-mcp/data.db.bak 2>/dev/null
node dist/index.js &
sleep 2
kill %1
sqlite3 ~/.linkedin-mcp/data.db "SELECT version FROM schema_migrations;"
```
Expected: prints `1`, `2`, `3`.

- [ ] **Step 4: Restore original DB**

```bash
mv ~/.linkedin-mcp/data.db.bak ~/.linkedin-mcp/data.db 2>/dev/null
```
Note: If original DB existed, migrations 002+003 will `ALTER TABLE` it on next boot — this is the intended path, but verify by checking `.schema` after restart.

- [ ] **Step 5: Update README with new tools**

Add two rows to the tool table in `README.md`:

```markdown
| `linkedin_lint` | Check a draft against voice rules | Read-only |
| `linkedin_preview` | Render how the post will look in the feed | Read-only |
```

And a note under Setup:

```markdown
### Optional: Bypass lint

If you need to ship a post that fails lint (e.g., quoting someone with an em-dash), call `linkedin_post` with `bypass_lint: true` and confirm with BOTH keywords: `"POST IT"` and `"OVERRIDE LINT"`.
```

- [ ] **Step 6: Final commit**

```bash
git add README.md
git commit -m "docs: add linkedin_lint, linkedin_preview, OVERRIDE LINT bypass"
```

---

## Self-review results

- **Spec coverage:** Phase 1 sections 1.1-1.6 all mapped to tasks 7, 7, 1-2, 3-4, 5, 8-9 respectively. ✓
- **Placeholders:** Task 9 step 1 references `previewStr` as an existing variable in `handlePost` — the implementer should locate it (it's the string built for the existing `createPendingAction` preview). This is not a placeholder, it's pointing at existing code. ✓
- **Type consistency:** `Violation`, `LintResult`, `Migration` interfaces used consistently across rules.ts, linter.ts, lint.ts, migrate.ts. ✓
- **ALTER TABLE on existing DB:** Migrations 002 and 003 use bare `ALTER TABLE ADD COLUMN` which is idempotent via the `schema_migrations` version check — safe. ✓
