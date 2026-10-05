# Changelog

## v2.1.0 — 2026-04-30

### Added
- Two-tier lock middleware (`async-mutex`): `scrapeLock` (universal serialize for all scrape tools) + `writeLock` (mutual serialize for OAuth and scrape writes). Reads run lock-free.
- Progress callbacks via MCP `progressToken` on long-running tools (`makeProgress` helper).
- Typed exception hierarchy (`LinkedInMcpError` + `AuthExpiredError`, `ScrapeAuthError`, `RateLimitedError`, `ScopeGatedError`, `BrowserNotReadyError`, `TargetNotFoundError`, `ConfirmationRequiredError`).
- Friendly error wrapper with on-disk diagnostics in `~/.linkedin-mcp/diagnostics/` (auto-redacts `access_token`, `refresh_token`, `password`, `client_secret`, `li_at`, etc.).
- Rate-limit retry helper for the scraping client (`withScrapeRetry`) — exponential backoff + progress callbacks.
- Playwright + `playwright-extra` + stealth plugin scraping infrastructure: singleton browser with 5-min idle close, persisted session in `~/.linkedin-mcp/scrape-session.json` (chmod 600), `innerText` extraction with noise stripping, section URL dictionaries.
- 13 new tools:
  - `linkedin_scrape_login`, `linkedin_scrape_status` — session management
  - `linkedin_inbox`, `linkedin_conversation_get`, `linkedin_conversation_search` — messaging reads
  - `linkedin_message_send` (gated `SEND IT`), `linkedin_connect_send` (gated `SEND IT`) — messaging writes
  - `linkedin_profile_get` (10 sections), `linkedin_profile_sidebar` — profile reads
  - `linkedin_people_search` — search people by keywords + location
  - `linkedin_company_get`, `linkedin_company_posts` — company reads
  - `linkedin_post_engagement` — OAuth, requires Community Mgmt API scope

### Changed
- All existing tools now wrapped via `wrapHandler(name, handler)` — composes locks + errors + progress.
- Safety tier table extended for all 13 new tools; new keyword `SEND IT` for scrape writes.
- `handleConfirm` dispatches `linkedin_message_send` and `linkedin_connect_send` to their executors.

## [Unreleased] — Phase 1 (hygiene)

### Added
- `linkedin_lint` tool: checks drafts against voice rules (em-dash, length, banned phrases, hook fold, early break, repeat flex, dense paragraph). Returns errors (blocking) and warnings (advisory).
- `linkedin_preview` tool: renders an ASCII mockup of how the post will appear in the feed, marks the see-more fold at 210 chars, and shows char/word count plus read time.
- `bypass_lint` argument on `linkedin_post` and `linkedin_drafts_publish`. When set, confirmation requires both `"POST IT"` and `"OVERRIDE LINT"`.
- `bypass_keyword` argument on `linkedin_confirm` to supply the OVERRIDE LINT keyword.
- Versioned SQL migration system under `src/storage/migrations/`. New schema columns: `scheduled.attempts`, `scheduled.last_error`, `scheduled.last_attempt_at`, `post_history.framework`, `post_history.pillar`, `post_history.persona`, `post_history.topic`, `post_history.hook_formula`.
- `refreshAccessToken()` helper in `src/api/auth.ts`.

### Changed
- `linkedinRequest()`: on 401, attempts a single token refresh using the stored refresh_token and retries once. On 429 or 5xx, retries up to 3 times with exponential backoff (respects `Retry-After` when present).
- `handlePost` and `handleDraftsPublish` run `runLint()` before queueing the pending action. A failing lint blocks the post unless `bypass_lint: true`. Warnings are appended to the preview the user sees.
- `handleDraftsPublish` now takes `{ id, bypass_lint? }` instead of a bare `draftId` string.
- `confirmAction(id, keyword, bypassKeyword?)` enforces the second keyword when the pending action's payload has `bypass_lint === true`.

### Added (Phase 2)
- `linkedin_scheduler_install`: writes launchd plist and loads a 60s-interval agent that publishes due scheduled posts.
- `linkedin_scheduler_status`: reports agent state, last run time, pending/failed counts, and recent failures.
- `linkedin_scheduler_uninstall`: unloads the agent and deletes the plist.
- `dist/scheduler-run.js`: standalone entry point invoked by launchd. Picks up `scheduled` rows that are due and not inside their exponential retry gap (5m / 10m / 20m after attempt 1 / 2 / 3). After 3 failed attempts, marks the schedule as `failed` with the last error.
- `publishDraftRow(draftId, opts)` in `src/tools/publishing.ts`: scheduler-friendly publish helper used both by the manual confirm flow and by the background scheduler.
- Scheduler publishes through the same lint pipeline as manual posts. A scheduled post that fails lint is treated as a publish failure and counted toward the 3-attempt cap.

### Changed (Phase 2)
- `ScheduledPost` type extended with `attempts`, `last_error`, `last_attempt_at`, and `"failed"` added to the status union.
- `linkedin_status` now surfaces scheduler state alongside DB and token health.

### Added (Phase 3a)
- `src/integrations/post_log.ts`: after a successful publish, appends a new row to `~/.claude/projects/-Users-ayush-nagvanshi/memory/linkedin/post_log.md`. Fails soft — never blocks the publish.
- `src/integrations/theses.ts`: pre-publish contradiction check against `running_theses.md` and `narrative_arcs.md`. Ranks top 3 matches by keyword overlap. Advisory only — surfaced in the preview, never blocks.
- Optional metadata args on `linkedin_post` and `linkedin_drafts_publish`: `framework`, `hook_formula`, `pillar`, `persona`, `topic`, `image_path`. All stored in post_log.md on publish.

### Deferred to Phase 3b
- `linkedin_perf_poll`: headless-browser scraper for impressions/likes/comments/reposts. Fragile (LinkedIn DOM changes), requires `setup-browser-cookies` skill. Needs its own design session.

### Added (Phase 3b)
- `linkedin_perf_poll` (manual entry): takes `{ post_id, impressions, likes, comments, reposts, notes? }`, upserts into a new `post_performance` table, and rewrites the Imp/Li/Co/Re cells of the matching row in `post_log.md`. Pragmatic replacement for the deferred headless-browser scraper — user pastes LinkedIn analytics numbers, tool handles persistence + log sync.
- Migration `004_performance.sql`: `post_performance` table keyed by `linkedin_post_id` with `polled_at` timestamp.
- `src/storage/performance.ts`: `upsertPerformance` / `getPerformance`.
- `src/integrations/post_log.ts`: `updatePostLogMetrics(postId, metrics, logPath?)` — locates row by Post ID cell and rewrites the four metric cells. Handles pipe-escaped cells written by `appendToPostLog`.

### Still deferred
- Automatic scraping of LinkedIn analytics. Manual entry covers the feedback loop for now; scraper remains out of scope until LinkedIn exposes a stable analytics surface or Ayush opts in to browser automation.
