import { createDraft, getDraftById, listDrafts, updateDraft, deleteDraft, type CreateDraftInput } from "../storage/drafts.js";
import type { ToolResult } from "../types/index.js";

export async function handleDraftsSave(input: CreateDraftInput & { id?: string }): Promise<ToolResult> {
  // Update existing draft
  if (input.id) {
    const existing = getDraftById(input.id);
    if (!existing) {
      return {
        content: [{ type: "text", text: `Draft not found: ${input.id}` }],
      };
    }

    const updated = updateDraft(input.id, {
      text: input.text,
      content_type: input.content_type,
      media_paths: input.media_paths,
      poll_config: input.poll_config,
      visibility: input.visibility,
      tags: input.tags,
    });

    if (!updated) {
      return {
        content: [{ type: "text", text: `Failed to update draft: ${input.id}` }],
      };
    }

    return {
      content: [{ type: "text", text: `Draft updated: ${input.id}` }],
    };
  }

  // Create new draft
  const id = createDraft({
    text: input.text,
    content_type: input.content_type,
    media_paths: input.media_paths,
    poll_config: input.poll_config,
    visibility: input.visibility,
    tags: input.tags,
  });

  return {
    content: [{ type: "text", text: `Draft saved: ${id}` }],
  };
}

export async function handleDraftsList(tag?: string): Promise<ToolResult> {
  const drafts = listDrafts(tag);

  if (drafts.length === 0) {
    return {
      content: [{ type: "text", text: tag ? `No drafts found with tag "${tag}".` : "No drafts found." }],
    };
  }

  const lines: string[] = [];
  lines.push(`=== Drafts (${drafts.length}) ===`);
  if (tag) lines.push(`Filtered by tag: ${tag}`);
  lines.push("");

  for (const draft of drafts) {
    const preview = draft.text.length > 80 ? draft.text.slice(0, 80) + "..." : draft.text;
    const date = new Date(draft.updated_at).toISOString().split("T")[0];
    lines.push(`[${draft.id}]`);
    lines.push(`  Type: ${draft.content_type} | Visibility: ${draft.visibility} | Updated: ${date}`);
    if (draft.tags.length > 0) lines.push(`  Tags: ${draft.tags.join(", ")}`);
    lines.push(`  ${preview}`);
    lines.push("");
  }

  return {
    content: [{ type: "text", text: lines.join("\n") }],
  };
}

export async function handleDraftsGet(id: string): Promise<ToolResult> {
  const draft = getDraftById(id);
  if (!draft) {
    return {
      content: [{ type: "text", text: `Draft not found: ${id}` }],
    };
  }

  const lines: string[] = [];
  lines.push(`=== Draft: ${draft.id} ===`);
  lines.push("");
  lines.push(`Type: ${draft.content_type}`);
  lines.push(`Visibility: ${draft.visibility}`);
  lines.push(`Tags: ${draft.tags.length > 0 ? draft.tags.join(", ") : "(none)"}`);
  lines.push(`Created: ${new Date(draft.created_at).toISOString()}`);
  lines.push(`Updated: ${new Date(draft.updated_at).toISOString()}`);

  if (draft.media_paths.length > 0) {
    lines.push("");
    lines.push("Media:");
    for (const p of draft.media_paths) {
      lines.push(`  ${p}`);
    }
  }

  if (draft.poll_config) {
    lines.push("");
    lines.push("Poll:");
    lines.push(`  Question: ${draft.poll_config.question}`);
    draft.poll_config.options.forEach((opt, i) => lines.push(`  ${i + 1}. ${opt}`));
    lines.push(`  Duration: ${draft.poll_config.duration_days} days`);
  }

  lines.push("");
  lines.push("--- Text ---");
  lines.push(draft.text);

  return {
    content: [{ type: "text", text: lines.join("\n") }],
  };
}

export async function handleDraftsDelete(id: string): Promise<ToolResult> {
  const deleted = deleteDraft(id);
  if (!deleted) {
    return {
      content: [{ type: "text", text: `Draft not found: ${id}` }],
    };
  }

  return {
    content: [{ type: "text", text: `Draft deleted: ${id}` }],
  };
}
