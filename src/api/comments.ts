import { isConsumerTier } from "../config.js";
import { scopeGatedError } from "./client.js";
import type { ApiResult } from "../types/index.js";

export async function getComments(postId: string): Promise<ApiResult> {
  if (isConsumerTier())
    return scopeGatedError("Reading comments", "r_member_social");
  return {
    success: false,
    error: "Not implemented yet — waiting for API tier upgrade.",
  };
}

export async function postComment(
  postId: string,
  text: string
): Promise<ApiResult> {
  if (isConsumerTier())
    return scopeGatedError("Posting comments", "r_member_social");
  return {
    success: false,
    error: "Not implemented yet — waiting for API tier upgrade.",
  };
}
