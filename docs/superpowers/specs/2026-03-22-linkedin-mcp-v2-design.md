# LinkedIn MCP Server v2 — Design Spec

**Date:** 2026-03-22
**Status:** Approved (pending spec review)
**Approach:** Clean Rebuild with Safety Middleware (Approach B)

## Overview

Rebuild the LinkedIn MCP server from a 3-tool posting pipe into a 16-tool content management system (15 domain tools + 1 confirmation utility) with structural safety gates, local draft/scheduling storage, and a scope-aware API client that gracefully handles future upgrades to LinkedIn's Community Management API.

### Core Principles

1. **Safety is structural** — a middleware layer enforces confirmation gates. No tool handles its own safety.
2. **Two-call pattern for writes** — any action that modifies LinkedIn requires a preview call + a confirmation call with an exact keyword.
3. **Scope-aware** — tools that require elevated API access exist but return upgrade instructions on consumer tier. No rewrite needed when upgrading.
4. **Modular** — each domain (publishing, drafts, scheduling, comments, reactions) is its own file. Adding features means adding files, not touching existing ones.

## 1. Tool Inventory & Safety Tiers

### Safety Tier Definitions

| Tier | Confirmation Required | Examples |
|---|---|---|
| **System** | None | Auth flow |
| **Read-only** | None | Status check, list drafts, view history |
| **Low-risk** | Simple `"CONFIRM"` | Save draft, delete draft, add to schedule, react, comment |
| **High-risk** | Full preview + exact keyword | Publish post (`"POST IT"`), delete post (`"DELETE IT"`) |

### Complete Tool List

#### System (no confirmation)

| Tool | Description |
|---|---|
| `linkedin_auth` | Start LinkedIn OAuth 2.0 flow |

#### Read-only (no confirmation)

| Tool | Description |
|---|---|
| `linkedin_status` | Auth status, profile name, token expiry. Also surfaces overdue scheduled posts. |
| `linkedin_drafts_list` | List all saved drafts. Optional tag filter. |
| `linkedin_drafts_get` | Read a specific draft by ID |
| `linkedin_posts_history` | List published posts from local DB (date range, content type filters, limit param — default 20) |
| `linkedin_schedule_list` | List all scheduled/queued posts |

#### Low-risk (simple "yes" confirmation)

| Tool | Description | Scope Required |
|---|---|---|
| `linkedin_drafts_save` | Create or update a draft | None (local only) |
| `linkedin_drafts_delete` | Delete a draft from local storage | None (local only) |
| `linkedin_schedule_add` | Add a post to the scheduled queue | None (local only) |
| `linkedin_schedule_remove` | Remove a post from the queue | None (local only) |
| `linkedin_react` | React to a post. Reaction types validated against LinkedIn API at implementation time (historically: LIKE, CELEBRATE, SUPPORT, LOVE, INSIGHTFUL, FUNNY — may change). | `r_member_social` (Community Management) |
| `linkedin_comment` | Comment on a post | `r_member_social` (Community Management) |

#### High-risk (full preview + keyword)

| Tool | Description | Keyword |
|---|---|---|
| `linkedin_post` | Publish a post (all formats) | `"POST IT"` |
| `linkedin_drafts_publish` | Publish an existing draft | `"POST IT"` |
| `linkedin_delete` | Delete a published post | `"DELETE IT"` |

#### System — Confirmation Utility (no confirmation, bypasses safety middleware)

| Tool | Description |
|---|---|
| `linkedin_confirm` | Confirm a pending action with the required keyword |

`linkedin_confirm` is classified as **System tier** and bypasses the safety middleware entirely. Requiring confirmation to confirm would be an infinite loop.

**`linkedin_confirm` Parameters:**

| Param | Type | Required | Description |
|---|---|---|---|
| `pending_action_id` | string | yes | UUID returned from the preview step |
| `confirmation` | string | yes | The exact keyword: `"CONFIRM"` (low-risk), `"POST IT"` (publish), or `"DELETE IT"` (delete) |

**Total: 16 tools** (2 system, 5 read-only, 6 low-risk, 3 high-risk).

## 2. Safety Middleware

### Architecture

The safety middleware wraps every tool execution. Tools never execute write actions directly — they return a pending action that must be confirmed.

```
Tool call received
  → Middleware looks up tool's safety tier
  → READ-ONLY / SYSTEM: execute immediately, return result
  → LOW-RISK: generate preview, store pending action, return preview + pending_action_id + "Type CONFIRM to proceed"
  → HIGH-RISK: generate full preview, store pending action, return preview + pending_action_id + "Type POST IT / DELETE IT to confirm"
```

### Two-Call Confirmation Pattern

1. **First call** (e.g., `linkedin_post` with text + image): middleware intercepts, validates inputs (media exists, format correct, size OK), generates a preview, stores the pending action in-memory with a UUID, returns the preview.
2. **Second call** (`linkedin_confirm` with `pending_action_id` + `confirmation` keyword): middleware validates the keyword matches the required one for that action tier, then executes the real API call.

### Pending Action Store

- In-memory `Map<string, PendingAction>` — not persisted to disk
- Each pending action expires after **5 minutes**
- Pending action IDs are single-use — consumed on confirmation or rejection
- On wrong keyword: action stays pending (user can retry with correct keyword within the 5-minute window)
- On expiry: action is silently removed. User must re-invoke the original tool.

### PendingAction Type

```typescript
interface PendingAction {
  id: string;                    // UUID
  toolName: string;              // e.g., "linkedin_post"
  tier: "low_risk" | "high_risk";
  requiredKeyword: string;       // "CONFIRM" | "POST IT" | "DELETE IT"
  preview: string;               // human-readable preview text
  payload: Record<string, any>;  // the original validated tool arguments
  createdAt: number;             // Date.now()
  expiresAt: number;             // createdAt + 5 * 60 * 1000
}
```

### High-Risk Preview Format

For `linkedin_post`:
```
--- PUBLISH PREVIEW ---
Text (247 chars):
  [full post text here]

Format: image
Media: ~/Desktop/carousel-slide-1.png (2.3 MB)
Visibility: PUBLIC

Type "POST IT" to publish.
Pending action expires in 5 minutes.
ID: abc-123-def
```

For `linkedin_delete`:
```
--- DELETE PREVIEW ---
Post ID: urn:li:share:123456789
Published: 2026-03-22 15:30 IST
Text preview: "First 100 chars of the post..."

Type "DELETE IT" to permanently delete.
Pending action expires in 5 minutes.
ID: abc-123-def
```

## 3. Publishing — Format Support

### `linkedin_post` Parameters

| Param | Type | Required | Description |
|---|---|---|---|
| `text` | string | yes | Post text, 1-3000 chars |
| `content_type` | enum | no | `"text"`, `"image"`, `"multi_image"`, `"document"`, `"video"`, `"poll"`. Default: `"text"` |
| `media_paths` | string[] | no | Absolute file paths. Single for image/document/video, multiple for multi_image (max 20). Supports `~` expansion. |
| `poll_question` | string | no | Required if content_type is `"poll"` |
| `poll_options` | string[] | no | 2-4 options. Required if content_type is `"poll"` |
| `poll_duration_days` | number | no | 1, 3, 7, or 14. Default: 3 |
| `visibility` | enum | no | `"PUBLIC"` or `"CONNECTIONS"`. Default: `"PUBLIC"` |
| `draft` | boolean | no | If true, saves to drafts DB instead of triggering publish flow. See "Draft Flag Handling" below. |

### Draft Flag Handling

When `linkedin_post` is called with `draft: true`, the **safety middleware** inspects the payload and downgrades the tier to read-only (no confirmation required). This keeps the principle that safety logic lives in the middleware, not in individual tool handlers. The middleware routes the call directly to the draft-save storage operation, bypassing the pending action flow entirely. The tool handler never touches the LinkedIn API when `draft: true`.

### Media Validation (runs before preview)

| Format | Extensions | Max Size | Max Count | Notes |
|---|---|---|---|---|
| Image | .jpg, .jpeg, .png, .gif | 10 MB | 20 (multi_image) | Single for `image` type |
| Document | .pdf | 100 MB | 1 | Renders as carousel on LinkedIn |
| Video | .mp4, .mov | 200 MB | 1 | Max 15 minutes. Note: video uses a different upload pipeline (chunked upload with initialize + multi-part + finalize). Verify consumer-tier support at implementation time. |

Validation failures are returned immediately — no pending action created for invalid input.

### `linkedin_drafts_publish` Parameters

| Param | Type | Required | Description |
|---|---|---|---|
| `draft_id` | string | yes | UUID of the draft to publish |

Loads the draft from SQLite, triggers the same safety flow as `linkedin_post`. **Media validation runs at publish-preview time** (when the pending action is created), not at draft-save time. This catches files that were moved or deleted since the draft was saved.

**Draft lifecycle after publish:** The draft is NOT deleted after successful publish — it serves as a reusable template. The associated schedule entry (if any) has its status updated to `"published"`. Users clean up drafts explicitly via `linkedin_drafts_delete`.

### `linkedin_delete` Parameters

| Param | Type | Required | Description |
|---|---|---|---|
| `post_id` | string | yes | LinkedIn post ID (from post_history or from the publish response) |

## 4. Drafts & Scheduling Storage

### SQLite Database

**Location:** `~/.linkedin-mcp/data.db`
**Library:** `better-sqlite3` (synchronous, zero-config)
**Schema auto-created** on first server start if DB doesn't exist. The `~/.linkedin-mcp/` directory is created recursively (mkdir -p equivalent) if missing.

**Storage error handling:** All storage operations are wrapped in try/catch. SQLite errors (corruption, disk full, locked) return user-friendly messages rather than crashing the server. `linkedin_status` includes a DB health check that verifies readability.

### Schema

```sql
CREATE TABLE IF NOT EXISTS drafts (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  content_type TEXT NOT NULL DEFAULT 'text',
  media_paths TEXT DEFAULT '[]',       -- JSON array of strings
  poll_config TEXT DEFAULT NULL,        -- JSON: {question, options, duration_days}
  visibility TEXT NOT NULL DEFAULT 'PUBLIC',
  tags TEXT DEFAULT '[]',              -- JSON array of strings
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS scheduled (
  id TEXT PRIMARY KEY,
  draft_id TEXT NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
  scheduled_for TEXT NOT NULL,         -- ISO 8601 with timezone
  status TEXT NOT NULL DEFAULT 'pending',  -- pending | reminded | published | cancelled
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS post_history (
  id TEXT PRIMARY KEY,
  linkedin_post_id TEXT,
  text TEXT NOT NULL,
  content_type TEXT NOT NULL,
  media_paths TEXT DEFAULT '[]',
  visibility TEXT NOT NULL,
  draft_id TEXT,                       -- nullable FK, if published from a draft
  published_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_post_history_published_at ON post_history(published_at);
```

### Draft Tool Parameters

**`linkedin_drafts_save`:**

| Param | Type | Required | Description |
|---|---|---|---|
| `id` | string | no | If provided, updates existing draft. If omitted, creates new. |
| `text` | string | yes | Post text |
| `content_type` | enum | no | Default: `"text"` |
| `media_paths` | string[] | no | File paths |
| `poll_question` | string | no | For poll drafts |
| `poll_options` | string[] | no | For poll drafts |
| `poll_duration_days` | number | no | For poll drafts |
| `visibility` | enum | no | Default: `"PUBLIC"` |
| `tags` | string[] | no | Labels for filtering |

**`linkedin_drafts_list`:**

| Param | Type | Required | Description |
|---|---|---|---|
| `tag` | string | no | Filter by tag |

**`linkedin_drafts_get`:**

| Param | Type | Required | Description |
|---|---|---|---|
| `id` | string | yes | Draft UUID |

**`linkedin_drafts_delete`:**

| Param | Type | Required | Description |
|---|---|---|---|
| `id` | string | yes | Draft UUID |

### Schedule Tool Parameters

**`linkedin_schedule_add`:**

| Param | Type | Required | Description |
|---|---|---|---|
| `draft_id` | string | yes | Draft to schedule |
| `scheduled_for` | string | yes | ISO 8601 datetime with timezone, e.g., `"2026-03-23T15:30:00+05:30"` |

**`linkedin_schedule_list`:** No parameters. Returns all non-cancelled entries sorted by scheduled_for.

**`linkedin_schedule_remove`:**

| Param | Type | Required | Description |
|---|---|---|---|
| `id` | string | yes | Schedule entry UUID |

### Scheduling Behavior (No Background Daemon)

Scheduling is a **reminder system**, not an auto-poster:

1. User adds a post to the queue with `linkedin_schedule_add`
2. When `linkedin_status` is called (start of any session), it checks for due/overdue scheduled posts
3. If any are due, status returns: "You have N scheduled post(s) due. Use linkedin_schedule_list to review."
4. User reviews, calls `linkedin_drafts_publish` with the draft_id, confirms with `"POST IT"`
5. On publish, the schedule entry status is updated to `"published"`

Nothing auto-fires. The user is always in the loop.

## 5. Scope-Aware API Client

### Config File

**Location:** `~/.linkedin-mcp/config.json`
**Auto-created** on first run with consumer defaults:

```json
{
  "scopes": ["openid", "profile", "w_member_social"],
  "api_tier": "consumer"
}
```

### Tier Definitions

| Tier | Value | Scopes | Capabilities |
|---|---|---|---|
| Consumer | `"consumer"` | openid, profile, w_member_social | Post all formats, delete own posts |
| Community Management | `"community_management"` | + r_member_social, w_organization_social, r_organization_social | + Comments, reactions, analytics, follower stats |

### Scope Gating

Each API module checks the tier before making calls:

```typescript
// Example in api/comments.ts
export function getComments(postId: string): Result {
  if (config.api_tier === "consumer") {
    return {
      error: "scope_required",
      message: "Comments require Community Management API (scope: r_member_social)...",
      upgrade_steps: [
        "Register a LinkedIn Developer App under a business entity",
        "Apply for Community Management API at developer.linkedin.com",
        "Update ~/.linkedin-mcp/config.json with new scopes",
        "Re-run linkedin_auth to get new token with updated scopes"
      ]
    };
  }
  // ... actual API call
}
```

Tool handlers in `tools/comments.ts` and `tools/reactions.ts` pass through this check. The tool exists and is discoverable — it just tells you what you need to unlock it.

### Base HTTP Client (`api/client.ts`)

Handles cross-cutting concerns:

- **Auth headers:** `Authorization: Bearer {token}`, `LinkedIn-Version: 202601`, `X-Restli-Protocol-Version: 2.0.0`
- **Token validation:** checks expiry before every request. Returns clear "token expired" message.
- **Rate limiting:** detects 429 responses, parses retry-after header, returns "Rate limited, try again in X minutes"
- **Error normalization:** all API errors returned in consistent format with status code, LinkedIn error message, and suggested action

### API Modules

| Module | Endpoints | Tier Required |
|---|---|---|
| `api/auth.ts` | OAuth flow, token exchange, token storage | Any |
| `api/posts.ts` | POST /rest/posts, DELETE /rest/posts/{id} | Consumer |
| `api/media.ts` | POST /rest/images?action=initializeUpload, PUT upload, POST /rest/videos?action=initializeUpload | Consumer |
| `api/comments.ts` | GET/POST /rest/socialActions/{id}/comments | Community Management |
| `api/reactions.ts` | GET/POST /rest/socialActions/{id}/reactions | Community Management |
| `api/analytics.ts` | GET /rest/memberCreatorPostAnalytics, GET /rest/memberFollowersCount | Community Management |

## 6. Project Structure

```
linkedin-mcp-server/
  src/
    index.ts                     — server setup, tool registration (thin wiring layer)

    middleware/
      safety.ts                  — tier classification, pending action store, confirmation logic

    tools/
      auth.ts                    — linkedin_auth handler
      status.ts                  — linkedin_status handler (includes schedule check)
      publishing.ts              — linkedin_post, linkedin_delete, linkedin_confirm handlers
      drafts.ts                  — drafts_save, drafts_list, drafts_get, drafts_delete, drafts_publish
      scheduling.ts              — schedule_add, schedule_list, schedule_remove
      comments.ts                — linkedin_comment (scope-gated)
      reactions.ts               — linkedin_react (scope-gated)

    api/
      client.ts                  — base HTTP client, auth headers, rate limit handling, error normalization
      auth.ts                    — OAuth flow, token read/write/validate
      posts.ts                   — create/delete posts across all content types
      media.ts                   — upload pipeline for images, videos, documents
      comments.ts                — comments API wrapper (scope-gated)
      reactions.ts               — reactions API wrapper (scope-gated)
      analytics.ts               — post analytics, follower stats (scope-gated)

    storage/
      db.ts                      — SQLite connection, schema init, migrations
      drafts.ts                  — draft CRUD operations
      schedule.ts                — schedule CRUD operations
      history.ts                 — post history CRUD operations

    types/
      index.ts                   — shared types (SafetyTier, PendingAction, PostContent, Draft, ScheduledPost, etc.)

    config.ts                    — load/validate ~/.linkedin-mcp/config.json

  tests/
    middleware/
      safety.test.ts             — tier routing, confirmation logic, expiry, keyword validation
    tools/
      publishing.test.ts         — media validation, draft flag, format handling
    storage/
      drafts.test.ts             — CRUD operations
      schedule.test.ts           — CRUD operations
      history.test.ts            — CRUD operations
    api/
      scope-gating.test.ts       — consumer vs community_management tier responses

  package.json
  tsconfig.json
```

### Dependencies

**Production:**
- `@modelcontextprotocol/sdk` — MCP server framework
- `zod` — schema validation for tool inputs
- `better-sqlite3` — SQLite database
- `open` — browser opening for OAuth
- `uuid` — ID generation

**Dev:**
- `@types/node` — Node.js types
- `@types/better-sqlite3` — SQLite types
- `typescript` — compiler
- `vitest` — test runner

## 7. Migration & Backward Compatibility

### What stays the same

- **Token file:** `~/.linkedin-mcp-tokens.json` — same location, same format. New `api/auth.ts` reads from here. No re-authentication needed.
- **Server name:** `linkedin` — Claude Code discovers tools by server name. No config change.
- **Core tool names:** `linkedin_auth`, `linkedin_post`, `linkedin_status` — same names, enhanced parameters.

### What's new

- **Storage directory:** `~/.linkedin-mcp/` — created on first run. Contains `data.db` and `config.json`.
- **New tools:** 12 additional tools appear automatically in Claude Code on server restart.
- **Confirmation flow:** `linkedin_post` now returns a preview instead of posting immediately. This is a behavioral change — the tool name is the same but it now requires a second `linkedin_confirm` call.

### Claude Code permissions

Existing permissions in `settings.local.json` for `mcp__linkedin__linkedin_post`, `mcp__linkedin__linkedin_auth`, `mcp__linkedin__linkedin_status` continue to work. New tools will prompt for permission on first use.

### Rollback

Git commit before rebuild. If anything breaks: `git stash`, `npm run build`, `npm start` to restore v1.

### Post history

Starts fresh from v2's first publish. No backfill of historical posts.

## 8. Testing Strategy

### Automated (vitest)

**Safety middleware tests:**
- Read-only tools bypass confirmation → execute immediately
- Low-risk tools return preview + pending_action_id, require "CONFIRM" to confirm
- High-risk tools return preview + pending_action_id, require exact keyword
- Wrong keyword → rejection message, action stays pending
- Expired pending action → rejection message
- Pending action IDs are single-use (consumed after confirmation)
- Concurrent pending actions don't interfere

**Media validation tests:**
- File doesn't exist → error before preview
- Wrong format → error before preview
- Over size limit → error before preview
- `~` path expansion works
- multi_image with >20 files → error

**Scope gating tests:**
- Consumer tier + `linkedin_react` → upgrade message with steps
- Consumer tier + `linkedin_comment` → upgrade message with steps
- Community Management tier + same tools → proceed to execution

**Storage tests:**
- Draft CRUD: create, read, update, delete, list, filter by tag
- Schedule CRUD: add, list, remove, status transitions
- History: insert on publish, query by date range and content type

### Manual Integration Tests

- Auth flow: OAuth → token saved → status shows connected
- Publish text post → confirm with "POST IT" → verify on LinkedIn
- Publish image post → confirm → verify
- Publish document/carousel → confirm → verify
- Delete post → confirm with "DELETE IT" → verify removed
- Draft → publish draft → confirm → verify
- Wrong keyword → rejected → post not published
- Let pending action expire → re-invoke → works

## 9. Future Enhancements (Not In Scope)

These are explicitly deferred and will be addressed when relevant:

- **Community Management API tools:** Comments, reactions, analytics — tool shells exist, implementation activates on tier upgrade
- **Organization page management:** Posting as a company page
- **Background scheduler daemon:** Auto-posting at scheduled times without Claude Code open
- **Webhook for token refresh:** Auto-renew tokens before expiry
- **Post templates:** Reusable post structures with variable slots
- **Analytics dashboard:** Historical performance tracking with local charts
