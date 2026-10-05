import { fetchPostEngagement } from "../api/engagement.js";
import { getStoredToken } from "../api/auth.js";
import type { McpToolResult } from "../middleware/errors.js";

interface EngagementInput { post_urn: string; }

export async function handlePostEngagement(input: EngagementInput): Promise<McpToolResult> {
  const tok = getStoredToken();
  if (!tok?.access_token) {
    return { content: [{ type: "text", text: "Not authenticated. Run linkedin_auth." }], isError: true };
  }
  const r = await fetchPostEngagement(input.post_urn, tok.access_token);
  if (!r.success) {
    return { content: [{ type: "text", text: r.error ?? "Unknown error" }], isError: true };
  }
  const d = r.data!;
  return {
    content: [{
      type: "text",
      text: [
        `Engagement for ${input.post_urn}:`,
        `  likes:       ${d.likes}`,
        `  comments:    ${d.comments}`,
        `  shares:      ${d.shares}`,
        `  impressions: ${d.impressions}`,
      ].join("\n"),
    }],
  };
}
