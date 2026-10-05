# LinkedIn MCP v2.1 — Hygiene, Scheduler, Strategy Loop

**Date:** 2026-04-20
**Scope:** Phase 1 (hygiene), Phase 2 (real scheduler), Phase 3 (strategy loop)
**Out of scope (future specs):** Engagement inbox, company page posting, carousel builder, draft versioning

---

## Goals

1. Protect against bad posts via pre-publish lint (voice rules from memory).
2. Make `linkedin_schedule_add` actually fire posts at the scheduled time.
3. Close the feedback loop: auto-log published posts, contradiction-check against theses, poll performance at 48hr.
4. Harden the API client (token auto-refresh, rate-limit backoff).
5. Introduce DB migrations so future schema changes are safe.

## Non-goals

- Replacing `linkedin/post_log.md`, `running_theses.md`, `narrative_arcs.md`, `performance_insights.md` with DB tables — these remain markdown, the MCP reads/appends.
- Replacing the existing `linkedin-post-writer` skill — this spec gives that skill machinery, not voice.
- Building analytics from scratch — Phase 3 scrapes via headless browser, not LinkedIn API.

---

## Architecture overview

```
┌─────────────────────────────────────────────────────────────┐
│  MCP stdio server (existing)                                │
│  src/index.ts → tools/* → api/* / integrations/* / storage/*│
└─────────────────────────────────────────────────────────────┘
         │
         │  writes to same SQLite DB
         ▼
┌─────────────────────────────────────────────────────────────┐
│  scheduler-run.js (NEW, separate entry point)               │
│  Invoked by launchd every 60s                               │
│  Reads due schedules → lint → publish → log                 │
└─────────────────────────────────────────────────────────────┘
         │
         │  reads/appends
         ▼
┌─────────────────────────────────────────────────────────────┐
│  Markdown integrations                                      │
│  ~/.claude/projects/.../linkedin/post_log.md                │
│  ~/.claude/projects/.../linkedin/running_theses.md          │
│  ~/.claude/projects/.../linkedin/narrative_arcs.md          │
│  ~/.claude/projects/.../linkedin/performance_insights.md    │
└─────────────────────────────────────────────────────────────┘
```

---

## Phase 1 — Hygiene

### 1.1 Token auto-refresh

**File:** `src/api/client.ts`, `src/api/auth.ts`

On any 401 response, `linkedinRequest()` will:
1. Call `refreshAccessToken()` using the stored `refresh_token`.
2. On success: persist new tokens, retry the original request once.
3. On failure: return actionable error `"Session expired. Run linkedin_auth."`.

Guard against refresh loops with a per-call flag (`_refreshed`).

### 1.2 Rate-limit backoff

On 429 or 5xx:
- Respect `Retry-After` header if present.
- Otherwise exponential backoff: 1s → 2s → 4s.
- Max 3 retries, then surface error.
- Never retry 4xx other than 401 and 429.

### 1.3 DB migration system

**New:** `src/storage/migrations/`

- `001_initial.sql` — captures current schema (drafts, scheduled, post_history)
- `002_scheduler_retries.sql` — adds `scheduled.last_error TEXT`, `scheduled.attempts INTEGER DEFAULT 0`, `scheduled.last_attempt_at INTEGER`
- `003_post_metadata.sql` — adds `post_history.framework TEXT`, `post_history.pillar TEXT`, `post_history.persona TEXT`, `post_history.topic TEXT`
- `004_performance.sql` — new `post_performance` table: `linkedin_post_id TEXT PRIMARY KEY`, `impressions INTEGER`, `likes INTEGER`, `comments INTEGER`, `reposts INTEGER`, `polled_at INTEGER`
- `005_perf_polls.sql` — new `scheduled_perf_polls` table: `id TEXT PRIMARY KEY`, `linkedin_post_id TEXT`, `scheduled_for INTEGER`, `status TEXT`, `attempts INTEGER DEFAULT 0`, `last_error TEXT`

**Runner:** `src/storage/migrate.ts` — tracks applied versions in `schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER)`. Idempotent. Called in `initDb()`.

### 1.4 `linkedin_lint` tool

**File:** `src/lint/rules.ts`, `src/lint/linter.ts`, `src/tools/lint.ts`

**Input:** `{ text: string, check_theses?: boolean }`
**Output:** `{ passed: boolean, violations: Violation[], warnings: Violation[] }`

**Violation shape:** `{ rule: string, severity: "error" | "warning", excerpt: string, fix_hint: string }`

**Blocking rules (`severity: "error"`):**

| Rule ID | Description | Source |
|---|---|---|
| `no_em_dash` | Detect `—` character anywhere in text | `feedback_no_em_dashes.md` |
| `max_length` | text > 3000 chars (LinkedIn hard cap) | LinkedIn |
| `no_banned_phrases` | Match against configurable list (starts with memory-derived phrases) | Memory |

**Advisory rules (`severity: "warning"`):**

| Rule ID | Description |
|---|---|
| `hook_fold` | First 210 chars (the see-more fold) contains no line break, or hook >210 chars |
| `no_early_break` | No line break in first 3 lines |
| `repeat_flex` | Contains `/\b10,?000\+?\s+(images\|videos)/i` or similar patterns from `feedback_no_repeat_stats.md` |
| `suspected_fabrication` | Specific numeric claims about work with no sourcing; regex heuristic |
| `dense_paragraph` | Any paragraph >4 lines after line-break expansion |

Rule set loaded from `src/lint/rules.ts` — pure data, easy to extend.

### 1.5 `linkedin_preview` tool

**Input:** `{ text: string }`
**Output:** Plain-text ASCII mock of the LinkedIn feed card with:
- See-more fold marked with `────── …see more ──────`
- Char count, word count, est. read time
- Line-break rendering matching LinkedIn's whitespace collapse rules

### 1.6 Bypass mechanism

For intentional rule violations (e.g., quoting someone with an em-dash):
- `linkedin_post` accepts optional `bypass_lint: true`
- When set, confirmation requires BOTH keywords: `"POST IT"` and `"OVERRIDE LINT"`

---

## Phase 2 — Real scheduler

### 2.1 Entry point

**File:** `src/scheduler-run.ts` (compiles to `dist/scheduler-run.js`)

```
main():
  initDb()
  loadConfig()
  due = getDueSchedules()
  for each schedule in due:
    draft = getDraftById(schedule.draft_id)
    if !draft: markFailed(schedule, "draft deleted")
    lintResult = lint(draft.text)
    if !lintResult.passed: markFailed(schedule, lintResult.violations)
    publishResult = publishDraft(draft)
    if publishResult.success:
      updateScheduleStatus(schedule.id, "published")
      insertHistory(...)
      appendToPostLog(...)
    else:
      incrementAttempts(schedule.id)
      if attempts >= 3: markFailed(...)
  cleanupExpired()
  process.exit(0)
```

Short-lived process. launchd handles cadence.

### 2.2 launchd agent

**File generated:** `~/Library/LaunchAgents/com.ayush.linkedin-mcp.plist`

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.ayush.linkedin-mcp</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/local/bin/node</string>
    <string>/Users/ayush.nagvanshi/linkedin-mcp-server/dist/scheduler-run.js</string>
  </array>
  <key>StartInterval</key><integer>60</integer>
  <key>StandardOutPath</key>
  <string>/Users/ayush.nagvanshi/.linkedin-mcp/scheduler.log</string>
  <key>StandardErrorPath</key>
  <string>/Users/ayush.nagvanshi/.linkedin-mcp/scheduler.err.log</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>LINKEDIN_CLIENT_ID</key><string>...</string>
    <key>LINKEDIN_CLIENT_SECRET</key><string>...</string>
  </dict>
</dict>
</plist>
```

Node path resolved via `which node` at install time. Env vars sourced from existing MCP config.

### 2.3 Scheduler tools

**`linkedin_scheduler_install`** — writes plist, runs `launchctl load`, tails first run.
**`linkedin_scheduler_status`** — returns: loaded Y/N, last run time (from log mtime), pending count, failed count with reasons.
**`linkedin_scheduler_uninstall`** — `launchctl unload`, removes plist.

### 2.4 Failure handling

- Each failed run increments `scheduled.attempts`.
- 3 attempts → status `failed`, `last_error` populated.
- Exponential gap between attempts enforced by checking `last_attempt_at` in `getDueSchedules()`.
- `linkedin_schedule_list` surfaces failed items with reasons.

---

## Phase 3 — Strategy loop

### 3.1 Markdown integrations

**File:** `src/integrations/post_log.ts`

- `appendToPostLog(entry)`: opens `~/.claude/projects/-Users-ayush-nagvanshi/linkedin/post_log.md`, appends a new row in the existing v2 format (date, topic, type, framework, hook formula, pillar, persona, post ID, Imp/Li/Co/Re as `—`).
- Format derived by reading existing file and matching its pattern — preserves whatever the user has.

**File:** `src/integrations/theses.ts`

- `checkContradictions(text)`: reads `running_theses.md` and `narrative_arcs.md`, tokenizes each thesis, computes keyword overlap against post text, returns top 3 matches ranked by overlap + inverse sentiment alignment (crude heuristic).
- Output: `{ thesis: string, overlap_score: number, contradiction_risk: "low"|"medium"|"high", excerpt: string }[]`

### 3.2 Modified `linkedin_post` / `linkedin_drafts_publish`

**New optional args:** `framework`, `pillar`, `persona`, `topic`, `hook_formula`

**New pre-publish flow (both tools):**

1. Run `lint(text)`. If `passed === false` AND `bypass_lint !== true`: reject.
2. Run `checkContradictions(text)`. Surface top matches in preview. Does NOT block — user sees it in the confirmation preview and still types `"POST IT"` to proceed.
3. On successful publish:
   - Insert `post_history` row with new metadata columns.
   - Call `appendToPostLog()`.
   - Schedule a 48hr perf poll (DB row in new `scheduled_perf_polls` table, picked up by scheduler-run).

### 3.3 `linkedin_perf_poll` tool

**File:** `src/integrations/scraper.ts`, `src/tools/perf.ts`

**Input:** `{ post_id: string }`
**Output:** `{ impressions, likes, comments, reposts, polled_at }`

**Implementation:** Uses a headless Chrome session with cookies already imported via the `setup-browser-cookies` skill. Loads `https://www.linkedin.com/feed/update/<post_id>/`, extracts counters from stable DOM selectors, parses "1.2K" / "3,400" / etc. into integers.

**Resilience:**
- Selectors defined in `src/integrations/scraper-selectors.ts` — versioned, easy to update when LinkedIn changes DOM.
- On selector miss: fail-soft with message `"Scraper selectors out of date — check scraper-selectors.ts"`.
- Results written to `post_performance` table AND appended to `post_log.md` in the Imp/Li/Co/Re columns.

**Scheduler integration:** `scheduler-run.js` also processes due rows in `scheduled_perf_polls`. Posts get auto-polled at 48hr without manual trigger.

### 3.4 Insight writeback

After 20 polls accumulate, optional `linkedin_perf_insights` tool computes quartiles of recent performance, flags the top and bottom performers, and appends a dated bullet to `performance_insights.md` describing what's working. This is a manual trigger, not automatic, to preserve the human-curated voice of that file.

---

## Tool inventory (after changes)

| Tool | Tier | Status |
|---|---|---|
| `linkedin_auth` | system | unchanged |
| `linkedin_status` | read | expanded (shows scheduler status) |
| `linkedin_confirm` | system | unchanged |
| `linkedin_drafts_list` | read | unchanged |
| `linkedin_drafts_get` | read | unchanged |
| `linkedin_drafts_save` | low | unchanged |
| `linkedin_drafts_delete` | low | unchanged |
| `linkedin_drafts_publish` | high | modified (lint + log) |
| `linkedin_post` | high | modified (lint + log + contradiction) |
| `linkedin_delete` | high | unchanged |
| `linkedin_schedule_add` | low | unchanged |
| `linkedin_schedule_remove` | low | unchanged |
| `linkedin_schedule_list` | read | modified (shows failures) |
| `linkedin_react` | low | unchanged |
| `linkedin_comment` | low | unchanged |
| `linkedin_posts_history` | read | modified (shows metadata) |
| `linkedin_lint` | read | **NEW** |
| `linkedin_preview` | read | **NEW** |
| `linkedin_scheduler_install` | system | **NEW** |
| `linkedin_scheduler_status` | read | **NEW** |
| `linkedin_scheduler_uninstall` | system | **NEW** |
| `linkedin_perf_poll` | low | **NEW** |
| `linkedin_perf_insights` | low | **NEW** |

Total: 23 tools (was 16).

---

## Testing

- Unit tests for every lint rule (positive + negative cases).
- Unit tests for migration runner (fresh DB, partial migration, already-applied).
- Integration test for `scheduler-run.js` against a temp DB.
- Snapshot test for `linkedin_preview` output.
- Scraper has mock-DOM test (saved HTML fixtures), plus an opt-in live test guarded by env var.

---

## Rollout

1. Land Phase 1 PRs: client hardening, migrations, lint, preview. Ship.
2. Land Phase 2 PRs: scheduler entry point, launchd install tools. Run for a week with low-value test posts.
3. Land Phase 3 PRs: markdown integrations, perf scraper. Run `setup-browser-cookies` as prerequisite.

Each phase is independently useful — can stop after any phase if time-boxed.

---

## Risks

| Risk | Mitigation |
|---|---|
| Scraper DOM breaks | Versioned selectors, fail-soft, clear error pointing at selectors file |
| launchd agent leaks env vars in plist | Plist is `chmod 600` on install |
| False positives in contradiction check | Advisory only, never blocks |
| Lint too aggressive, blocks legitimate posts | `bypass_lint` escape hatch with double keyword |
| Markdown files change format | Integrations read existing format at write time, preserve it |
| Concurrent DB access (MCP + scheduler-run) | better-sqlite3 is WAL-mode safe for this pattern; short-lived scheduler process minimizes overlap |

---

## Open decisions deferred to plan

- Exact regex patterns for `repeat_flex` and `suspected_fabrication` (tune during implementation against the existing `post_log.md` corpus).
- Whether `perf_insights` auto-generates or stays manual (start manual, revisit after 20 polls of real data).
- Backoff gap between scheduler retry attempts (start: 5 min, 15 min, 60 min).
