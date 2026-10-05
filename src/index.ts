import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

// Storage & config
import { initDb } from "./storage/db.js";
import { loadConfig } from "./config.js";

// Middleware
import { createPendingAction, getRequiredKeyword } from "./middleware/safety.js";
import { wrapHandler } from "./middleware/register.js";

// Tool handlers
import { handleAuth } from "./tools/auth.js";
import { handleStatus } from "./tools/status.js";
import {
  handlePost,
  handleDraftsPublish,
  handleDelete,
  handleConfirm,
  validatePublishInput,
} from "./tools/publishing.js";
import {
  handleDraftsSave,
  handleDraftsList,
  handleDraftsGet,
  handleDraftsDelete,
} from "./tools/drafts.js";
import {
  handleScheduleAdd,
  handleScheduleList,
  handleScheduleRemove,
} from "./tools/scheduling.js";
import { handleComment } from "./tools/comments.js";
import { handleReact } from "./tools/reactions.js";
import { handleLint } from "./tools/lint.js";
import { handlePreview } from "./tools/preview.js";
import {
  handleSchedulerInstall,
  handleSchedulerStatus,
  handleSchedulerUninstall,
} from "./tools/scheduler-admin.js";
import { handlePerfPoll } from "./tools/perf.js";
import { listHistory } from "./storage/history.js";
import type { ContentType } from "./types/index.js";

// v2.1 scrape tools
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

// --- Initialize ---
initDb();
loadConfig();

const server = new McpServer({
  name: "linkedin-mcp-server",
  version: "2.0.0",
});

// ============================================================
// SYSTEM TOOLS (no confirmation needed)
// ============================================================

// 1. linkedin_auth
server.registerTool(
  "linkedin_auth",
  {
    title: "Authenticate with LinkedIn",
    description:
      "Start the LinkedIn OAuth flow. Returns a URL to open in browser, or confirms existing session.",
    inputSchema: {},
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  wrapHandler("linkedin_auth", async () => handleAuth()),
);

// 2. linkedin_confirm
server.registerTool(
  "linkedin_confirm",
  {
    title: "Confirm a Pending Action",
    description:
      "Confirm a pending action (post, delete, draft save, etc.) by providing the action ID and the required keyword.",
    inputSchema: {
      pending_action_id: z.string().describe("The pending action ID returned by the original tool call."),
      confirmation: z.string().describe('The confirmation keyword (e.g. "POST IT", "DELETE IT", "CONFIRM").'),
      bypass_keyword: z.string().optional().describe('The lint bypass keyword ("OVERRIDE LINT"), required if the pending action was created with bypass_lint=true.'),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  wrapHandler("linkedin_confirm", async ({ pending_action_id, confirmation, bypass_keyword }) =>
    handleConfirm(pending_action_id, confirmation, bypass_keyword),
  ),
);

// linkedin_scheduler_install
server.registerTool(
  "linkedin_scheduler_install",
  {
    title: "Install the LinkedIn scheduler agent",
    description:
      "Writes a launchd plist and loads it. Runs scheduler-run.js every 60 seconds to fire due scheduled posts.",
    inputSchema: {},
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  wrapHandler("linkedin_scheduler_install", async () => handleSchedulerInstall()),
);

// linkedin_scheduler_uninstall
server.registerTool(
  "linkedin_scheduler_uninstall",
  {
    title: "Uninstall the LinkedIn scheduler agent",
    description: "Unloads the launchd agent and removes the plist.",
    inputSchema: {},
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  wrapHandler("linkedin_scheduler_uninstall", async () => handleSchedulerUninstall()),
);

// ============================================================
// READ-ONLY TOOLS
// ============================================================

// 3. linkedin_status
server.registerTool(
  "linkedin_status",
  {
    title: "Check LinkedIn Connection Status",
    description:
      "Check authentication status, token expiry, database health, and due scheduled posts.",
    inputSchema: {},
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  wrapHandler("linkedin_status", async () => handleStatus()),
);

// 4. linkedin_drafts_list
server.registerTool(
  "linkedin_drafts_list",
  {
    title: "List Drafts",
    description: "List all saved drafts, optionally filtered by tag.",
    inputSchema: {
      tag: z.string().optional().describe("Filter drafts by this tag."),
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  wrapHandler("linkedin_drafts_list", async ({ tag }) => handleDraftsList(tag)),
);

// 5. linkedin_drafts_get
server.registerTool(
  "linkedin_drafts_get",
  {
    title: "Get Draft Details",
    description: "Get full details of a specific draft by ID.",
    inputSchema: {
      id: z.string().describe("The draft ID."),
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  wrapHandler("linkedin_drafts_get", async ({ id }) => handleDraftsGet(id)),
);

// 6. linkedin_posts_history
server.registerTool(
  "linkedin_posts_history",
  {
    title: "View Post History",
    description: "View history of published posts with optional filters.",
    inputSchema: {
      content_type: z
        .enum(["text", "image", "multi_image", "document", "video", "poll"])
        .optional()
        .describe("Filter by content type."),
      from: z.number().optional().describe("Start timestamp (ms since epoch)."),
      to: z.number().optional().describe("End timestamp (ms since epoch)."),
      limit: z.number().optional().describe("Max results (default 20)."),
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  wrapHandler("linkedin_posts_history", async ({ content_type, from, to, limit }) => {
    const entries = listHistory({
      content_type: content_type as ContentType | undefined,
      from,
      to,
      limit,
    });

    if (entries.length === 0) {
      return { content: [{ type: "text" as const, text: "No posts found." }] };
    }

    const lines: string[] = [`=== Post History (${entries.length}) ===`, ""];
    for (const e of entries) {
      const date = new Date(e.published_at).toISOString();
      const preview = e.text.length > 80 ? e.text.slice(0, 80) + "..." : e.text;
      lines.push(`[${e.id}]`);
      lines.push(`  Type: ${e.content_type} | Visibility: ${e.visibility} | Published: ${date}`);
      if (e.linkedin_post_id) lines.push(`  LinkedIn ID: ${e.linkedin_post_id}`);
      lines.push(`  ${preview}`);
      lines.push("");
    }

    return { content: [{ type: "text" as const, text: lines.join("\n") }] };
  }),
);

// 7. linkedin_lint
server.registerTool(
  "linkedin_lint",
  {
    title: "Lint a LinkedIn post draft",
    description:
      "Check post text against voice rules (em-dashes, banned phrases, length, fold, paragraph density). Returns errors (blocking) and warnings (advisory).",
    inputSchema: {
      text: z.string().min(1).describe("The post text to lint."),
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  wrapHandler("linkedin_lint", async ({ text }) => handleLint({ text })),
);

// 7b. linkedin_preview
server.registerTool(
  "linkedin_preview",
  {
    title: "Preview a LinkedIn post",
    description:
      "Renders a plain-text mockup of how the post will appear in the feed (see-more fold, char count, word count, read time).",
    inputSchema: {
      text: z.string().min(1).describe("The post text to preview."),
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  wrapHandler("linkedin_preview", async ({ text }) => handlePreview({ text })),
);

// linkedin_scheduler_status
server.registerTool(
  "linkedin_scheduler_status",
  {
    title: "Check scheduler status",
    description:
      "Returns whether the launchd agent is installed, last run time, pending/failed counts, and recent failures.",
    inputSchema: {},
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  wrapHandler("linkedin_scheduler_status", async () => handleSchedulerStatus()),
);

// 8. linkedin_schedule_list
server.registerTool(
  "linkedin_schedule_list",
  {
    title: "List Scheduled Posts",
    description: "List all scheduled posts and their statuses.",
    inputSchema: {},
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  wrapHandler("linkedin_schedule_list", async () => handleScheduleList()),
);

// ============================================================
// LOW-RISK TOOLS (require "CONFIRM" via pending action)
// ============================================================

// 8. linkedin_drafts_save
server.registerTool(
  "linkedin_drafts_save",
  {
    title: "Save Draft",
    description:
      "Save a new draft or update an existing one. Requires confirmation.",
    inputSchema: {
      id: z.string().optional().describe("Existing draft ID to update. Omit to create new."),
      text: z.string().min(1).max(3000).describe("Post text content."),
      content_type: z
        .enum(["text", "image", "multi_image", "document", "video", "poll"])
        .optional()
        .describe("Content type (default: text)."),
      media_paths: z.array(z.string()).optional().describe("File paths for media."),
      poll_question: z.string().optional().describe("Poll question (for poll type)."),
      poll_options: z.array(z.string()).optional().describe("Poll options (2-4 items)."),
      poll_duration_days: z.number().optional().describe("Poll duration: 1, 3, 7, or 14 days."),
      visibility: z.enum(["PUBLIC", "CONNECTIONS"]).optional().describe("Post visibility."),
      tags: z.array(z.string()).optional().describe("Tags for organizing drafts."),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  wrapHandler("linkedin_drafts_save", async (input) => {
    const preview = input.id
      ? `Update draft ${input.id}: "${input.text.slice(0, 60)}..."`
      : `Save new draft: "${input.text.slice(0, 60)}..."`;

    const contentType = input.content_type || "text";
    const payload: Record<string, unknown> = {
      id: input.id,
      text: input.text,
      content_type: contentType,
      media_paths: input.media_paths || [],
      poll_config:
        contentType === "poll" && input.poll_question
          ? {
              question: input.poll_question,
              options: input.poll_options || [],
              duration_days: input.poll_duration_days || 3,
            }
          : null,
      visibility: input.visibility || "PUBLIC",
      tags: input.tags || [],
    };

    const keyword = getRequiredKeyword("linkedin_drafts_save");
    const action = createPendingAction(
      "linkedin_drafts_save",
      "low_risk",
      keyword,
      preview,
      payload,
    );

    return {
      content: [
        {
          type: "text" as const,
          text: [
            preview,
            "",
            `Action ID: ${action.id}`,
            `Say "${keyword}" to confirm.`,
          ].join("\n"),
        },
      ],
    };
  }),
);

// 9. linkedin_drafts_delete
server.registerTool(
  "linkedin_drafts_delete",
  {
    title: "Delete Draft",
    description: "Delete a saved draft by ID. Requires confirmation.",
    inputSchema: {
      id: z.string().describe("The draft ID to delete."),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  wrapHandler("linkedin_drafts_delete", async ({ id }) => {
    const preview = `Delete draft: ${id}`;
    const keyword = getRequiredKeyword("linkedin_drafts_delete");
    const action = createPendingAction(
      "linkedin_drafts_delete",
      "low_risk",
      keyword,
      preview,
      { id },
    );

    return {
      content: [
        {
          type: "text" as const,
          text: [
            preview,
            "",
            `Action ID: ${action.id}`,
            `Say "${keyword}" to confirm.`,
          ].join("\n"),
        },
      ],
    };
  }),
);

// 10. linkedin_schedule_add
server.registerTool(
  "linkedin_schedule_add",
  {
    title: "Schedule a Post",
    description:
      "Schedule a draft for future publishing. Requires confirmation.",
    inputSchema: {
      draft_id: z.string().describe("The draft ID to schedule."),
      scheduled_for: z
        .string()
        .describe("ISO 8601 datetime for when to publish (e.g. 2026-03-25T15:30:00Z)."),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  wrapHandler("linkedin_schedule_add", async ({ draft_id, scheduled_for }) => {
    const preview = `Schedule draft ${draft_id} for ${scheduled_for}`;
    const keyword = getRequiredKeyword("linkedin_schedule_add");
    const action = createPendingAction(
      "linkedin_schedule_add",
      "low_risk",
      keyword,
      preview,
      { draft_id, scheduled_for },
    );

    return {
      content: [
        {
          type: "text" as const,
          text: [
            preview,
            "",
            `Action ID: ${action.id}`,
            `Say "${keyword}" to confirm.`,
          ].join("\n"),
        },
      ],
    };
  }),
);

// 11. linkedin_schedule_remove
server.registerTool(
  "linkedin_schedule_remove",
  {
    title: "Remove Scheduled Post",
    description: "Cancel a scheduled post by ID. Requires confirmation.",
    inputSchema: {
      id: z.string().describe("The schedule ID to cancel."),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  wrapHandler("linkedin_schedule_remove", async ({ id }) => {
    const preview = `Cancel scheduled post: ${id}`;
    const keyword = getRequiredKeyword("linkedin_schedule_remove");
    const action = createPendingAction(
      "linkedin_schedule_remove",
      "low_risk",
      keyword,
      preview,
      { id },
    );

    return {
      content: [
        {
          type: "text" as const,
          text: [
            preview,
            "",
            `Action ID: ${action.id}`,
            `Say "${keyword}" to confirm.`,
          ].join("\n"),
        },
      ],
    };
  }),
);

// 12. linkedin_react
server.registerTool(
  "linkedin_react",
  {
    title: "React to a Post",
    description:
      "Add a reaction to a LinkedIn post. Requires confirmation.",
    inputSchema: {
      post_id: z.string().describe("The LinkedIn post URN to react to."),
      reaction_type: z
        .enum(["LIKE", "CELEBRATE", "SUPPORT", "LOVE", "INSIGHTFUL", "FUNNY"])
        .describe("Type of reaction."),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  wrapHandler("linkedin_react", async ({ post_id, reaction_type }) => {
    const preview = `React to ${post_id} with ${reaction_type}`;
    const keyword = getRequiredKeyword("linkedin_react");
    const action = createPendingAction(
      "linkedin_react",
      "low_risk",
      keyword,
      preview,
      { postId: post_id, reactionType: reaction_type },
    );

    return {
      content: [
        {
          type: "text" as const,
          text: [
            preview,
            "",
            `Action ID: ${action.id}`,
            `Say "${keyword}" to confirm.`,
          ].join("\n"),
        },
      ],
    };
  }),
);

// 13. linkedin_comment
server.registerTool(
  "linkedin_comment",
  {
    title: "Comment on a Post",
    description:
      "Post a comment on a LinkedIn post. Requires confirmation.",
    inputSchema: {
      post_id: z.string().describe("The LinkedIn post URN to comment on."),
      text: z.string().min(1).max(1250).describe("Comment text."),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  wrapHandler("linkedin_comment", async ({ post_id, text }) => {
    const preview = `Comment on ${post_id}: "${text.slice(0, 60)}..."`;
    const keyword = getRequiredKeyword("linkedin_comment");
    const action = createPendingAction(
      "linkedin_comment",
      "low_risk",
      keyword,
      preview,
      { postId: post_id, text },
    );

    return {
      content: [
        {
          type: "text" as const,
          text: [
            preview,
            "",
            `Action ID: ${action.id}`,
            `Say "${keyword}" to confirm.`,
          ].join("\n"),
        },
      ],
    };
  }),
);

// linkedin_perf_poll
server.registerTool(
  "linkedin_perf_poll",
  {
    title: "Record LinkedIn post performance",
    description:
      "Manually enter impressions/likes/comments/reposts for a published post. Writes to the post_performance table and updates the Imp/Li/Co/Re cells in post_log.md.",
    inputSchema: {
      post_id: z.string().min(1).describe("The LinkedIn post URN."),
      impressions: z.number().int().nonnegative(),
      likes: z.number().int().nonnegative(),
      comments: z.number().int().nonnegative(),
      reposts: z.number().int().nonnegative(),
      notes: z.string().optional(),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  wrapHandler("linkedin_perf_poll", async (args) => handlePerfPoll(args)),
);

// ============================================================
// HIGH-RISK TOOLS (require "POST IT" or "DELETE IT")
// ============================================================

// 14. linkedin_post
server.registerTool(
  "linkedin_post",
  {
    title: "Publish to LinkedIn",
    description:
      "Publish a post to LinkedIn. Shows preview and requires explicit confirmation with \"POST IT\". Set draft=true to save as draft instead.",
    inputSchema: {
      text: z.string().min(1).max(3000).describe("Post text content."),
      content_type: z
        .enum(["text", "image", "multi_image", "document", "video", "poll"])
        .optional()
        .describe("Content type (default: text)."),
      media_paths: z.array(z.string()).optional().describe("File paths for media attachments."),
      poll_question: z.string().optional().describe("Poll question (for poll type)."),
      poll_options: z.array(z.string()).optional().describe("Poll options (2-4 items)."),
      poll_duration_days: z.number().optional().describe("Poll duration: 1, 3, 7, or 14 days."),
      visibility: z.enum(["PUBLIC", "CONNECTIONS"]).optional().describe("Post visibility (default: PUBLIC)."),
      draft: z.boolean().optional().describe("Set true to save as draft instead of publishing."),
      bypass_lint: z.boolean().optional().describe("Set true to bypass lint errors. Confirming the post will then also require the \"OVERRIDE LINT\" bypass keyword."),
      framework: z.string().optional().describe("Post framework (e.g., PAS, SLAY, MRS) — logged to post_log.md."),
      hook_formula: z.string().optional().describe("Hook formula (e.g., Curiosity, Numbers) — logged to post_log.md."),
      pillar: z.string().optional().describe("Content pillar — logged to post_log.md."),
      persona: z.string().optional().describe("Target audience persona — logged to post_log.md."),
      topic: z.string().optional().describe("Short topic label for the post log (falls back to first 80 chars of text)."),
      image_path: z.string().optional().describe("Path to associated image/carousel asset for the post log."),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  wrapHandler("linkedin_post", async (input) =>
    handlePost({
      text: input.text,
      content_type: (input.content_type || "text") as ContentType,
      media_paths: input.media_paths,
      poll_question: input.poll_question,
      poll_options: input.poll_options,
      poll_duration_days: input.poll_duration_days,
      visibility: (input.visibility || "PUBLIC") as "PUBLIC" | "CONNECTIONS",
      draft: input.draft,
      tags: [],
      bypass_lint: input.bypass_lint,
      framework: input.framework,
      hook_formula: input.hook_formula,
      pillar: input.pillar,
      persona: input.persona,
      topic: input.topic,
      image_path: input.image_path,
    }),
  ),
);

// 15. linkedin_drafts_publish
server.registerTool(
  "linkedin_drafts_publish",
  {
    title: "Publish a Draft",
    description:
      'Publish a saved draft to LinkedIn. Requires confirmation with "POST IT".',
    inputSchema: {
      draft_id: z.string().describe("The draft ID to publish."),
      bypass_lint: z.boolean().optional().describe("Set true to bypass lint errors. Confirming the publish will then also require the \"OVERRIDE LINT\" bypass keyword."),
      framework: z.string().optional().describe("Post framework — logged to post_log.md."),
      hook_formula: z.string().optional().describe("Hook formula — logged to post_log.md."),
      pillar: z.string().optional().describe("Content pillar — logged to post_log.md."),
      persona: z.string().optional().describe("Target audience persona — logged to post_log.md."),
      topic: z.string().optional().describe("Short topic label for the post log."),
      image_path: z.string().optional().describe("Path to associated image/carousel asset for the post log."),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  wrapHandler("linkedin_drafts_publish", async ({ draft_id, bypass_lint, framework, hook_formula, pillar, persona, topic, image_path }) =>
    handleDraftsPublish({ id: draft_id, bypass_lint, framework, hook_formula, pillar, persona, topic, image_path }),
  ),
);

// 16. linkedin_delete
server.registerTool(
  "linkedin_delete",
  {
    title: "Delete a LinkedIn Post",
    description:
      'Delete a published post from LinkedIn. This is irreversible. Requires confirmation with "DELETE IT".',
    inputSchema: {
      post_id: z.string().describe("The LinkedIn post URN to delete."),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  wrapHandler("linkedin_delete", async ({ post_id }) => handleDelete(post_id)),
);

// ============================================================
// v2.1 SCRAPE TOOLS
// ============================================================

server.registerTool(
  "linkedin_scrape_login",
  {
    title: "Authenticate the scraping browser",
    description:
      "Opens a Chromium window for one-time LinkedIn login. Session is saved to ~/.linkedin-mcp/scrape-session.json and reused by all linkedin_inbox / linkedin_profile_get / etc. tools.",
    inputSchema: {},
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  wrapHandler("linkedin_scrape_login", handleScrapeLogin),
);

server.registerTool(
  "linkedin_scrape_status",
  {
    title: "Scraping session status",
    description: "Reports whether a scraping session exists, its age, and file mode.",
    inputSchema: {},
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  wrapHandler("linkedin_scrape_status", async () => handleScrapeStatus()),
);

server.registerTool(
  "linkedin_inbox",
  {
    title: "List recent LinkedIn DMs",
    description: "Returns the top N conversations from your LinkedIn messaging inbox.",
    inputSchema: { limit: z.number().int().min(1).max(50).optional() },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  wrapHandler("linkedin_inbox", handleInbox),
);

server.registerTool(
  "linkedin_conversation_get",
  {
    title: "Read a LinkedIn DM thread",
    description: "Read messages from a specific conversation by username or thread_id.",
    inputSchema: {
      username: z.string().optional(),
      thread_id: z.string().optional(),
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  wrapHandler("linkedin_conversation_get", handleConversationGet),
);

server.registerTool(
  "linkedin_conversation_search",
  {
    title: "Search LinkedIn DMs",
    description: "Keyword search across all your conversations.",
    inputSchema: { keywords: z.string() },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  wrapHandler("linkedin_conversation_search", handleConversationSearch),
);

server.registerTool(
  "linkedin_message_send",
  {
    title: "Send a LinkedIn DM (requires SEND IT confirmation)",
    description:
      "Stages a DM for sending. Returns a pending-action ID. Call linkedin_confirm with keyword 'SEND IT' to actually send.",
    inputSchema: { username: z.string(), message: z.string() },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  },
  wrapHandler("linkedin_message_send", handleMessageSend),
);

server.registerTool(
  "linkedin_connect_send",
  {
    title: "Send a LinkedIn connection request (requires SEND IT)",
    description:
      "Stages a connection request (with optional note ≤300 chars). Call linkedin_confirm with keyword 'SEND IT' to send.",
    inputSchema: { username: z.string(), note: z.string().max(300).optional() },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  },
  wrapHandler("linkedin_connect_send", handleConnectSend),
);

server.registerTool(
  "linkedin_profile_get",
  {
    title: "Read a LinkedIn profile",
    description:
      "Scrape a person's profile. Optional `sections` CSV — valid: main_profile, experience, education, skills, honors, languages, certifications, projects, interests, posts, contact_info.",
    inputSchema: { username: z.string(), sections: z.string().optional() },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  wrapHandler("linkedin_profile_get", handleProfileGet),
);

server.registerTool(
  "linkedin_profile_sidebar",
  {
    title: "Get sidebar profile recommendations",
    description: "Extract 'People you may know' / 'More profiles for you' links from a profile.",
    inputSchema: { username: z.string() },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  wrapHandler("linkedin_profile_sidebar", handleProfileSidebar),
);

server.registerTool(
  "linkedin_people_search",
  {
    title: "Search people on LinkedIn",
    description: "Search by keywords + optional location. Returns result text + extracted profile URLs.",
    inputSchema: { keywords: z.string(), location: z.string().optional() },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  wrapHandler("linkedin_people_search", handlePeopleSearch),
);

server.registerTool(
  "linkedin_company_get",
  {
    title: "Read a LinkedIn company page",
    description: "Scrape company info. Optional `sections` CSV — valid: main_profile, posts, jobs.",
    inputSchema: { slug: z.string(), sections: z.string().optional() },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  wrapHandler("linkedin_company_get", handleCompanyGet),
);

server.registerTool(
  "linkedin_company_posts",
  {
    title: "Get a company's recent posts",
    description: "Recent feed posts from a company page.",
    inputSchema: { slug: z.string() },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  wrapHandler("linkedin_company_posts", handleCompanyPosts),
);

server.registerTool(
  "linkedin_post_engagement",
  {
    title: "Per-post engagement breakdown (OAuth)",
    description:
      "Likes, comments, shares, impressions for a given post URN. Requires Community Management API scope.",
    inputSchema: { post_urn: z.string() },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  wrapHandler("linkedin_post_engagement", async ({ post_urn }) => handlePostEngagement({ post_urn })),
);

// ============================================================
// START SERVER
// ============================================================

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("Server failed to start:", err);
  process.exit(1);
});
