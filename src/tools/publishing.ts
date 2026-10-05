import * as fs from "node:fs";
import * as path from "node:path";
import { validateMedia, resolvePath, uploadImage, uploadDocument, uploadVideo } from "../api/media.js";
import { createTextPost, createImagePost, createMultiImagePost, createDocumentPost, createPollPost, createVideoPost, deletePost } from "../api/posts.js";
import { getStoredToken, getProfile } from "../api/auth.js";
import { getDraftById } from "../storage/drafts.js";
import { insertHistory } from "../storage/history.js";
import { updateScheduleStatusByDraftId } from "../storage/schedule.js";
import { createPendingAction, confirmAction, getRequiredKeyword } from "../middleware/safety.js";
import { runLint } from "../lint/linter.js";
import { handleDraftsSave, handleDraftsDelete } from "./drafts.js";
import { handleScheduleAdd, handleScheduleRemove } from "./scheduling.js";
import { handleReact } from "./reactions.js";
import { handleComment } from "./comments.js";
import { executeMessageSend } from "./scrape/message.js";
import { executeConnectSend } from "./scrape/connect.js";
import { appendToPostLog } from "../integrations/post_log.js";
import { checkContradictions, formatContradictions } from "../integrations/theses.js";
import type { ToolResult, PostContent, ContentType } from "../types/index.js";

export interface PostLogMetadata {
  framework?: string;
  hook_formula?: string;
  pillar?: string;
  persona?: string;
  topic?: string;
  image_path?: string;
}

function safeAppendToPostLog(entry: Parameters<typeof appendToPostLog>[0]): void {
  try {
    const r = appendToPostLog(entry);
    if (!r.appended) {
      console.error(`[post_log] append skipped: ${r.error ?? "unknown"}`);
    }
  } catch (err) {
    console.error(
      `[post_log] append threw: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

// --- Validation ---

const IMAGE_EXTS = [".jpg", ".jpeg", ".png", ".gif"];
const DOCUMENT_EXTS = [".pdf"];
const VIDEO_EXTS = [".mp4", ".mov"];

const VALID_POLL_DURATIONS = [1, 3, 7, 14];

export function validatePublishInput(input: Partial<PostContent>): { valid: boolean; error?: string } {
  // Text is always required
  if (!input.text || input.text.trim().length === 0) {
    return { valid: false, error: "Post text is required and cannot be empty." };
  }

  if (input.text.length > 3000) {
    return { valid: false, error: `Post text exceeds 3000 character limit (${input.text.length} chars).` };
  }

  const contentType = input.content_type || "text";

  switch (contentType) {
    case "text":
      // Text-only — no extra validation
      return { valid: true };

    case "image": {
      const paths = input.media_paths || [];
      if (paths.length !== 1) {
        return { valid: false, error: "Image post requires exactly 1 media path." };
      }
      const v = validateMedia(paths[0], IMAGE_EXTS, 10 * 1024 * 1024);
      if (!v.valid) return { valid: false, error: v.error };
      return { valid: true };
    }

    case "multi_image": {
      const paths = input.media_paths || [];
      if (paths.length < 1 || paths.length > 20) {
        return { valid: false, error: `Multi-image post requires 1-20 images (got ${paths.length}).` };
      }
      for (const p of paths) {
        const v = validateMedia(p, IMAGE_EXTS, 10 * 1024 * 1024);
        if (!v.valid) return { valid: false, error: v.error };
      }
      return { valid: true };
    }

    case "document": {
      const paths = input.media_paths || [];
      if (paths.length !== 1) {
        return { valid: false, error: "Document post requires exactly 1 PDF file." };
      }
      const v = validateMedia(paths[0], DOCUMENT_EXTS, 100 * 1024 * 1024);
      if (!v.valid) return { valid: false, error: v.error };
      return { valid: true };
    }

    case "video": {
      const paths = input.media_paths || [];
      if (paths.length !== 1) {
        return { valid: false, error: "Video post requires exactly 1 video file." };
      }
      const v = validateMedia(paths[0], VIDEO_EXTS, 200 * 1024 * 1024);
      if (!v.valid) return { valid: false, error: v.error };
      return { valid: true };
    }

    case "poll": {
      if (!input.poll_question || input.poll_question.trim().length === 0) {
        return { valid: false, error: "Poll question is required." };
      }
      const options = input.poll_options || [];
      if (options.length < 2 || options.length > 4) {
        return { valid: false, error: `Poll requires 2-4 options (got ${options.length}).` };
      }
      if (input.poll_duration_days && !VALID_POLL_DURATIONS.includes(input.poll_duration_days)) {
        return { valid: false, error: `Poll duration must be one of: ${VALID_POLL_DURATIONS.join(", ")} days.` };
      }
      return { valid: true };
    }

    default:
      return { valid: false, error: `Unknown content type: ${contentType}` };
  }
}

// --- Preview Builder ---

function buildPreview(input: PostContent): string {
  const lines: string[] = [];
  lines.push("=== Post Preview ===");
  lines.push("");
  lines.push(`Format: ${input.content_type}`);
  lines.push(`Visibility: ${input.visibility}`);
  lines.push(`Text length: ${input.text.length} chars`);
  lines.push("");
  lines.push("--- Text ---");
  lines.push(input.text.length > 200 ? input.text.slice(0, 200) + "..." : input.text);

  if (input.media_paths && input.media_paths.length > 0) {
    lines.push("");
    lines.push("--- Media ---");
    for (const p of input.media_paths) {
      const resolved = resolvePath(p);
      try {
        const stats = fs.statSync(resolved);
        const sizeMB = (stats.size / (1024 * 1024)).toFixed(1);
        lines.push(`  ${path.basename(resolved)} (${sizeMB} MB)`);
      } catch {
        lines.push(`  ${path.basename(resolved)} (file not accessible)`);
      }
    }
  }

  if (input.content_type === "poll") {
    lines.push("");
    lines.push("--- Poll ---");
    lines.push(`Question: ${input.poll_question}`);
    if (input.poll_options) {
      input.poll_options.forEach((opt, i) => lines.push(`  ${i + 1}. ${opt}`));
    }
    lines.push(`Duration: ${input.poll_duration_days || 3} days`);
  }

  return lines.join("\n");
}

// --- Tool Handlers ---

export async function handlePost(input: PostContent & { draft?: boolean; tags?: string[]; bypass_lint?: boolean } & PostLogMetadata): Promise<ToolResult> {
  // If draft mode, save as draft
  if (input.draft) {
    return handleDraftsSave({
      text: input.text,
      content_type: input.content_type,
      media_paths: input.media_paths || [],
      poll_config: input.content_type === "poll"
        ? { question: input.poll_question!, options: input.poll_options!, duration_days: input.poll_duration_days || 3 }
        : null,
      visibility: input.visibility,
      tags: input.tags || [],
    });
  }

  // Validate
  const validation = validatePublishInput(input);
  if (!validation.valid) {
    return {
      content: [{ type: "text", text: `Validation failed: ${validation.error}` }],
    };
  }

  // Lint gate
  const bypass = input.bypass_lint === true;
  const lintResult = runLint(input.text);
  if (!lintResult.passed && !bypass) {
    const errorSummary = lintResult.violations
      .map((v) => `  - ${v.rule}: ${v.fix_hint} (excerpt: "${v.excerpt}")`)
      .join("\n");
    return {
      content: [{
        type: "text",
        text: [
          "Lint FAILED \u2014 post blocked.",
          "",
          "Errors:",
          errorSummary,
          "",
          "Fix the errors and try again. To intentionally bypass, pass bypass_lint=true and confirm with both \"POST IT\" and \"OVERRIDE LINT\".",
        ].join("\n"),
      }],
    };
  }

  const lintWarningText = lintResult.warnings.length
    ? "\n\nLint warnings:\n" + lintResult.warnings.map((w) => `  - ${w.rule}: ${w.fix_hint}`).join("\n")
    : "";

  // Contradiction check (advisory — never blocks)
  let contradictionText = "";
  try {
    const matches = checkContradictions(input.text);
    contradictionText = formatContradictions(matches);
  } catch (err) {
    console.error(
      `[theses] contradiction check failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  // Build preview and create pending action
  const preview = buildPreview(input) + lintWarningText + contradictionText;
  const keyword = getRequiredKeyword("linkedin_post");
  const action = createPendingAction(
    "linkedin_post",
    "high_risk",
    keyword,
    preview,
    {
      ...(input as unknown as Record<string, unknown>),
      bypass_lint: bypass,
      metadata_framework: input.framework,
      metadata_hook_formula: input.hook_formula,
      metadata_pillar: input.pillar,
      metadata_persona: input.persona,
      metadata_topic: input.topic,
      metadata_image_path: input.image_path,
    }
  );

  return {
    content: [
      {
        type: "text",
        text: [
          preview,
          "",
          "---",
          `To publish, confirm with: linkedin_confirm`,
          `Action ID: ${action.id}`,
          `Say "${keyword}" to confirm.`,
        ].join("\n"),
      },
    ],
  };
}

export async function handleDraftsPublish(input: { id: string; bypass_lint?: boolean } & PostLogMetadata): Promise<ToolResult> {
  const draftId = input.id;
  const draft = getDraftById(draftId);
  if (!draft) {
    return {
      content: [{ type: "text", text: `Draft not found: ${draftId}` }],
    };
  }

  // Re-validate media at publish time
  const postContent: PostContent = {
    text: draft.text,
    content_type: draft.content_type,
    media_paths: draft.media_paths,
    visibility: draft.visibility,
    ...(draft.poll_config
      ? {
          poll_question: draft.poll_config.question,
          poll_options: draft.poll_config.options,
          poll_duration_days: draft.poll_config.duration_days,
        }
      : {}),
  };

  const validation = validatePublishInput(postContent);
  if (!validation.valid) {
    return {
      content: [{ type: "text", text: `Draft validation failed: ${validation.error}` }],
    };
  }

  // Lint gate
  const bypass = input.bypass_lint === true;
  const lintResult = runLint(postContent.text);
  if (!lintResult.passed && !bypass) {
    const errorSummary = lintResult.violations
      .map((v) => `  - ${v.rule}: ${v.fix_hint} (excerpt: "${v.excerpt}")`)
      .join("\n");
    return {
      content: [{
        type: "text",
        text: [
          "Lint FAILED \u2014 draft publish blocked.",
          "",
          "Errors:",
          errorSummary,
          "",
          "Fix the draft and try again. To intentionally bypass, pass bypass_lint=true and confirm with both \"POST IT\" and \"OVERRIDE LINT\".",
        ].join("\n"),
      }],
    };
  }

  const lintWarningText = lintResult.warnings.length
    ? "\n\nLint warnings:\n" + lintResult.warnings.map((w) => `  - ${w.rule}: ${w.fix_hint}`).join("\n")
    : "";

  let contradictionText = "";
  try {
    const matches = checkContradictions(postContent.text);
    contradictionText = formatContradictions(matches);
  } catch (err) {
    console.error(
      `[theses] contradiction check failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const preview = buildPreview(postContent) + lintWarningText + contradictionText;
  const keyword = getRequiredKeyword("linkedin_drafts_publish");
  const action = createPendingAction(
    "linkedin_drafts_publish",
    "high_risk",
    keyword,
    preview,
    {
      ...postContent,
      draft_id: draftId,
      bypass_lint: bypass,
      metadata_framework: input.framework,
      metadata_hook_formula: input.hook_formula,
      metadata_pillar: input.pillar,
      metadata_persona: input.persona,
      metadata_topic: input.topic,
      metadata_image_path: input.image_path,
    } as unknown as Record<string, unknown>
  );

  return {
    content: [
      {
        type: "text",
        text: [
          preview,
          "",
          `Draft ID: ${draftId}`,
          "---",
          `To publish, confirm with: linkedin_confirm`,
          `Action ID: ${action.id}`,
          `Say "${keyword}" to confirm.`,
        ].join("\n"),
      },
    ],
  };
}

export async function handleDelete(postId: string): Promise<ToolResult> {
  const keyword = getRequiredKeyword("linkedin_delete");
  const action = createPendingAction(
    "linkedin_delete",
    "high_risk",
    keyword,
    `Delete LinkedIn post: ${postId}`,
    { postId }
  );

  return {
    content: [
      {
        type: "text",
        text: [
          `About to delete LinkedIn post: ${postId}`,
          "",
          "This action cannot be undone.",
          "---",
          `To delete, confirm with: linkedin_confirm`,
          `Action ID: ${action.id}`,
          `Say "${keyword}" to confirm.`,
        ].join("\n"),
      },
    ],
  };
}

// --- Scheduler-friendly publish helper ---

/**
 * Publish a saved draft directly, bypassing the confirmation pattern.
 * Used by the scheduler (Phase 2) and internally by the confirm flow.
 *
 * Returns success + linkedinPostId, or failure + error string.
 */
export async function publishDraftRow(
  draftId: string,
  opts?: { bypassLint?: boolean; metadata?: PostLogMetadata }
): Promise<{ success: true; linkedinPostId: string } | { success: false; error: string }> {
  const draft = getDraftById(draftId);
  if (!draft) {
    return { success: false, error: `Draft not found: ${draftId}` };
  }

  // Lint gate
  if (!opts?.bypassLint) {
    const lintResult = runLint(draft.text);
    if (!lintResult.passed) {
      const summary = lintResult.violations
        .map((v) => `${v.rule}: ${v.fix_hint}`)
        .join("; ");
      return { success: false, error: `Lint failed: ${summary}` };
    }
  }

  // Auth
  const token = getStoredToken();
  if (!token) {
    return { success: false, error: "Not authenticated. Run linkedin_auth first." };
  }

  let profile;
  try {
    profile = await getProfile(token.access_token);
  } catch {
    return { success: false, error: "Failed to get profile. Token may be expired." };
  }

  const personUrn = profile.sub;
  const text = draft.text;
  const contentType = draft.content_type;
  const visibility = draft.visibility || "PUBLIC";
  const mediaPaths = draft.media_paths || [];

  let postResult;

  try {
    switch (contentType) {
      case "text":
        postResult = await createTextPost(token.access_token, personUrn, text, visibility as any);
        break;

      case "image": {
        const upload = await uploadImage(token.access_token, personUrn, mediaPaths[0]);
        if (!upload.success || !upload.data) {
          return { success: false, error: `Image upload failed: ${upload.error}` };
        }
        postResult = await createImagePost(token.access_token, personUrn, text, upload.data.imageUrn, visibility as any);
        break;
      }

      case "multi_image": {
        const urns: string[] = [];
        for (const p of mediaPaths) {
          const upload = await uploadImage(token.access_token, personUrn, p);
          if (!upload.success || !upload.data) {
            return { success: false, error: `Image upload failed for ${p}: ${upload.error}` };
          }
          urns.push(upload.data.imageUrn);
        }
        postResult = await createMultiImagePost(token.access_token, personUrn, text, urns, visibility as any);
        break;
      }

      case "document": {
        const upload = await uploadDocument(token.access_token, personUrn, mediaPaths[0]);
        if (!upload.success || !upload.data) {
          return { success: false, error: `Document upload failed: ${upload.error}` };
        }
        postResult = await createDocumentPost(token.access_token, personUrn, text, upload.data.documentUrn, visibility as any);
        break;
      }

      case "video": {
        const upload = await uploadVideo(token.access_token, personUrn, mediaPaths[0]);
        if (!upload.success || !upload.data) {
          return { success: false, error: `Video upload failed: ${upload.error}` };
        }
        postResult = await createVideoPost(token.access_token, personUrn, text, upload.data.videoUrn, visibility as any);
        break;
      }

      case "poll": {
        if (!draft.poll_config) {
          return { success: false, error: "Poll draft is missing poll_config." };
        }
        postResult = await createPollPost(
          token.access_token,
          personUrn,
          text,
          draft.poll_config.question,
          draft.poll_config.options,
          draft.poll_config.duration_days || 3,
          visibility as any
        );
        break;
      }

      default:
        return { success: false, error: `Unknown content type: ${contentType}` };
    }
  } catch (err) {
    return { success: false, error: `Publish error: ${(err as Error).message}` };
  }

  if (!postResult.success) {
    return { success: false, error: `Post failed: ${postResult.error}` };
  }

  const linkedinPostId = ((postResult.data as any)?.id as string) || "";

  try {
    insertHistory({
      linkedin_post_id: linkedinPostId || null,
      text,
      content_type: contentType,
      media_paths: mediaPaths,
      visibility: visibility as any,
      draft_id: draftId,
    });
  } catch {
    // Non-critical — history insert failure shouldn't fail the publish
  }

  try {
    updateScheduleStatusByDraftId(draftId, "published");
  } catch {
    // Non-critical
  }

  // Phase 3a: append to post_log.md (advisory, swallows errors)
  safeAppendToPostLog({
    date: new Date().toISOString().slice(0, 10),
    topic: opts?.metadata?.topic ?? draft.text.slice(0, 80),
    type: draft.content_type,
    framework: opts?.metadata?.framework,
    hook_formula: opts?.metadata?.hook_formula,
    pillar: opts?.metadata?.pillar,
    persona: opts?.metadata?.persona,
    post_id: linkedinPostId,
    image: opts?.metadata?.image_path,
  });

  return { success: true, linkedinPostId };
}

// --- Confirmation Dispatcher ---

export async function handleConfirm(
  pendingActionId: string,
  confirmation: string,
  bypassKeyword?: string
): Promise<ToolResult> {
  const result = confirmAction(pendingActionId, confirmation, bypassKeyword);

  if (!result.success) {
    return {
      content: [{ type: "text", text: result.error || "Confirmation failed." }],
    };
  }

  const { toolName, payload } = result;

  // Dispatch based on tool name
  switch (toolName) {
    // Low-risk — execute directly
    case "linkedin_drafts_save":
      return handleDraftsSave(payload as any);

    case "linkedin_drafts_delete":
      return handleDraftsDelete(payload?.id as string);

    case "linkedin_schedule_add":
      return handleScheduleAdd(payload?.draft_id as string, payload?.scheduled_for as string);

    case "linkedin_schedule_remove":
      return handleScheduleRemove(payload?.id as string);

    case "linkedin_react":
      return handleReact(payload?.postId as string, payload?.reactionType as string);

    case "linkedin_comment":
      return handleComment(payload?.postId as string, payload?.text as string);

    // High-risk — publish or delete
    case "linkedin_post":
      return executePublish(payload as Record<string, unknown>);

    case "linkedin_drafts_publish": {
      const draftId = (payload?.draft_id as string) || "";
      const result = await publishDraftRow(draftId, {
        bypassLint: true,
        metadata: {
          framework: payload?.metadata_framework as string | undefined,
          hook_formula: payload?.metadata_hook_formula as string | undefined,
          pillar: payload?.metadata_pillar as string | undefined,
          persona: payload?.metadata_persona as string | undefined,
          topic: payload?.metadata_topic as string | undefined,
          image_path: payload?.metadata_image_path as string | undefined,
        },
      });
      if (!result.success) {
        return { content: [{ type: "text", text: result.error }] };
      }
      return {
        content: [
          {
            type: "text",
            text: [
              "Post published successfully!",
              result.linkedinPostId ? `LinkedIn Post ID: ${result.linkedinPostId}` : "",
              `From draft: ${draftId}`,
            ]
              .filter(Boolean)
              .join("\n"),
          },
        ],
      };
    }

    case "linkedin_delete":
      return executeDelete(payload as Record<string, unknown>);

    case "linkedin_message_send":
      return executeMessageSend(payload as { username: string; message: string }, async () => {});

    case "linkedin_connect_send":
      return executeConnectSend(payload as { username: string; note?: string }, async () => {});

    default:
      return {
        content: [{ type: "text", text: `Unknown action type: ${toolName}` }],
      };
  }
}

// --- Execution Helpers ---

async function executePublish(payload: Record<string, unknown>): Promise<ToolResult> {
  const token = getStoredToken();
  if (!token) {
    return {
      content: [{ type: "text", text: "Not authenticated. Run linkedin_auth first." }],
    };
  }

  let profile;
  try {
    profile = await getProfile(token.access_token);
  } catch {
    return {
      content: [{ type: "text", text: "Failed to get profile. Token may be expired — run linkedin_auth." }],
    };
  }

  const personUrn = profile.sub;
  const text = payload.text as string;
  const contentType = payload.content_type as ContentType;
  const visibility = (payload.visibility as string) || "PUBLIC";
  const mediaPaths = (payload.media_paths as string[]) || [];
  const draftId = (payload.draft_id as string) || null;

  let postResult;

  switch (contentType) {
    case "text":
      postResult = await createTextPost(token.access_token, personUrn, text, visibility as any);
      break;

    case "image": {
      const upload = await uploadImage(token.access_token, personUrn, mediaPaths[0]);
      if (!upload.success || !upload.data) {
        return { content: [{ type: "text", text: `Image upload failed: ${upload.error}` }] };
      }
      postResult = await createImagePost(token.access_token, personUrn, text, upload.data.imageUrn, visibility as any);
      break;
    }

    case "multi_image": {
      const urns: string[] = [];
      for (const p of mediaPaths) {
        const upload = await uploadImage(token.access_token, personUrn, p);
        if (!upload.success || !upload.data) {
          return { content: [{ type: "text", text: `Image upload failed for ${p}: ${upload.error}` }] };
        }
        urns.push(upload.data.imageUrn);
      }
      postResult = await createMultiImagePost(token.access_token, personUrn, text, urns, visibility as any);
      break;
    }

    case "document": {
      const upload = await uploadDocument(token.access_token, personUrn, mediaPaths[0]);
      if (!upload.success || !upload.data) {
        return { content: [{ type: "text", text: `Document upload failed: ${upload.error}` }] };
      }
      postResult = await createDocumentPost(token.access_token, personUrn, text, upload.data.documentUrn, visibility as any);
      break;
    }

    case "video": {
      const upload = await uploadVideo(token.access_token, personUrn, mediaPaths[0]);
      if (!upload.success || !upload.data) {
        return { content: [{ type: "text", text: `Video upload failed: ${upload.error}` }] };
      }
      postResult = await createVideoPost(token.access_token, personUrn, text, upload.data.videoUrn, visibility as any);
      break;
    }

    case "poll": {
      const question = payload.poll_question as string;
      const options = payload.poll_options as string[];
      const duration = (payload.poll_duration_days as number) || 3;
      postResult = await createPollPost(token.access_token, personUrn, text, question, options, duration, visibility as any);
      break;
    }

    default:
      return { content: [{ type: "text", text: `Unknown content type: ${contentType}` }] };
  }

  if (!postResult.success) {
    return { content: [{ type: "text", text: `Post failed: ${postResult.error}` }] };
  }

  // Record in history
  const linkedinPostId = (postResult.data as any)?.id || null;
  insertHistory({
    linkedin_post_id: linkedinPostId,
    text,
    content_type: contentType,
    media_paths: mediaPaths,
    visibility: visibility as any,
    draft_id: draftId,
  });

  // If published from a scheduled draft, update schedule status
  if (draftId) {
    try {
      // Mark any schedule for this draft as published
      updateScheduleStatusByDraftId(draftId, "published");
    } catch {
      // Non-critical
    }
  }

  // Phase 3a: append to post_log.md (advisory, swallows errors)
  const metadataTopic = payload.metadata_topic as string | undefined;
  safeAppendToPostLog({
    date: new Date().toISOString().slice(0, 10),
    topic: metadataTopic ?? text.slice(0, 80),
    type: contentType,
    framework: payload.metadata_framework as string | undefined,
    hook_formula: payload.metadata_hook_formula as string | undefined,
    pillar: payload.metadata_pillar as string | undefined,
    persona: payload.metadata_persona as string | undefined,
    post_id: linkedinPostId ?? "",
    image: (payload.metadata_image_path as string | undefined) ?? mediaPaths[0],
  });

  return {
    content: [
      {
        type: "text",
        text: [
          "Post published successfully!",
          linkedinPostId ? `LinkedIn Post ID: ${linkedinPostId}` : "",
          draftId ? `From draft: ${draftId}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
      },
    ],
  };
}

async function executeDelete(payload: Record<string, unknown>): Promise<ToolResult> {
  const token = getStoredToken();
  if (!token) {
    return {
      content: [{ type: "text", text: "Not authenticated. Run linkedin_auth first." }],
    };
  }

  const postId = payload.postId as string;
  const result = await deletePost(token.access_token, postId);

  if (!result.success) {
    return { content: [{ type: "text", text: `Delete failed: ${result.error}` }] };
  }

  return {
    content: [{ type: "text", text: `Post deleted: ${postId}` }],
  };
}
