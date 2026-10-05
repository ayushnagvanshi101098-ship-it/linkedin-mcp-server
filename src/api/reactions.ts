import { isConsumerTier } from "../config.js";
import { scopeGatedError } from "./client.js";
import type { ApiResult } from "../types/index.js";

export async function reactToPost(
  postId: string,
  reactionType: string
): Promise<ApiResult> {
  if (isConsumerTier())
    return scopeGatedError("Reacting to posts", "r_member_social");
  return {
    success: false,
    error: "Not implemented yet — waiting for API tier upgrade.",
  };
}
