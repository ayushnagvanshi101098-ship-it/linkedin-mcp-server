import { reactToPost } from "../api/reactions.js";
import type { ToolResult } from "../types/index.js";

export async function handleReact(postId: string, reactionType: string): Promise<ToolResult> {
  const result = await reactToPost(postId, reactionType);
  if (!result.success) return { content: [{ type: "text", text: result.error || "Failed to react." }] };
  return { content: [{ type: "text", text: `Reacted with ${reactionType}.` }] };
}
