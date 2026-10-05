import { addSchedule, listSchedules, removeSchedule } from "../storage/schedule.js";
import { getDraftById } from "../storage/drafts.js";
import type { ToolResult } from "../types/index.js";

export async function handleScheduleAdd(draftId: string, scheduledFor: string): Promise<ToolResult> {
  // Validate draft exists
  const draft = getDraftById(draftId);
  if (!draft) {
    return {
      content: [{ type: "text", text: `Draft not found: ${draftId}` }],
    };
  }

  // Validate scheduled time is in the future
  const scheduledDate = new Date(scheduledFor);
  if (isNaN(scheduledDate.getTime())) {
    return {
      content: [{ type: "text", text: `Invalid date format: ${scheduledFor}. Use ISO 8601 (e.g., 2026-03-25T15:30:00Z).` }],
    };
  }

  if (scheduledDate.getTime() <= Date.now()) {
    return {
      content: [{ type: "text", text: "Scheduled time must be in the future." }],
    };
  }

  const id = addSchedule(draftId, scheduledFor);
  const preview = draft.text.length > 60 ? draft.text.slice(0, 60) + "..." : draft.text;

  return {
    content: [
      {
        type: "text",
        text: [
          `Scheduled: ${id}`,
          `Draft: ${draftId}`,
          `Time: ${scheduledFor}`,
          `Preview: ${preview}`,
          "",
          "Note: The MCP server will remind you when this post is due. It does not auto-publish.",
        ].join("\n"),
      },
    ],
  };
}

export async function handleScheduleList(): Promise<ToolResult> {
  const schedules = listSchedules();

  if (schedules.length === 0) {
    return {
      content: [{ type: "text", text: "No scheduled posts." }],
    };
  }

  const lines: string[] = [];
  lines.push(`=== Scheduled Posts (${schedules.length}) ===`);
  lines.push("");

  for (const s of schedules) {
    const draft = getDraftById(s.draft_id);
    const preview = draft
      ? draft.text.length > 60 ? draft.text.slice(0, 60) + "..." : draft.text
      : "(draft deleted)";

    lines.push(`[${s.id}]`);
    lines.push(`  Draft: ${s.draft_id}`);
    lines.push(`  Time: ${s.scheduled_for}`);
    lines.push(`  Status: ${s.status}`);
    lines.push(`  Preview: ${preview}`);
    lines.push("");
  }

  return {
    content: [{ type: "text", text: lines.join("\n") }],
  };
}

export async function handleScheduleRemove(id: string): Promise<ToolResult> {
  const removed = removeSchedule(id);
  if (!removed) {
    return {
      content: [{ type: "text", text: `Schedule not found or already cancelled: ${id}` }],
    };
  }

  return {
    content: [{ type: "text", text: `Schedule cancelled: ${id}` }],
  };
}
