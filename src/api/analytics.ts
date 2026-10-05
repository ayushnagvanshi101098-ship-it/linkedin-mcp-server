import { isConsumerTier } from "../config.js";
import { scopeGatedError } from "./client.js";
import type { ApiResult } from "../types/index.js";

export async function getPostAnalytics(postId: string): Promise<ApiResult> {
  if (isConsumerTier())
    return scopeGatedError("Post analytics", "r_member_social");
  return {
    success: false,
    error: "Not implemented yet — waiting for API tier upgrade.",
  };
}

export async function getFollowerStats(): Promise<ApiResult> {
  if (isConsumerTier())
    return scopeGatedError("Follower statistics", "r_member_social");
  return {
    success: false,
    error: "Not implemented yet — waiting for API tier upgrade.",
  };
}
