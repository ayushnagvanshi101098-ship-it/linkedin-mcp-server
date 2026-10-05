import { upsertPerformance } from "../storage/performance.js";
import { updatePostLogMetrics } from "../integrations/post_log.js";

export interface PerfPollArgs {
  post_id: string;
  impressions: number;
  likes: number;
  comments: number;
  reposts: number;
  notes?: string;
}

export function handlePerfPoll(args: PerfPollArgs): {
  content: { type: "text"; text: string }[];
} {
  if (!args.post_id.trim()) {
    return { content: [{ type: "text", text: "post_id is required." }] };
  }
  for (const k of ["impressions", "likes", "comments", "reposts"] as const) {
    const v = args[k];
    if (!Number.isFinite(v) || v < 0 || !Number.isInteger(v)) {
      return {
        content: [
          { type: "text", text: `${k} must be a non-negative integer.` },
        ],
      };
    }
  }

  upsertPerformance(args.post_id, {
    impressions: args.impressions,
    likes: args.likes,
    comments: args.comments,
    reposts: args.reposts,
    notes: args.notes,
  });

  const logResult = updatePostLogMetrics(args.post_id, {
    impressions: args.impressions,
    likes: args.likes,
    comments: args.comments,
    reposts: args.reposts,
  });

  const lines = [
    `Performance saved for ${args.post_id}.`,
    `  Impressions: ${args.impressions}`,
    `  Likes:       ${args.likes}`,
    `  Comments:    ${args.comments}`,
    `  Reposts:     ${args.reposts}`,
  ];
  if (args.notes) lines.push(`  Notes:       ${args.notes}`);
  lines.push("");
  lines.push(
    logResult.updated
      ? "post_log.md row updated."
      : `post_log.md NOT updated: ${logResult.error}`,
  );
  return { content: [{ type: "text", text: lines.join("\n") }] };
}
