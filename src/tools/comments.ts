import { postComment } from "../api/comments.js";
import type { ToolResult } from "../types/index.js";

export async function handleComment(postId: string, text: string): Promise<ToolResult> {
  const result = await postComment(postId, text);
  if (!result.success) return { content: [{ type: "text", text: result.error || "Failed to post comment." }] };
  return { content: [{ type: "text", text: "Comment posted." }] };
}
